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
import { seam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import { statusItems } from "../../../apps/key-office/apps/key/src/renderer/contributions/status";

const electron = vi.hoisted(() => ({ app: { on: vi.fn(), off: vi.fn() } }));
vi.mock("electron", () => electron);
// The export sheet drawn in place, without the window's drawer.
vi.mock("../../../apps/key-office/apps/key/src/renderer/GlobalDrawer", () => ({ GlobalDrawer: ({ children }: { children: unknown }) => children }));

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
  // Automatic exports: their section of Citations & export, the failing-export status item and
  // the export sheet's "Keep exported…" (the seam).
  autoExport: [
    contributedSettingsSections("workspace", "citations").some((s) => s.id === "workspace.citations.autoexport"),
    statusItems.all().some((s) => s.owner === ID && s.data.id === "autoexport"),
    !!seam("org.key.bibtex.autoExport"),
  ],
});
const ON = { add: ["bib"], settings: true, autoExport: [true, true, true] };
const OFF = { add: [], settings: false, autoExport: [false, false, false] };

it("loads from the package through the shell's plugin index", async () => {
  const { pluginModules } = await import("../../../apps/key-office/apps/key/src/renderer/plugin-index");
  expect(Object.keys(pluginModules).some((file) => file.endsWith("plugins/org.key.bibtex/ui/index.tsx"))).toBe(true);
  expect(surfaces()).toEqual(ON);
});

it("hides its tile, settings and automatic exports while it is off, keeps the other managers, and brings them back", async () => {
  await kernelPlugins.setEnabled({ pluginId: ID, enabled: false });
  expect(isPluginEnabled(ID)).toBe(false);
  expect(surfaces()).toEqual(OFF);
  expect(addManagers.all().map((m) => m.data.id)).toContain("mendeley");
  expect(addManagers.all().map((m) => m.data.id)).not.toContain("bib");
  await kernelPlugins.setEnabled({ pluginId: ID, enabled: true });
  expect(surfaces()).toEqual(ON);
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
  const root = mkdtempSync(join(tmpdir(), "key-bibtex-"));
  mkdirSync(join(root, ".key"));
  writeFileSync(join(root, ".key", "bib-sync.sqlite"), "");
  const broadcast = vi.fn(async () => undefined);
  const plugins = new MainPlugins([plugin]);
  await plugins.activate(() => ({ catalogue: { replyAs }, workspaceFolders: async () => [{ id: "w1", root }], broadcast }) as never);
  expect(plugins.preludeRequests()).toEqual([{ command: "store_autoexport_targets", args: {} }]);
  expect(broadcast).toHaveBeenCalledWith("store_autoexport_targets", {});
  const syncs = () => replyAs.mock.calls.filter((c) => c[1] === "library.bibFile.sync");
  const asks = () => replyAs.mock.calls.filter((c) => c[1] === "scheduler.job.run");
  // No timer of its own: the scheduler's job runs it (manifest `sync`, every 15 s, no grace).
  await vi.advanceTimersByTimeAsync(60_000);
  expect(syncs()).toHaveLength(0);
  expect(await plugins.runAction("library.bibFile.syncAll", {})).toEqual({ synced: 0 });
  expect(syncs()[0]).toEqual([{ kind: "plugin", pluginId: ID }, "library.bibFile.sync", expect.objectContaining({ workspaceId: "w1" }), { background: true }]);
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
  await expect(plugins.runAction("library.bibFile.syncAll", {})).rejects.toThrow(/not running/);
  await plugins.stateChanged({ id: ID, state: "enabled" });
  expect(await plugins.runAction("library.bibFile.syncAll", {})).toEqual({ synced: 0 });
  await plugins.stop();
  vi.useRealTimers();
});

it("keeps citation keys, which are the core citations plugin's, while it is off", async () => {
  await kernelPlugins.setEnabled({ pluginId: ID, enabled: false });
  expect(contributedSettingsSections("workspace", "citations").map((s) => s.id)).toEqual(["workspace.citations.style", "workspace.citations.keys"]);
  expect(seam("org.key.citations.keys")).toBeDefined();
  expect(seam("org.key.citations.export")).toBeDefined();
  await kernelPlugins.setEnabled({ pluginId: ID, enabled: true });
  expect(contributedSettingsSections("workspace", "citations").map((s) => s.id)).toEqual(["workspace.citations.style", "workspace.citations.keys", "workspace.citations.autoexport"]);
});

it("offers the export sheet's \"Keep exported…\" only while it is on", async () => {
  const React = await import("react");
  const { act } = React;
  const { createRoot } = await import("react-dom/client");
  const { BiblioSheets, openBibExport } = await import("../../org.key.citations/ui/BiblioSheets");
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const invoke = (async () => []) as never;
  // The sheet lists the workspace's collections; this window has none.
  const key = globalThis as { key?: Record<string, unknown> };
  key.key = { ...key.key, action: async () => [] };
  // The sheet is drawn over the window (a portal on the body).
  const keep = () => [...document.body.querySelectorAll("button")].some((b) => b.textContent?.includes("Keep exported"));
  await act(async () => root.render(React.createElement(BiblioSheets, { invoke, workspaceId: "w1" })));
  await act(async () => openBibExport({}));
  expect(document.body.textContent).toContain("Export references");
  expect(keep()).toBe(true);
  await act(async () => void (await kernelPlugins.setEnabled({ pluginId: ID, enabled: false })));
  expect(keep()).toBe(false);
  expect(document.body.textContent).toContain("Export references");
  await act(async () => void (await kernelPlugins.setEnabled({ pluginId: ID, enabled: true })));
  expect(keep()).toBe(true);
  await act(async () => root.unmount());
  container.remove();
});
