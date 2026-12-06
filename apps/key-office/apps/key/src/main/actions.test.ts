import { kernel } from "./kernel/client";
import { packageDesktopSpecs } from "../../../../../../plugins/org.key.api/main/testing";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { ACTION_ALIASES, ActionCatalogueService, mergeCatalogues, resolveActionAlias, withNotice, type ActionHosts } from "./actions";
import { uiActionSpecs } from "../shared/actions-ui";
import { registerActionIpc } from "./actions-ipc";
import { ActionRunError, unwrapActionReply, type ActionCatalogue } from "../shared/actions";
import type { ActionSpec as OfficeSpec } from "../../../../../../plugins/org.key.office/main/office-actions";
import type { IpcMain } from "electron";

// As the host lists them: key-actions' catalogue and the plugin packages' manifest actions.
const desktop = (): ActionCatalogue => {
  const catalogue: ActionCatalogue = JSON.parse(readFileSync(new URL("../../../../../../crates/key-actions/fixtures/desktop.json", import.meta.url), "utf8"));
  catalogue.actions.push(...packageDesktopSpecs());
  return catalogue;
};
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
    expect(listed.actions.at(-1)).toEqual({ ...officeSpec(), name: "office.document.info", target: "office", contexts: ["document"] });
    listed.actions[0].params.type = "corrupted";
    expect((await service.list("two")).actions[0].params.type).toBe("object");
    expect(transport).toHaveBeenCalledTimes(1);
    expect(transport).toHaveBeenCalledWith("actions_list", {}, "one");
  });
  it("routes a data action only to its explicit workspace and unwraps the existing result", async () => {
    const { service, transport, office } = fixture();
    const params = { workspaceId: "two", ids: ["s"], edit: { patch: { title: "New" }, byHand: false } };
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
    await handlers.get("key:action")!({ sender: { id: 7 } }, "library.summary.get", params, { priority: "visible", gesture: true, supersede: "view:list", background: false });
    expect(transport).toHaveBeenLastCalledWith("actions_run", { action: "library.summary.get", params, $supersede: "view:list", $background: false }, "two", { priority: "visible", gesture: true });
    expect(params).toEqual({ workspaceId: "two" });
  });
  it("runs a plugin's own data actions only as the kernel's plugin caller, stamped for the host", async () => {
    const { service, transport } = fixture();
    const params = { workspaceId: "two", item: { kind: "source", id: "s" }, field: "state" };
    // Main, the person's windows and a client's transport options cannot run it as a plugin:
    // their call reaches the host unstamped, which checks its parameters and then refuses it
    // unless it names the plugin (key-actions `prepare_as`), so its errors match every lane's.
    await service.reply("plugin.data.field.get", params);
    expect(transport).toHaveBeenLastCalledWith("actions_run", { action: "plugin.data.field.get", params }, "two");
    await expect(service.reply("plugin.data.field.get", params, { plugin: "org.key.feeds" } as never)).resolves.toMatchObject({ ok: false, error: { code: "invalid_params" } });
    expect(transport).not.toHaveBeenCalledWith("actions_run", expect.objectContaining({ $plugin: expect.anything() }), "two");
    await service.runAs({ kind: "plugin", pluginId: "org.key.feeds" }, "plugin.data.field.get", params);
    expect(transport).toHaveBeenLastCalledWith("actions_run", { action: "plugin.data.field.get", params, $plugin: "org.key.feeds" }, "two");
    // Another plugin's data needs the pluginData permission, decided by the kernel.
    await expect(service.runAs({ kind: "plugin", pluginId: "org.key.feeds" }, "plugin.data.delete", { workspaceId: "two", plugin: "org.key.reading" })).rejects.toMatchObject({ failure: { code: "scope_denied" } });
    // The user's view of plugin data names the plugin as a target and needs no plugin caller.
    await service.run("plugin.data.list", { workspaceId: "two" });
    expect(transport).toHaveBeenLastCalledWith("actions_run", { action: "plugin.data.list", params: { workspaceId: "two" } }, "two");
    expect((await service.list("two")).actions.find(spec => spec.name === "plugin.data.delete")?.destructive).toBe(true);
  });
  it("rejects malformed transport hints without host dispatch", async () => {
    const { service, transport } = fixture();
    for (const options of [null, [], { priority: "urgent" }, { gesture: 1 }, { supersede: "" }, { supersede: "x".repeat(513) }, { background: "yes" }, { headers: { authorization: "no" } }, { binary: [] }]) {
      await expect(service.reply("library.summary.get", { workspaceId: "one" }, options as never)).resolves.toMatchObject({ ok: false, error: { code: "invalid_params" } });
    }
    expect(transport).not.toHaveBeenCalled();
  });
  it("runs library edits independently of unavailable Office engines", async () => {
    const { service, office } = fixture();
    office.list.mockRejectedValue(Error("Office unavailable"));
    await expect(service.run("library.summary.get", { workspaceId: "one" })).resolves.toMatchObject({ id: "s" });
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
    expect(await service.run("office.document.info", { doc: 4 })).toEqual({ title: "Existing Office result" });
    expect(office.run).toHaveBeenCalledWith("document.info", { doc: 4 });
    expect(transport).not.toHaveBeenCalled();
    const citation = { ...officeSpec("citations.cite"), params: { type: "object", required: ["doc", "workspaceId", "items"] } };
    office.list.mockResolvedValue([citation]); office.run.mockClear();
    expect((await service.list("one")).actions.at(-1)?.name).toBe("office.citation.cite");
    await expect(service.reply("office.citation.cite", { doc: 4, workspaceId: "all", items: [] })).resolves.toMatchObject({ ok: false, error: { code: "invalid_params" } });
    expect(office.run).not.toHaveBeenCalled();
  });
  it("resolves deprecated names on invoke and never lists them", async () => {
    const { service, transport, office } = fixture();
    expect(ACTION_ALIASES["library.note.get"]).toBe("note.get");
    const listed = (await service.list("one")).actions.map(spec => spec.name);
    expect(listed.filter(name => name in ACTION_ALIASES)).toEqual([]);
    // Every alias resolves to a listed action of its owner (the UI's from its specs).
    const ui = new Set(uiActionSpecs().map(spec => spec.name));
    const main: ActionCatalogue = JSON.parse(readFileSync(new URL("../../../../../../crates/key-actions/fixtures/main.json", import.meta.url), "utf8"));
    // Plugin packages' actions are listed by the hosts that link them, from their manifests.
    const plugins = new URL("../../../../../../plugins/", import.meta.url);
    const packaged = readdirSync(plugins).filter(dir => dir.startsWith("org.key.") && existsSync(new URL(`${dir}/manifest.json`, plugins)))
      .flatMap(dir => (JSON.parse(readFileSync(new URL(`${dir}/manifest.json`, plugins), "utf8")).contributes?.actions ?? []) as { name: string }[]);
    const owned = new Set([...desktop().actions, ...main.actions, ...packaged].map(spec => spec.name));
    for (const [old, current] of Object.entries(ACTION_ALIASES)) {
      expect(resolveActionAlias(old), old).toBe(current);
      expect(current in ACTION_ALIASES, `${current} is itself an alias`).toBe(false);
      if (current.startsWith("ui.")) expect(ui.has(current), current).toBe(true);
      else if (!current.startsWith("office.")) expect(owned.has(current), current).toBe(true);
    }
    await service.run("library.note.get", { workspaceId: "two", id: "n" });
    expect(transport).toHaveBeenLastCalledWith("actions_run", { action: "note.get", params: { workspaceId: "two", id: "n" } }, "two");
    await service.run("document.info", { doc: 4 });
    expect(office.run).toHaveBeenLastCalledWith("document.info", { doc: 4 });
    expect(await service.describe("library.summary", "one")).toMatchObject({ name: "library.summary.get" });
  });
  it("maps the merged actions' old parameters onto their new shape", async () => {
    const { transport, office } = fixture();
    const ui = { list: uiActionSpecs, run: vi.fn(async () => ({})) };
    const service = new ActionCatalogueService({ desktop: transport as ActionHosts["desktop"], office, ui });
    await service.run("ui.content.open", { windowId: 1, workspaceId: "w", content: { section: "note", noteId: "n" }, placement: { mode: "split", fromViewId: "v" } });
    expect(ui.run).toHaveBeenLastCalledWith("ui.tab.open", { windowId: 1, workspaceId: "w", target: { section: "note", noteId: "n" }, placement: { mode: "split", fromViewId: "v" } }, expect.any(Number));
    await service.run("ui.source.open", { windowId: 1, workspaceId: "w", sourceId: "s", read: true });
    expect(ui.run).toHaveBeenLastCalledWith("ui.tab.open", { windowId: 1, workspaceId: "w", target: { section: "source", sourceId: "s", read: true } }, expect.any(Number));
    await service.run("ui.tab.splitRight", { windowId: 1 });
    expect(ui.run).toHaveBeenLastCalledWith("ui.tab.split", { windowId: 1, direction: "right" }, expect.any(Number));
    await service.run("library.source.edit", { workspaceId: "two", ids: ["s"], edit: { patch: { title: "T" } } });
    expect(transport).toHaveBeenLastCalledWith("actions_run", { action: "library.source.update", params: { workspaceId: "two", ids: ["s"], edit: { patch: { title: "T" } } } }, "two");
  });
  it("preserves structured Rust failures through IPC and rejects malformed inputs or unknown names", async () => {
    const { service, transport } = fixture();
    const error = { action: "note.save", code: "invalid_params" as const, message: "body must be a string" };
    transport.mockImplementation(async (command) => command === "actions_list" ? desktop() : { ok: false, error });
    expect(await service.reply(error.action, { workspaceId: "one", body: null })).toEqual({ ok: false, error });
    expect(() => unwrapActionReply({ ok: false, error })).toThrow(ActionRunError);
    await expect(service.reply("library.noSuchAction", { workspaceId: "one" })).resolves.toMatchObject({ ok: false, error: { code: "unknown_action" } });
    await expect(service.reply("missing.action", {})).resolves.toMatchObject({ ok: false, error: { code: "unknown_action" } });
    await expect(service.reply("library.summary.get", null as never)).resolves.toMatchObject({ ok: false, error: { code: "invalid_params" } });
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
    const main = { handles: (name: string) => name === "workspace.get", list: vi.fn(async () => structuredClone(mainSpecs.actions)), run: vi.fn(async () => null) };
    const service = new ActionCatalogueService({ desktop: transport as ActionHosts["desktop"], office, main });
    expect((await service.list("two")).actions.slice(-mainSpecs.actions.length)).toEqual(mainSpecs.actions);
    expect(main.list).toHaveBeenCalledWith("two");
    office.list.mockClear();
    expect(await service.run("workspace.get", { workspaceId: "two" })).toBeNull();
    expect(main.run).toHaveBeenCalledWith("workspace.get", { workspaceId: "two" }, undefined);
    expect(office.list).not.toHaveBeenCalled();
    office.list.mockResolvedValue([officeSpec("workspace.get")]);
    await expect(service.list("two")).rejects.toThrow(/reserved namespace/);
  });
  it("retries discovery after a host failure and wraps transport failures without losing action identity", async () => {
    const { service, transport } = fixture();
    transport.mockRejectedValueOnce(Error("Host restarting"));
    await expect(service.list("one")).rejects.toThrow("Host restarting");
    expect((await service.list("one")).version).toBe(1);
    transport.mockRejectedValueOnce(Error("Backend busy"));
    await expect(service.reply("library.summary.get", { workspaceId: "one" })).resolves.toMatchObject({ ok: false, error: { action: "library.summary.get", code: "execution_failed", message: "Backend busy" } });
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
    const listed = (await list({ sender: { id: 7 } }, "one")) as { actions: { name: string }[] };
    expect(listed.actions.some((a) => a.name === "library.summary.get")).toBe(true);
    // A switched-off plugin's actions leave the window's list (the kernel's actions.visible).
    expect(listed.actions.some((a) => a.name.startsWith("review."))).toBe(true);
    await kernel().disable("org.key.review");
    try {
      const after = (await list({ sender: { id: 7 } }, "one")) as { actions: { name: string }[] };
      expect(after.actions.filter((a) => a.name.startsWith("review."))).toEqual([]);
      expect(after.actions.some((a) => a.name === "library.summary.get")).toBe(true);
    } finally {
      await kernel().enable("org.key.review");
    }
    expect(() => run({ sender: { id: 7 } }, "library.summary.get", { workspaceId: "hidden" })).toThrow(/Unknown/);
    expect(await run({ sender: { id: 7 } }, "library.summary.get", { workspaceId: "two" })).toMatchObject({ ok: true });
    expect(authorize).toHaveBeenLastCalledWith(7, "two", "library.summary.get");
  });
});

describe("a seam's fallback notice (M2)", () => {
  it("adds the kernel's notice to an object result, and leaves other results as they are", () => {
    const notice = "Local Transcriber, the media.transcriber you picked, is turned off, so Key's Transcription answered media.transcribe.";
    expect(withNotice({ cues: 3 }, notice)).toEqual({ cues: 3, notice });
    expect(withNotice({ cues: 3 }, undefined)).toEqual({ cues: 3 });
    expect(withNotice([1], notice)).toEqual([1]);
    expect(withNotice({ notice: "own" }, notice)).toEqual({ notice: "own" });
  });
});
