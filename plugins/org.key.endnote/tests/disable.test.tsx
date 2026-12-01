// @vitest-environment jsdom
// Turning org.key.endnote off and on (docs/architecture/plugin-packages.md, "Disabling"), in the
// renderer and main: the EndNote tile and panel and the followed library's section of Workspace Settings › Zotero go at once, the rest of the Add sheet
// keeps working, main's sync timer stops, and turning it on brings all of it back without a reload. The
// kernel's and the host's halves are tested in crates/key-endnote/tests/lifecycle.rs.
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { isPluginEnabled, kernelPlugins, resetPluginsForTest } from "../../../apps/key-office/apps/key/src/renderer/contributions/lifecycle";
import { addManagers } from "../../../apps/key-office/apps/key/src/renderer/contributions/add-managers";
import { contributedSettingsSections } from "../../../apps/key-office/apps/key/src/renderer/settings-catalog";

const electron = vi.hoisted(() => ({ app: { on: vi.fn(), off: vi.fn() } }));
vi.mock("electron", () => electron);

(globalThis as { key?: object }).key = { on: () => () => {} };
beforeAll(async () => {
  // As the shell does: every plugin's renderer half, the packages' with them.
  await import("../../../apps/key-office/apps/key/src/renderer/plugin-index");
});
afterEach(resetPluginsForTest);

const ID = "org.key.endnote";
const surfaces = () => ({
  add: addManagers.all().filter((c) => c.owner === ID).map((c) => c.data.id),
  settings: contributedSettingsSections("workspace", "zotero").some((s) => s.id === "workspace.zotero.endnote"),
});

it("loads from the package through the shell's plugin index", async () => {
  const { pluginModules } = await import("../../../apps/key-office/apps/key/src/renderer/plugin-index");
  expect(Object.keys(pluginModules).some((file) => file.endsWith("plugins/org.key.endnote/ui/index.tsx"))).toBe(true);
  expect(surfaces()).toEqual({ add: ["endnote"], settings: true });
});

it("hides its tile and settings while it is off, keeps the other managers, and brings them back", async () => {
  await kernelPlugins.setEnabled({ pluginId: ID, enabled: false });
  expect(isPluginEnabled(ID)).toBe(false);
  expect(surfaces()).toEqual({ add: [], settings: false });
  expect(addManagers.all().map((m) => m.data.id)).toContain("mendeley");
  expect(addManagers.all().map((m) => m.data.id)).not.toContain("endnote");
  await kernelPlugins.setEnabled({ pluginId: ID, enabled: true });
  expect(surfaces()).toEqual({ add: ["endnote"], settings: true });
});

it("runs its sync as the scheduler's job, asks for a run when a window gets focus, and stops with the plugin", async () => {
  vi.useFakeTimers();
  const { MainPlugins } = await import("../../../apps/key-office/apps/key/src/main/app-plugins");
  const { default: plugin } = await import("../main/plugin");
  const replyAs = vi.fn(async (_caller: unknown, name: string) => ({ ok: true, result: name === "scheduler.job.run" ? { queued: true } : { ran: false } }));
  // One workspace has synced before: its host keeps the sync's state.
  const { mkdtempSync, mkdirSync, writeFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const root = mkdtempSync(join(tmpdir(), "key-endnote-"));
  mkdirSync(join(root, ".key"));
  writeFileSync(join(root, ".key", "endnote-sync.sqlite"), "");
  const broadcast = vi.fn(async () => undefined);
  const plugins = new MainPlugins([plugin]);
  await plugins.activate(() => ({ catalogue: { replyAs }, workspaceFolders: async () => [{ id: "w1", root }], broadcast }) as never);
  const syncs = () => replyAs.mock.calls.filter((c) => c[1] === "library.endnote.sync");
  const asks = () => replyAs.mock.calls.filter((c) => c[1] === "scheduler.job.run");
  // No timer of its own: the scheduler's job runs it (manifest `sync`, every 30 s, no grace).
  await vi.advanceTimersByTimeAsync(60_000);
  expect(syncs()).toHaveLength(0);
  expect(await plugins.runAction("library.endnote.syncAll", {})).toEqual({ synced: 0 });
  expect(syncs()[0]).toEqual([{ kind: "plugin", pluginId: ID }, "library.endnote.sync", expect.objectContaining({ workspaceId: "w1" }), { background: true }]);
  // A window gets focus: within five seconds of the last run nothing is asked; after, the
  // scheduler is asked to run the job now, as the plugin.
  const focus = electron.app.on.mock.calls.findLast((c) => c[0] === "browser-window-focus")![1] as () => void;
  focus();
  expect(asks()).toHaveLength(0);
  await vi.advanceTimersByTimeAsync(5_000);
  focus();
  await vi.advanceTimersByTimeAsync(0);
  expect(asks()).toEqual([[{ kind: "plugin", pluginId: ID }, "scheduler.job.run", { job: "sync" }, { background: true }]]);
  // Without the scheduler (the kernel is restarting), focus still syncs, here.
  replyAs.mockImplementationOnce(async () => { throw new Error("kernel down"); });
  await vi.advanceTimersByTimeAsync(5_000);
  const before = syncs().length;
  focus();
  await vi.advanceTimersByTimeAsync(0);
  expect(syncs().length).toBe(before + 1);
  await plugins.stateChanged({ id: ID, state: "disabled" });
  expect(electron.app.off).toHaveBeenCalledWith("browser-window-focus", focus);
  expect(plugins.running).toBe(false);
  await expect(plugins.runAction("library.endnote.syncAll", {})).rejects.toThrow(/not running/);
  await plugins.stateChanged({ id: ID, state: "enabled" });
  expect(await plugins.runAction("library.endnote.syncAll", {})).toEqual({ synced: 0 });
  await plugins.stop();
  vi.useRealTimers();
});
