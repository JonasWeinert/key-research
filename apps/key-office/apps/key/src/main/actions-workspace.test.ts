import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ActionCatalogueService, mergeCatalogues, type ActionHosts } from "./actions";
import { WorkspaceActions, requireWorkspaceActionOwner } from "./actions-workspace";
import { registerActionIpc } from "./actions-ipc";
import { Registry } from "./workspaces";
import type { ActionCatalogue } from "../shared/actions";
import type { WorkspaceActionParams, WorkspaceActionResults } from "../shared/actions-workspace";
import type { IpcMain } from "electron";

const mock = vi.hoisted(() => ({ states: new Map<string, Record<string, unknown>>(), calls: [] as { command: string; args: any; root: string }[], before: undefined as undefined | ((command: string, args: Record<string, any>) => Promise<void>), hosts: [] as { options: { libraryRoot: string; onExit?: (e: Error) => void } }[] }));
const mainCatalogue = (): ActionCatalogue => JSON.parse(readFileSync(new URL("../../../../../../crates/key-actions/fixtures/main.json", import.meta.url), "utf8"));
vi.mock("./rust-bridge", () => ({ RustHost: class {
  constructor(public options: { libraryRoot: string; onExit?: (e: Error) => void }) { mock.hosts.push(this); }
  async invoke(command: string, args: Record<string, any>) {
    const root = this.options.libraryRoot;
    mock.calls.push({ command, args: structuredClone(args), root });
    await mock.before?.(command, args);
    if (command === "workspace_initialize") {
      if (!mock.states.has(root)) mock.states.set(root, { id: `w${mock.states.size + 1}`, name: args.name, root: dirname(root), icon: null, color: null });
    }
    if (command === "workspace_initialize" || command === "workspace_info") return structuredClone(mock.states.get(root) ?? null);
    if (command === "workspace_rename") {
      const state = mock.states.get(root)!;
      state.name = args.name.trim();
      return structuredClone(state);
    }
    if (command === "workspace_set_appearance") {
      const state = mock.states.get(root)!;
      Object.assign(state, { icon: args.icon.trim(), color: args.color });
      return structuredClone(state);
    }
    if (command === "actions_main_prepare") {
      const { workspaceId, ...fields } = args.params;
      return { ok: true, result: { workspaceId, command: ({ "workspace.get": "workspace_info", "workspace.rename": "workspace_rename", "workspace.appearance.set": "workspace_set_appearance" } as Record<string, string>)[args.action], args: fields } };
    }
    if (command === "actions_main_list") return mainCatalogue();
    throw Error(`Unexpected mock host command: ${command}`);
  }
  setPrelude() {}
  close() {}
} }));
const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); mock.states.clear(); mock.calls.length = 0; mock.before = undefined; });
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "key-workspace-actions-"));
  const registry = new Registry({ registryDir: join(root, "registry"), defaultWorkspaceParent: root, hostExecutable: "never-started" });
  cleanups.push(async () => { registry.close(); await rm(root, { recursive: true, force: true }); });
  const one = await registry.add(join(root, "One"), "One"), two = await registry.add(join(root, "Two"), "Two");
  const refreshWorkspaces = vi.fn(async () => {}), launcherChanged = vi.fn();
  const actions = new WorkspaceActions({ registry, refreshWorkspaces, launcherChanged });
  const office = { list: vi.fn(async () => []), run: vi.fn() };
  const desktop = vi.fn() as ActionHosts["desktop"];
  const service = new ActionCatalogueService({ desktop, office, main: actions });
  const saved = () => readFile(join(root, "registry", "workspaces.json"), "utf8");
  mock.calls.length = 0;
  return { root, registry, one, two, actions, service, office, desktop, saved, refreshWorkspaces, launcherChanged };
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
    const params: WorkspaceActionParams["workspace.get"] = { workspaceId: two.id };
    const value = await service.run<WorkspaceActionResults["workspace.get"]>("workspace.get", params, { gesture: false, priority: "visible", background: true, supersede: "identity" });
    expect(value).toEqual({ ...two, icon: null, color: null });
    expect(mock.calls).toEqual([
      { command: "actions_main_prepare", args: { action: "workspace.get", params }, root: join(two.root, ".key") },
      { command: "workspace_info", args: { $background: true, $supersede: "identity" }, root: join(two.root, ".key") },
    ]);
    expect(await saved()).toBe(before);
    expect(invoke).toHaveBeenLastCalledWith("workspace_info", { $background: true, $supersede: "identity" }, two.id, { gesture: false, priority: "visible" });
    expect((await registry.known()).find(w => w.id === one.id)).toEqual(one);
    expect(office.list).not.toHaveBeenCalled(); expect(office.run).not.toHaveBeenCalled(); expect(desktop).not.toHaveBeenCalled();
    mock.states.delete(join(two.root, ".key"));
    expect(await service.run("workspace.get", params)).toBeNull();
  });
  it("refuses aggregate, unknown and unregistered workspace targets before running any identity read", async () => {
    const { service, office } = await fixture();
    for (const workspaceId of [undefined, "all", "", "   "]) expect(await service.reply("workspace.get", { workspaceId })).toMatchObject({ ok: false, error: { code: "invalid_params" } });
    expect(mock.calls).toEqual([]);
    expect(await service.reply("workspace.unknown", { workspaceId: "w1" })).toMatchObject({ ok: false, error: { code: "unknown_action" } });
    expect(await service.reply("workspace.get", { workspaceId: "missing" })).toMatchObject({ ok: false, error: { code: "execution_failed", message: "Workspace is not registered" } });
    expect(mock.calls).toEqual([]); expect(office.list).not.toHaveBeenCalled();
  });
  it("preserves Rust validation failures and refuses unexpected prepared targets", async () => {
    const failure = { action: "workspace.get", code: "invalid_params", message: "unknown field current" };
    const invoke = vi.fn(async () => ({ ok: false, error: failure }));
    const registry = { invoke: invoke as unknown as Registry["invoke"], rename: vi.fn(), setAppearance: vi.fn() };
    const actions = new WorkspaceActions({ registry, refreshWorkspaces: vi.fn(), launcherChanged: vi.fn() });
    const service = new ActionCatalogueService({ desktop: vi.fn(), office: { list: vi.fn(), run: vi.fn() }, main: actions });
    expect(await service.reply("workspace.get", { workspaceId: "two", current: true })).toEqual({ ok: false, error: failure });
    expect(invoke).toHaveBeenCalledTimes(1);
    for (const result of [{ workspaceId: "other", command: "workspace_info", args: {} }, { workspaceId: "two", command: "workspace_rename", args: { name: "No" } }]) {
      invoke.mockResolvedValueOnce({ ok: true, result } as never);
      expect(await service.reply("workspace.get", { workspaceId: "two" })).toMatchObject({ ok: false, error: { code: "execution_failed", message: expect.stringContaining("unexpected target") } });
    }
    expect(invoke).toHaveBeenCalledTimes(3);
  });
  it("renames through the real registry, persists the canonical root and waits for refresh before launcher delivery", async () => {
    const { registry, service, one, two, saved, refreshWorkspaces, launcherChanged } = await fixture();
    const state = mock.states.get(join(two.root, ".key"))!;
    state.root = "/old/location";
    const order: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    refreshWorkspaces.mockImplementation(async () => {
      expect(JSON.parse(await saved()).workspaces.find((w: any) => w.id === two.id).name).toBe("Doctoral thesis 🪶");
      order.push("refresh"); await gate;
    });
    launcherChanged.mockImplementation(() => { order.push("launcher"); });
    let resolved = false;
    const renamed = service.run<WorkspaceActionResults["workspace.rename"]>("workspace.rename", { workspaceId: two.id, name: "  Doctoral thesis 🪶  " }).then(result => { resolved = true; return result; });
    await vi.waitFor(() => expect(order).toEqual(["refresh"]));
    expect(resolved).toBe(false); expect(launcherChanged).not.toHaveBeenCalled();
    release();
    expect(await renamed).toEqual({ ...two, name: "Doctoral thesis 🪶" });
    expect(order).toEqual(["refresh", "launcher"]);
    expect((await registry.known()).find(w => w.id === one.id)).toEqual(one);
    expect(mock.calls.map(call => [call.command, call.root, call.args])).toEqual([
      ["actions_main_prepare", join(two.root, ".key"), { action: "workspace.rename", params: { workspaceId: two.id, name: "  Doctoral thesis 🪶  " } }],
      ["workspace_rename", join(two.root, ".key"), { name: "Doctoral thesis 🪶" }],
    ]);
    const listed = await registry.known();
    listed[1].name = "Detached";
    expect((await registry.known())[1].name).toBe("Doctoral thesis 🪶");
  });
  it("keeps registry serialization and recovers after rejected names and host failures without native delivery", async () => {
    const { service, one, saved, refreshWorkspaces, launcherChanged } = await fixture();
    const before = await saved();
    for (const name of ["", " ", "x".repeat(257)]) expect(await service.reply("workspace.rename", { workspaceId: one.id, name })).toMatchObject({ ok: false, error: { code: "execution_failed" } });
    expect(await saved()).toBe(before);
    expect(mock.calls.filter(c => c.command === "workspace_rename")).toEqual([]);
    mock.before = async command => { if (command === "workspace_rename") throw Error("Host rejected name"); };
    expect(await service.reply("workspace.rename", { workspaceId: one.id, name: "Rejected" })).toMatchObject({ ok: false, error: { message: "Host rejected name" } });
    expect(await saved()).toBe(before); expect(refreshWorkspaces).not.toHaveBeenCalled(); expect(launcherChanged).not.toHaveBeenCalled();
    const writes: string[] = [];
    let active = 0, maximum = 0;
    mock.before = async (command, args) => {
      if (command !== "workspace_rename") return;
      active++; maximum = Math.max(maximum, active);
      await Promise.resolve(); writes.push(args.name); active--;
    };
    await Promise.all([service.run("workspace.rename", { workspaceId: one.id, name: "First" }), service.run("workspace.rename", { workspaceId: one.id, name: "Second" })]);
    expect(writes).toEqual(["First", "Second"]); expect(maximum).toBe(1);
    expect(JSON.parse(await saved()).workspaces[0].name).toBe("Second");
    expect(refreshWorkspaces).toHaveBeenCalledTimes(2); expect(launcherChanged).toHaveBeenCalledTimes(2);
  });
  it("retains existing post-write registry and refresh failure behavior without emitting launcher success", async () => {
    const { root, registry, service, one, saved, refreshWorkspaces, launcherChanged } = await fixture();
    const file = join(root, "registry", "workspaces.json"), backup = join(root, "registry", "saved.json");
    const before = await saved();
    await rename(file, backup); await mkdir(file);
    expect(await service.reply("workspace.rename", { workspaceId: one.id, name: "Written before cache failure" })).toMatchObject({ ok: false, error: { code: "execution_failed" } });
    expect(await readFile(backup, "utf8")).toBe(before);
    expect((await registry.known())[0].name).toBe("Written before cache failure");
    expect(refreshWorkspaces).not.toHaveBeenCalled(); expect(launcherChanged).not.toHaveBeenCalled();
    await rm(file, { recursive: true }); await rename(backup, file);
    refreshWorkspaces.mockRejectedValueOnce(Error("Refresh failed"));
    expect(await service.reply("workspace.rename", { workspaceId: one.id, name: "Saved before refresh failure" })).toMatchObject({ ok: false, error: { message: "Refresh failed" } });
    expect(JSON.parse(await saved()).workspaces[0].name).toBe("Saved before refresh failure");
    expect(launcherChanged).not.toHaveBeenCalled();
    expect(await service.run("workspace.rename", { workspaceId: one.id, name: "Recovered" })).toMatchObject({ name: "Recovered" });
    expect(launcherChanged).toHaveBeenCalledTimes(1);
  });
  it("enforces shell-only rename before preparation while allowing reader identity reads", async () => {
    const { service, one } = await fixture();
    const handlers = new Map<string, (...args: any[]) => any>();
    registerActionIpc({ handle: (name, run) => handlers.set(name, run) } as Pick<IpcMain, "handle">, service, (sender, workspaceId, action) => {
      if (![7, 8].includes(sender)) throw Error("Unknown view");
      if (sender === 8 && workspaceId !== one.id) throw Error("Action workspace differs from the owning view");
      requireWorkspaceActionOwner(action, sender === 7);
    });
    const run = handlers.get("key:action")!;
    expect(() => run({ sender: { id: 8 } }, "workspace.rename", { workspaceId: one.id, name: "Denied" })).toThrow(/Only the workspace shell/);
    expect(mock.calls).toEqual([]);
    expect(await run({ sender: { id: 8 } }, "workspace.get", { workspaceId: one.id })).toMatchObject({ ok: true, result: { id: one.id } });
    expect(await run({ sender: { id: 7 } }, "workspace.rename", { workspaceId: one.id, name: "Allowed" })).toMatchObject({ ok: true, result: { name: "Allowed" } });
    mock.calls.length = 0;
    expect(() => run({ sender: { id: 8 } }, "workspace.appearance.set", { workspaceId: one.id, icon: "🔬", color: "#112233" })).toThrow(/Only the workspace shell/);
    expect(mock.calls).toEqual([]);
    expect(await run({ sender: { id: 7 } }, "workspace.appearance.set", { workspaceId: one.id, icon: "🔬", color: "#112233" })).toMatchObject({ ok: true, result: { icon: "🔬", color: "#112233" } });
  });
  it("persists appearance through the real registry and notifies only the launcher after saving", async () => {
    const { root, registry, service, one, two, saved, refreshWorkspaces, launcherChanged } = await fixture();
    mock.states.get(join(two.root, ".key"))!.root = "/old/location";
    launcherChanged.mockImplementation(() => {
      const entry = JSON.parse(readFileSync(join(root, "registry", "workspaces.json"), "utf8")).workspaces.find((w: any) => w.id === two.id);
      expect(entry).toEqual({ ...two, icon: "🔬", color: "#aBc123" });
    });
    const params: WorkspaceActionParams["workspace.appearance.set"] = { workspaceId: two.id, icon: "  🔬  ", color: "#aBc123" };
    const value = await service.run<WorkspaceActionResults["workspace.appearance.set"]>("workspace.appearance.set", params, { priority: "background", background: true });
    expect(value).toEqual({ ...two, icon: "🔬", color: "#aBc123" });
    expect(launcherChanged).toHaveBeenCalledTimes(1); expect(refreshWorkspaces).not.toHaveBeenCalled();
    expect((await registry.known()).find(w => w.id === one.id)).toEqual(one);
    expect(mock.calls).toEqual([
      { command: "actions_main_prepare", args: { action: "workspace.appearance.set", params }, root: join(two.root, ".key") },
      { command: "workspace_set_appearance", args: { icon: "  🔬  ", color: "#aBc123" }, root: join(two.root, ".key") },
    ]);
    expect(JSON.parse(await saved()).workspaces.find((w: any) => w.id === two.id)).toEqual(value);
  });
  it("serializes appearance with rename and recovers from host failures without changing cache or notifying", async () => {
    const { registry, service, one, saved, refreshWorkspaces, launcherChanged } = await fixture();
    const before = await saved();
    mock.before = async command => { if (command === "workspace_set_appearance") throw Error("Choose a valid colour"); };
    expect(await service.reply("workspace.appearance.set", { workspaceId: one.id, icon: "🔬", color: "invalid" })).toMatchObject({ ok: false, error: { code: "execution_failed", message: "Choose a valid colour" } });
    expect(await saved()).toBe(before); expect((await registry.known())[0]).toEqual(one);
    expect(refreshWorkspaces).not.toHaveBeenCalled(); expect(launcherChanged).not.toHaveBeenCalled();
    const writes: string[] = [];
    let active = 0, maximum = 0;
    mock.before = async command => {
      if (!["workspace_set_appearance", "workspace_rename"].includes(command)) return;
      active++; maximum = Math.max(maximum, active); await Promise.resolve(); writes.push(command); active--;
    };
    await Promise.all([
      service.run("workspace.appearance.set", { workspaceId: one.id, icon: "🌱", color: "#112233" }),
      service.run("workspace.rename", { workspaceId: one.id, name: "Research" }),
    ]);
    expect(writes).toEqual(["workspace_set_appearance", "workspace_rename"]); expect(maximum).toBe(1);
    expect(JSON.parse(await saved()).workspaces[0]).toMatchObject({ name: "Research", icon: "🌱", color: "#112233" });
    expect(launcherChanged).toHaveBeenCalledTimes(2); expect(refreshWorkspaces).toHaveBeenCalledTimes(1);
  });
  it("retains the existing post-write appearance cache failure and supports clearing the icon afterwards", async () => {
    const { root, registry, service, one, saved, refreshWorkspaces, launcherChanged } = await fixture();
    const file = join(root, "registry", "workspaces.json"), backup = join(root, "registry", "saved.json");
    const before = await saved();
    await rename(file, backup); await mkdir(file);
    expect(await service.reply("workspace.appearance.set", { workspaceId: one.id, icon: "🔬", color: "#112233" })).toMatchObject({ ok: false, error: { code: "execution_failed" } });
    expect(await readFile(backup, "utf8")).toBe(before);
    expect((await registry.known())[0]).toMatchObject({ icon: "🔬", color: "#112233" });
    expect(launcherChanged).not.toHaveBeenCalled(); expect(refreshWorkspaces).not.toHaveBeenCalled();
    await rm(file, { recursive: true }); await rename(backup, file);
    expect(await service.run("workspace.appearance.set", { workspaceId: one.id, icon: "  ", color: "#112233" })).toMatchObject({ icon: "", color: "#112233" });
    expect(JSON.parse(await saved()).workspaces[0].icon).toBe("");
    expect(launcherChanged).toHaveBeenCalledTimes(1); expect(refreshWorkspaces).not.toHaveBeenCalled();
  });
});

describe("workspace hosts", () => {
  it("says when a host stops, so what it held on the scheduler's ledger goes back", async () => {
    const root = await mkdtemp(join(tmpdir(), "key-workspace-hosts-"));
    const closed = vi.fn();
    const registry = new Registry({ registryDir: join(root, "registry"), defaultWorkspaceParent: root, hostExecutable: "never-started", onHostClosed: closed });
    cleanups.push(async () => { registry.close(); await rm(root, { recursive: true, force: true }); });
    const one = await registry.add(join(root, "One"), "One");
    await registry.invoke("workspace_info", {}, one.id);
    // It exits on its own (a crash): its slots go at once; the next call starts it again.
    mock.hosts.findLast((h) => h.options.libraryRoot === join(one.root, ".key") && !!h.options.onExit)!.options.onExit!(Error("crashed"));
    expect(closed).toHaveBeenCalledWith(one.id);
    closed.mockClear();
    // Closed with the registry (Key quits): said once per running host.
    registry.close();
    expect(closed.mock.calls).toEqual([[one.id]]);
  });
});
