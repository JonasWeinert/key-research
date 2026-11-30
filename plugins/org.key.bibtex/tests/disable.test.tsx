// @vitest-environment jsdom
// Turning org.key.bibtex off and on (docs/architecture/plugin-packages.md, "Disabling"), in the
// renderer and main: the JabRef / BibDesk tile and its .bib panel and the linked files' section of Workspace Settings › Zotero go at once, the rest of the Add sheet
// keeps working, main's sync timer stops and its host prelude (which starts the auto-export
// watcher in each host) goes, and turning it on brings all of it back without a reload. The
// kernel's and the host's halves are tested in crates/key-bibsync/tests/lifecycle.rs.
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

const ID = "org.key.bibtex";
const surfaces = () => ({
  add: addManagers.all().filter((c) => c.owner === ID).map((c) => c.data.id),
  settings: contributedSettingsSections("workspace", "zotero").some((s) => s.id === "workspace.zotero.bib"),
});

it("loads from the package through the shell's plugin index", async () => {
  const { pluginModules } = await import("../../../apps/key-office/apps/key/src/renderer/plugin-index");
  expect(Object.keys(pluginModules).some((file) => file.endsWith("plugins/org.key.bibtex/ui/index.tsx"))).toBe(true);
  expect(surfaces()).toEqual({ add: ["bib"], settings: true });
});

it("hides its tile and settings while it is off, keeps the other managers, and brings them back", async () => {
  await kernelPlugins.setEnabled({ pluginId: ID, enabled: false });
  expect(isPluginEnabled(ID)).toBe(false);
  expect(surfaces()).toEqual({ add: [], settings: false });
  expect(addManagers.all().map((m) => m.data.id)).toContain("mendeley");
  expect(addManagers.all().map((m) => m.data.id)).not.toContain("bib");
  await kernelPlugins.setEnabled({ pluginId: ID, enabled: true });
  expect(surfaces()).toEqual({ add: ["bib"], settings: true });
});

it("stops main's sync timer with the plugin and starts it again", async () => {
  vi.useFakeTimers();
  const { MainPlugins } = await import("../../../apps/key-office/apps/key/src/main/app-plugins");
  const { default: plugin } = await import("../main/plugin");
  const replyAs = vi.fn(async () => ({ ok: true, result: { ran: false } }));
  // One workspace has synced before: its host keeps the sync's state.
  const { mkdtempSync, mkdirSync, writeFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const root = mkdtempSync(join(tmpdir(), "key-bibtex-"));
  mkdirSync(join(root, ".key"));
  writeFileSync(join(root, ".key", "bib-sync.sqlite"), "");
  const broadcast = vi.fn(async () => undefined);
  const plugins = new MainPlugins([plugin]);
  await plugins.activate(() => ({ catalogue: { replyAs }, workspaceFolders: async () => [{ id: "w1", root }], broadcast }) as never);
  expect(plugins.preludeRequests()).toEqual([{ command: "store_autoexport_targets", args: {} }]);
  expect(broadcast).toHaveBeenCalledWith("store_autoexport_targets", {});
  await vi.advanceTimersByTimeAsync(15_000);
  expect(replyAs).toHaveBeenCalledWith({ kind: "plugin", pluginId: ID }, "library.bibFile.sync", expect.objectContaining({ workspaceId: "w1" }), { background: true });
  await plugins.stateChanged({ id: ID, state: "disabled" });
  expect(electron.app.off).toHaveBeenCalledWith("browser-window-focus", expect.any(Function));
  expect(plugins.running).toBe(false);
  expect(plugins.preludeRequests()).toEqual([]);
  replyAs.mockClear();
  await vi.advanceTimersByTimeAsync(15_000 * 4);
  expect(replyAs).not.toHaveBeenCalled();
  await plugins.stateChanged({ id: ID, state: "enabled" });
  await vi.advanceTimersByTimeAsync(15_000);
  expect(replyAs).toHaveBeenCalled();
  await plugins.stop();
  vi.useRealTimers();
});
