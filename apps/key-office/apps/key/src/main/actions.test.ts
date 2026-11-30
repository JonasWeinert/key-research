import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { ActionCatalogueService, mergeCatalogues, type ActionHosts } from "./actions";
import { registerActionIpc } from "./actions-ipc";
import { ActionRunError, unwrapActionReply, type ActionCatalogue } from "../shared/actions";
import type { ActionSpec as OfficeSpec } from "./office-actions";
import type { IpcMain } from "electron";

const desktop = (): ActionCatalogue => JSON.parse(readFileSync(new URL("../../../../../../crates/key-actions/fixtures/desktop.json", import.meta.url), "utf8"));
const officeSpec = (name = "document.info"): OfficeSpec => ({ name, title: "Document info", description: "Read existing document properties", kinds: ["docx", "pptx"], mutates: false, params: { type: "object", required: ["doc"] }, result: { type: "object" } });
function fixture() {
  const transport = vi.fn(async (command: string): Promise<unknown> => command === "actions_list" ? desktop() : { ok: true, result: { id: "s", title: "Unchanged result" } });
  const office = { list: vi.fn(async () => [officeSpec()]), run: vi.fn(async () => ({ title: "Existing Office result" })) };
  const hosts: ActionHosts = { desktop: transport as ActionHosts["desktop"], office };
  return { service: new ActionCatalogueService(hosts), transport, office };
}
describe("main action catalogue", () => {
  it("federates actual Rust specs and Office unchanged, caching discovery and owning returned metadata", async () => {
    const { service, transport } = fixture();
    const listed = await service.list("one");
    expect(listed.version).toBe(1); expect(listed.actions).toHaveLength(desktop().actions.length + 1);
    expect(listed.actions[0]).toEqual(desktop().actions[0]);
    expect(listed.actions.at(-1)).toEqual({ ...officeSpec(), target: "office", contexts: ["document"] });
    listed.actions[0].params.type = "corrupted";
    expect((await service.list("two")).actions[0].params.type).toBe("object");
    expect(transport).toHaveBeenCalledTimes(1);
    expect(transport).toHaveBeenCalledWith("actions_list", {}, "one");
  });
  it("routes a data action only to its explicit workspace and unwraps the existing result", async () => {
    const { service, transport, office } = fixture();
    const params = { workspaceId: "two", id: "s", patch: { title: "New" }, byHand: false };
    expect(await service.run("library.source.update", params)).toEqual({ id: "s", title: "Unchanged result" });
    expect(transport).toHaveBeenLastCalledWith("actions_run", { action: "library.source.update", params }, "two");
    expect(office.run).not.toHaveBeenCalled();
    expect(office.list).not.toHaveBeenCalled();
  });
  it("keeps queue hints outside action params and forwards priority/gesture after authorized IPC", async () => {
    const { service, transport } = fixture();
    const handlers = new Map<string, (...args: any[]) => unknown>();
    registerActionIpc({ handle: (name, handler) => { handlers.set(name, handler); } } as Pick<IpcMain, "handle">, service, vi.fn());
    const params = { workspaceId: "two" };
    await handlers.get("key:action")!({ sender: { id: 7 } }, "library.summary", params, { priority: "visible", gesture: true, supersede: "view:list", background: false });
    expect(transport).toHaveBeenLastCalledWith("actions_run", { action: "library.summary", params, $supersede: "view:list", $background: false }, "two", { priority: "visible", gesture: true });
    expect(params).toEqual({ workspaceId: "two" });
  });
  it("rejects malformed transport hints without host dispatch", async () => {
    const { service, transport } = fixture();
    for (const options of [null, [], { priority: "urgent" }, { gesture: 1 }, { supersede: "" }, { supersede: "x".repeat(513) }, { background: "yes" }, { headers: { authorization: "no" } }, { binary: [] }]) {
      await expect(service.reply("library.summary", { workspaceId: "one" }, options as never)).resolves.toMatchObject({ ok: false, error: { code: "invalid_params" } });
    }
    expect(transport).not.toHaveBeenCalled();
  });
  it("runs library edits independently of unavailable Office engines", async () => {
    const { service, office } = fixture();
    office.list.mockRejectedValue(Error("Office unavailable"));
    await expect(service.run("library.summary", { workspaceId: "one" })).resolves.toMatchObject({ id: "s" });
    expect(office.list).not.toHaveBeenCalled();
  });
  it("refuses missing or aggregate workspace scopes before invoking a host", async () => {
    const { service, transport } = fixture();
    for (const workspaceId of [undefined, "all", "", "   ", 3]) {
      await expect(service.reply("library.source.delete", { workspaceId, ids: ["s"] })).resolves.toMatchObject({ ok: false, error: { code: "invalid_params" } });
    }
    expect(transport).not.toHaveBeenCalled();
    await expect(service.list("all")).rejects.toBeInstanceOf(ActionRunError);
  });
  it("retains Office names/parameters/results and validates workspace-backed citation routing", async () => {
    const { service, transport, office } = fixture();
    expect(await service.run("document.info", { doc: 4 })).toEqual({ title: "Existing Office result" });
    expect(office.run).toHaveBeenCalledWith("document.info", { doc: 4 });
    expect(transport).not.toHaveBeenCalled();
    const citation = { ...officeSpec("citations.cite"), params: { type: "object", required: ["doc", "workspaceId", "items"] } };
    office.list.mockResolvedValue([citation]); office.run.mockClear();
    await expect(service.reply("citations.cite", { doc: 4, workspaceId: "all", items: [] })).resolves.toMatchObject({ ok: false, error: { code: "invalid_params" } });
    expect(office.run).not.toHaveBeenCalled();
  });
  it("preserves structured Rust failures through IPC and rejects malformed inputs or unknown names", async () => {
    const { service, transport } = fixture();
    const error = { action: "library.note.save", code: "invalid_params" as const, message: "body must be a string" };
    transport.mockImplementation(async (command) => command === "actions_list" ? desktop() : { ok: false, error });
    expect(await service.reply(error.action, { workspaceId: "one", body: null })).toEqual({ ok: false, error });
    expect(() => unwrapActionReply({ ok: false, error })).toThrow(ActionRunError);
    await expect(service.reply("library.noSuchAction", { workspaceId: "one" })).resolves.toMatchObject({ ok: false, error: { code: "unknown_action" } });
    await expect(service.reply("missing.action", {})).resolves.toMatchObject({ ok: false, error: { code: "unknown_action" } });
    await expect(service.reply("library.summary", null as never)).resolves.toMatchObject({ ok: false, error: { code: "invalid_params" } });
  });
  it("fails on duplicates, incompatible versions or wrong ownership", () => {
    const duplicate = { ...desktop().actions[0], target: "office" as const };
    expect(() => mergeCatalogues(desktop(), [duplicate])).toThrow(/Duplicate/);
    const bad = desktop(); (bad as { version: number }).version = 2;
    expect(() => mergeCatalogues(bad, [])).toThrow(/version 2/);
    bad.version = 1; bad.actions[0].target = "renderer";
    expect(() => mergeCatalogues(bad, [])).toThrow(/another target/);
  });
  it("reserves UI ownership rather than allowing Office discovery to shadow it", async () => {
    const { service, office } = fixture();
    office.list.mockResolvedValue([officeSpec("ui.context")]);
    await expect(service.list("one")).rejects.toThrow(/reserved namespace/);
  });
  it("federates main workspace specs and reserves them from Office without engine discovery on run", async () => {
    const { service: _unused, transport, office } = fixture();
    const mainSpecs: ActionCatalogue = JSON.parse(readFileSync(new URL("../../../../../../crates/key-actions/fixtures/main.json", import.meta.url), "utf8"));
    const main = { handles: (name: string) => name === "workspace.info", list: vi.fn(async () => structuredClone(mainSpecs.actions)), run: vi.fn(async () => null) };
    const service = new ActionCatalogueService({ desktop: transport as ActionHosts["desktop"], office, main });
    expect((await service.list("two")).actions.slice(-mainSpecs.actions.length)).toEqual(mainSpecs.actions);
    expect(main.list).toHaveBeenCalledWith("two");
    office.list.mockClear();
    expect(await service.run("workspace.info", { workspaceId: "two" })).toBeNull();
    expect(main.run).toHaveBeenCalledWith("workspace.info", { workspaceId: "two" }, undefined);
    expect(office.list).not.toHaveBeenCalled();
    office.list.mockResolvedValue([officeSpec("workspace.info")]);
    await expect(service.list("two")).rejects.toThrow(/reserved namespace/);
  });
  it("retries discovery after a host failure and wraps transport failures without losing action identity", async () => {
    const { service, transport } = fixture();
    transport.mockRejectedValueOnce(Error("Host restarting"));
    await expect(service.list("one")).rejects.toThrow("Host restarting");
    expect((await service.list("one")).version).toBe(1);
    transport.mockRejectedValueOnce(Error("Backend busy"));
    await expect(service.reply("library.summary", { workspaceId: "one" })).resolves.toMatchObject({ ok: false, error: { action: "library.summary", code: "execution_failed", message: "Backend busy" } });
  });
  it("registers actual catalogue IPC with sender/workspace authorization before dispatch", async () => {
    const { service, transport } = fixture();
    const handlers = new Map<string, (...args: any[]) => unknown>();
    const ipc = { handle: (name: string, handler: (...args: any[]) => unknown) => { handlers.set(name, handler); } } as Pick<IpcMain, "handle">;
    const authorize = vi.fn((sender: number, workspaceId?: string) => { if (sender !== 7 || workspaceId === "hidden") throw Error("Unknown view/workspace"); });
    registerActionIpc(ipc, service, authorize);
    const list = handlers.get("key:actions")!, run = handlers.get("key:action")!;
    expect(() => list({ sender: { id: 8 } }, "one")).toThrow(/Unknown/);
    expect(transport).not.toHaveBeenCalled();
    await list({ sender: { id: 7 } }, "one");
    expect(() => run({ sender: { id: 7 } }, "library.summary", { workspaceId: "hidden" })).toThrow(/Unknown/);
    expect(await run({ sender: { id: 7 } }, "library.summary", { workspaceId: "two" })).toMatchObject({ ok: true });
    expect(authorize).toHaveBeenLastCalledWith(7, "two", "library.summary");
  });
});
