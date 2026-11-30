// @vitest-environment jsdom
// Turning org.key.zotero off and on (docs/architecture/plugin-packages.md, "Disabling"), in the
// renderer and main: every Zotero surface goes at once (the status item, the Zotero sheet's host,
// the Add sheet's Zotero tile, its section of Workspace Settings › Zotero and the marks the library
// draws), what is left keeps working (the Add sheet's other managers, EndNote's and .bib's
// sections), main's half stops (the Key Sync timer, its window-focus listener, the installer's IPC
// and seam), and turning it on brings all of it back without a reload. The kernel's and the
// host's halves are tested in crates/key-zotero/tests/lifecycle.rs.
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { isPluginEnabled, kernelPlugins, resetPluginsForTest } from "../../../apps/key-office/apps/key/src/renderer/contributions/lifecycle";
import { statusItems } from "../../../apps/key-office/apps/key/src/renderer/contributions/status";
import { hosts } from "../../../apps/key-office/apps/key/src/renderer/contributions/hosts";
import { seam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import { addManagers } from "../../../apps/key-office/apps/key/src/renderer/contributions/add-managers";
import { contributedSettingsSections, settingsSections } from "../../../apps/key-office/apps/key/src/renderer/settings-catalog";
import type { ZoteroMarks } from "../ui/api";

const electron = vi.hoisted(() => ({ app: { on: vi.fn(), off: vi.fn(), isPackaged: false, getAppPath: () => "/nowhere" } }));
vi.mock("electron", () => electron);

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// The design system is compiled with the classic JSX runtime under vitest.
(globalThis as { React?: typeof React }).React = React;
(globalThis as { key?: object }).key = { on: () => () => {} };
beforeAll(async () => {
  // As the shell does: every plugin's renderer half, the packages' with them.
  await import("../../../apps/key-office/apps/key/src/renderer/plugin-index");
});
afterEach(resetPluginsForTest);

const ZOTERO = "org.key.zotero";
const owned = (point: { all(): readonly { owner: string; data: { id: string } }[] }) => point.all().filter((c) => c.owner === ZOTERO).map((c) => c.data.id);
const surfaces = () => ({
  status: owned(statusItems),
  hosts: owned(hosts),
  add: owned(addManagers),
  settings: contributedSettingsSections("workspace", "zotero").map((s) => s.id),
  marks: !!seam<ZoteroMarks>("org.key.zotero.marks"),
});
const ON = { status: ["zotero"], hosts: ["zotero-sheet"], add: ["zotero"], settings: ["workspace.zotero.zotero", "workspace.zotero.endnote", "workspace.zotero.bib"], marks: true };

it("loads from the package through the shell's plugin index", async () => {
  const { pluginModules } = await import("../../../apps/key-office/apps/key/src/renderer/plugin-index");
  expect(Object.keys(pluginModules).some((file) => file.endsWith("plugins/org.key.zotero/ui/index.tsx"))).toBe(true);
  expect(surfaces()).toEqual(ON);
});

it("hides every Zotero surface while it is off and brings them back", async () => {
  await kernelPlugins.setEnabled({ pluginId: ZOTERO, enabled: false });
  expect(isPluginEnabled(ZOTERO)).toBe(false);
  expect(surfaces()).toEqual({ status: [], hosts: [], add: [], settings: ["workspace.zotero.endnote", "workspace.zotero.bib"], marks: false });
  // The rest of the Add sheet and of Workspace Settings › Zotero stays.
  expect(addManagers.all().map((m) => m.data.id)).toEqual(["endnote", "bib", "mendeley", "other"]);
  expect(settingsSections("workspace").some((s) => s.id === "zotero")).toBe(true);
  await kernelPlugins.setEnabled({ pluginId: ZOTERO, enabled: true });
  expect(surfaces()).toEqual(ON);
});

it("hides Workspace Settings › Zotero only when no reference manager is on", async () => {
  const managers = [ZOTERO, "org.key.endnote", "org.key.bibtex"];
  for (const pluginId of managers) await kernelPlugins.setEnabled({ pluginId, enabled: false });
  expect(settingsSections("workspace").some((s) => s.id === "zotero")).toBe(false);
  await kernelPlugins.setEnabled({ pluginId: "org.key.bibtex", enabled: true });
  expect(settingsSections("workspace").some((s) => s.id === "zotero")).toBe(true);
  for (const pluginId of managers) await kernelPlugins.setEnabled({ pluginId, enabled: true });
});

it("draws no Zotero mark in the library while it is off", async () => {
  const { ZoteroMark } = await import("../../../apps/key-office/apps/key/src/renderer/zotero-marks");
  const draw = async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => root.render(<ZoteroMark status={{ configured: true, paused: false, libraryName: "My Library" } as never} what="Item" />));
    const label = host.querySelector(".kx-zotero-mark")?.getAttribute("aria-label") ?? null;
    await act(async () => root.unmount());
    host.remove();
    return label;
  };
  expect(await draw()).toMatch(/^Item synced with Zotero · My Library/);
  await kernelPlugins.setEnabled({ pluginId: ZOTERO, enabled: false });
  expect(await draw()).toBeNull();
  await kernelPlugins.setEnabled({ pluginId: ZOTERO, enabled: true });
  expect(await draw()).not.toBeNull();
});

it("stops main's half with the plugin: the sync timer, its focus listener, the installer's IPC and seam", async () => {
  vi.useFakeTimers();
  const { MainPlugins } = await import("../../../apps/key-office/apps/key/src/main/app-plugins");
  const { default: zotero } = await import("../main/plugin");
  const handlers = new Map<string, unknown>();
  const ipc = { handle: vi.fn((name: string, fn: unknown) => void handlers.set(name, fn)), removeHandler: vi.fn((name: string) => void handlers.delete(name)) };
  const replyAs = vi.fn(async () => ({ ok: true, result: { ran: false, nextMs: 15_000 } }));
  const plugins = new MainPlugins([zotero]);
  await plugins.activate(() => ({ ipc, catalogue: { replyAs }, workspaceFolders: async () => [], workspaceParent: () => "/nowhere", requireShell: () => {} }) as never);
  expect(handlers.has("key:zotero-plugin")).toBe(true);
  expect(plugins.service("org.key.zotero.plugin")).toBeDefined();
  expect(electron.app.on).toHaveBeenCalledWith("browser-window-focus", expect.any(Function));
  await plugins.stateChanged({ id: ZOTERO, state: "disabled" });
  expect(handlers.has("key:zotero-plugin")).toBe(false);
  expect(plugins.service("org.key.zotero.plugin")).toBeUndefined();
  expect(electron.app.off).toHaveBeenCalledWith("browser-window-focus", expect.any(Function));
  expect(plugins.running).toBe(false);
  // No timer is left to wake: nothing is asked of the hosts while it is off.
  await vi.advanceTimersByTimeAsync(60_000);
  expect(replyAs).not.toHaveBeenCalled();
  await plugins.stateChanged({ id: ZOTERO, state: "enabled" });
  expect(handlers.has("key:zotero-plugin")).toBe(true);
  await plugins.stop();
  vi.useRealTimers();
});
