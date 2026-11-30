import { readFileSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ActionCatalogueService, mergeCatalogues, type ActionHosts } from "./actions";
import { WorkspaceActions } from "./actions-workspace";
import { Registry } from "./workspaces";
import type { ActionCatalogue } from "../shared/actions";
import type { WorkspaceActionParams, WorkspaceActionResults } from "../shared/actions-workspace";

const mock = vi.hoisted(() => ({ states: new Map<string, Record<string, unknown>>(), calls: [] as { command: string; args: any; root: string }[] }));
const mainCatalogue = (): ActionCatalogue => JSON.parse(readFileSync(new URL("../../../../../../crates/key-actions/fixtures/main.json", import.meta.url), "utf8"));
vi.mock("./rust-bridge", () => ({ RustHost: class {
  constructor(private options: { libraryRoot: string }) {}
  async invoke(command: string, args: Record<string, any>) {
    const root = this.options.libraryRoot;
    mock.calls.push({ command, args: structuredClone(args), root });
    if (command === "workspace_initialize") {
      if (!mock.states.has(root)) mock.states.set(root, { id: `w${mock.states.size + 1}`, name: args.name, root: dirname(root), icon: null, color: null });
    }
    if (command === "workspace_initialize" || command === "workspace_info") return structuredClone(mock.states.get(root) ?? null);
    if (command === "actions_main_prepare") return { ok: true, result: { workspaceId: args.params.workspaceId, command: "workspace_info", args: {} } };
    if (command === "actions_main_list") return mainCatalogue();
    throw Error(`Unexpected mock host command: ${command}`);
  }
  setPrelude() {}
  close() {}
} }));
const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); mock.states.clear(); mock.calls.length = 0; });
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "key-workspace-actions-"));
  const registry = new Registry({ registryDir: join(root, "registry"), defaultWorkspaceParent: root, hostExecutable: "never-started" });
  cleanups.push(async () => { registry.close(); await rm(root, { recursive: true, force: true }); });
  const one = await registry.add(join(root, "One"), "One"), two = await registry.add(join(root, "Two"), "Two");
  const actions = new WorkspaceActions({ registry });
  const office = { list: vi.fn(async () => []), run: vi.fn() };
  const desktop = vi.fn() as ActionHosts["desktop"];
  const service = new ActionCatalogueService({ desktop, office, main: actions });
  const saved = () => readFile(join(root, "registry", "workspaces.json"), "utf8");
  mock.calls.length = 0;
  return { root, registry, one, two, actions, service, office, desktop, saved };
}
describe("typed main workspace actions", () => {
  it("lists Rust main specs with detached ownership, caching and explicit workspace discovery", async () => {
    const { actions, one, two } = await fixture();
    const listed = await actions.list(one.id);
    expect(listed).toEqual(mainCatalogue().actions);
    listed[0].params.type = "corrupted";
    expect(await actions.list(two.id)).toEqual(mainCatalogue().actions);
    expect(mock.calls).toEqual([{ command: "actions_main_list", args: {}, root: join(one.root, ".key") }]);
    expect(() => mergeCatalogues({ version: 1, actions: [] }, [], [], [{ ...listed[0], target: "desktop" }])).toThrow(/another target/);
    expect(() => mergeCatalogues({ version: 1, actions: [listed[0]] }, [], [], listed)).toThrow(/another target/);
    const valid = mainCatalogue().actions;
    expect(() => mergeCatalogues({ version: 1, actions: [] }, [], [], [...valid, valid[0]])).toThrow(/Duplicate/);
  });
  it("reads only the named real registry host, preserving nulls, hints and registry data without Office startup", async () => {
    const { service, registry, one, two, office, desktop, saved } = await fixture();
    const before = await saved();
    const invoke = vi.spyOn(registry, "invoke");
    const params: WorkspaceActionParams["workspace.info"] = { workspaceId: two.id };
    const value = await service.run<WorkspaceActionResults["workspace.info"]>("workspace.info", params, { gesture: false, priority: "visible", background: true, supersede: "identity" });
    expect(value).toEqual({ ...two, icon: null, color: null });
    expect(mock.calls).toEqual([
      { command: "actions_main_prepare", args: { action: "workspace.info", params }, root: join(two.root, ".key") },
      { command: "workspace_info", args: { $background: true, $supersede: "identity" }, root: join(two.root, ".key") },
    ]);
    expect(await saved()).toBe(before);
    expect(invoke).toHaveBeenLastCalledWith("workspace_info", { $background: true, $supersede: "identity" }, two.id, { gesture: false, priority: "visible" });
    expect((await registry.known()).find(w => w.id === one.id)).toEqual(one);
    expect(office.list).not.toHaveBeenCalled(); expect(office.run).not.toHaveBeenCalled(); expect(desktop).not.toHaveBeenCalled();
    mock.states.delete(join(two.root, ".key"));
    expect(await service.run("workspace.info", params)).toBeNull();
  });
  it("refuses aggregate, unknown and unregistered workspace targets before running any identity read", async () => {
    const { service, office } = await fixture();
    for (const workspaceId of [undefined, "all", "", "   "]) expect(await service.reply("workspace.info", { workspaceId })).toMatchObject({ ok: false, error: { code: "invalid_params" } });
    expect(mock.calls).toEqual([]);
    expect(await service.reply("workspace.unknown", { workspaceId: "w1" })).toMatchObject({ ok: false, error: { code: "unknown_action" } });
    expect(await service.reply("workspace.info", { workspaceId: "missing" })).toMatchObject({ ok: false, error: { code: "execution_failed", message: "Workspace is not registered" } });
    expect(mock.calls).toEqual([]); expect(office.list).not.toHaveBeenCalled();
  });
  it("preserves Rust validation failures and refuses unexpected prepared targets", async () => {
    const failure = { action: "workspace.info", code: "invalid_params", message: "unknown field current" };
    const invoke = vi.fn(async () => ({ ok: false, error: failure }));
    const registry = { invoke: invoke as unknown as Registry["invoke"] };
    const actions = new WorkspaceActions({ registry });
    const service = new ActionCatalogueService({ desktop: vi.fn(), office: { list: vi.fn(), run: vi.fn() }, main: actions });
    expect(await service.reply("workspace.info", { workspaceId: "two", current: true })).toEqual({ ok: false, error: failure });
    expect(invoke).toHaveBeenCalledTimes(1);
    for (const result of [{ workspaceId: "other", command: "workspace_info", args: {} }, { workspaceId: "two", command: "workspace_rename", args: { name: "No" } }]) {
      invoke.mockResolvedValueOnce({ ok: true, result } as never);
      expect(await service.reply("workspace.info", { workspaceId: "two" })).toMatchObject({ ok: false, error: { code: "execution_failed", message: expect.stringContaining("unexpected target") } });
    }
    expect(invoke).toHaveBeenCalledTimes(3);
  });
});
