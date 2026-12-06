// @vitest-environment jsdom
// Switching plugins off and on (Settings › Plugins, through the kernel's lifecycle actions):
// a switched-off app plugin's contributions leave every point at once and come back without a
// reload; what needs it goes with it; the kernel and the shell cannot be switched off.
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { kernelPlugins, isPluginEnabled, resetPluginsForTest } from "./lifecycle";
import { views } from "./views";
import { sidebar } from "./sidebar";
import { statusItems } from "./status";
import { settingsPages } from "../settings-catalog";
import { pluginManifests } from "./plugin-manifests";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
beforeAll(async () => {
  await import("../plugin-index");
});
afterEach(resetPluginsForTest);

const ids = (point: { all(): readonly { owner: string; data: { id: string } }[] }, owner: string) => point.all().filter((c) => c.owner === owner).map((c) => c.data.id);

it("reads every first-party manifest, kernel and shell first", () => {
  expect(pluginManifests.length).toBeGreaterThan(20);
  expect(pluginManifests.slice(0, 2).map((m) => m.id)).toEqual(["org.key.kernel", "org.key.shell"]);
});

it("hides a switched-off app plugin's tabs, sidebar rows and status items, and brings them back", async () => {
  // Review v2 registers no sidebar row or tab until its UI pass (tracker.md, "Review v2"); the
  // canvas's tab and feeds' status item stand for app plugins' surfaces here.
  expect(ids(statusItems, "org.key.feeds")).toEqual(["inbox"]);
  expect(ids(views, "org.key.canvas")).toEqual(["canvas"]);
  const before = { views: views.snapshot(), sidebar: sidebar.snapshot() };

  await kernelPlugins.setEnabled({ pluginId: "org.key.feeds", enabled: false });
  await kernelPlugins.setEnabled({ pluginId: "org.key.canvas", enabled: false });
  expect(isPluginEnabled("org.key.feeds")).toBe(false);
  expect(ids(statusItems, "org.key.feeds")).toEqual([]);
  // The Inbox's row is the library's: it stays without feeds.
  expect(ids(sidebar, "org.key.library")).toContain("inbox");
  expect(ids(views, "org.key.canvas")).toEqual([]);
  // Subscribers (React's useSyncExternalStore) see a new snapshot, so the shell draws again.
  expect(views.snapshot()).not.toBe(before.views);
  // Still registered: Settings › Plugins lists what it would add.
  expect(views.registered().some((c) => c.owner === "org.key.canvas")).toBe(true);

  await kernelPlugins.setEnabled({ pluginId: "org.key.feeds", enabled: true });
  await kernelPlugins.setEnabled({ pluginId: "org.key.canvas", enabled: true });
  expect(ids(views, "org.key.canvas")).toEqual(["canvas"]);
  expect(ids(statusItems, "org.key.feeds")).toEqual(["inbox"]);
});

it("turns off what needs a plugin with it, and on what it needs", async () => {
  expect(await kernelPlugins.setEnabled({ pluginId: "org.key.api", enabled: false })).toEqual({ pluginId: "org.key.api", enabled: false, alsoChanged: ["org.key.cli"] });
  expect(isPluginEnabled("org.key.cli")).toBe(false);
  expect(settingsPages.all().some((c) => c.native.section === "command-line")).toBe(false);
  const listed = await kernelPlugins.list();
  expect(listed.find((p) => p.id === "org.key.cli")).toMatchObject({ enabled: false, canDisable: true, blocked: "Needs Local API, which is off." });
  expect(await kernelPlugins.setEnabled({ pluginId: "org.key.cli", enabled: true })).toEqual({ pluginId: "org.key.cli", enabled: true, alsoChanged: ["org.key.api"] });
  expect(isPluginEnabled("org.key.api")).toBe(true);
});

it("refuses to switch off the kernel and the shell", async () => {
  await expect(kernelPlugins.setEnabled({ pluginId: "org.key.kernel", enabled: false })).rejects.toThrow("cannot be switched off");
  await expect(kernelPlugins.setEnabled({ pluginId: "org.key.shell", enabled: false })).rejects.toThrow("cannot be switched off");
  await expect(kernelPlugins.setEnabled({ pluginId: "org.example.missing", enabled: false })).rejects.toThrow("No plugin");
});

it("gives every core plugin a switch: each is a package now", async () => {
  // A core plugin is switchable once it is a package (plugins/<id>/); a core manifest without one
  // would have no switch in Settings › Plugins.
  const core = pluginManifests.filter((m) => m.layer === "core").map((m) => m.id);
  expect(core).toEqual(expect.arrayContaining(["org.key.databases", "org.key.notes", "org.key.office", "org.key.pdf"]));
  const listed = await kernelPlugins.list();
  expect(core.filter((id) => !listed.find((p) => p.id === id)?.canDisable)).toEqual([]);
});

it("switches a plugin from Settings › Plugins, and its page says what it adds", async () => {
  const { default: PluginsSettings } = await import("../PluginsSettings");
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<PluginsSettings />));
  const feeds = host.querySelector<HTMLInputElement>('input[aria-label="Feeds on"]')!;
  expect(feeds.checked).toBe(true);
  await act(async () => feeds.click());
  expect(isPluginEnabled("org.key.feeds")).toBe(false);
  expect(host.querySelector<HTMLInputElement>('input[aria-label="Feeds on"]')!.checked).toBe(false);
  // Core plugins have switches as packages; the kernel and the shell have none.
  expect(host.querySelector('input[aria-label="Office on"]')).not.toBeNull();
  expect(host.querySelector('input[aria-label="Shell on"]')).toBeNull();
  expect(host.querySelector('input[aria-label="Databases on"]')).not.toBeNull();
  expect(host.querySelector('input[aria-label="PDF on"]')).not.toBeNull();
  expect(host.querySelector('input[aria-label="Notes on"]')).not.toBeNull();
  await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Feeds: details"]')!.click());
  expect(host.textContent).toContain("Adds to Key");
  expect(host.textContent).toContain("Feeds & alerts");
  await act(async () => root.unmount());
  host.remove();
});

it("lists what a plugin shares on its page, through the shell's share-targets seam", async () => {
  // As the shell does at start: its share providers, which provide `org.key.shell.share-targets`.
  (await import("../share/providers")).installShareProviders();
  const { default: PluginsSettings } = await import("../PluginsSettings");
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<PluginsSettings />));
  // The page comes back on the plugin last opened (Feeds, above): back to the list first.
  const back = host.querySelector<HTMLButtonElement>(".kx-plugins-back");
  if (back) await act(async () => back.click());
  await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Library: details"]')!.click());
  const share = [...host.querySelectorAll(".kx-settings-row, [class*='row']")].find((row) => row.textContent?.startsWith("Share"));
  expect(share?.textContent).toContain("source");
  await act(async () => root.unmount());
  host.remove();
});

it("asks the kernel through main when the window has it, and takes its word for what is off", async () => {
  const calls: unknown[][] = [];
  let off = new Set<string>();
  (window as unknown as { key: unknown }).key = {
    kernelPlugins: async () => ({ plugins: pluginManifests.map((m) => ({ id: m.id, name: m.name, version: m.version, layer: m.layer, state: off.has(m.id) ? "disabled" : "enabled", alwaysOn: false, requires: [], requiredBy: [], effects: 0 })) }),
    setKernelPlugin: async (id: string, on: boolean) => {
      calls.push([id, on]);
      const ids = id === "org.key.api" ? ["org.key.api", "org.key.cli"] : [id];
      ids.forEach((x) => (on ? off.delete(x) : off.add(x)));
      return on ? { enabled: ids } : { disabled: ids };
    },
  };
  try {
    expect(await kernelPlugins.setEnabled({ pluginId: "org.key.api", enabled: false })).toEqual({ pluginId: "org.key.api", enabled: false, alsoChanged: ["org.key.cli"] });
    expect(calls).toEqual([["org.key.api", false]]);
    expect(isPluginEnabled("org.key.cli")).toBe(false);
    // Another window turned it back on: listing takes the kernel's state.
    off = new Set();
    await kernelPlugins.list();
    expect(isPluginEnabled("org.key.cli")).toBe(true);
  } finally {
    delete (window as unknown as { key?: unknown }).key;
  }
});

it("lists an installed plugin the kernel knows, switches it, and uninstalls it from its page (K4)", async () => {
  let installed = true, on = false;
  const uninstall = vi.fn(async (plugin: string, data: string) => { installed = false; return { plugin, name: "Reading Log", turnedOff: [], workspaces: [{ workspaceId: "w1", ok: true }], data }; });
  (window as unknown as { key: unknown }).key = {
    kernelPlugins: async () => ({ plugins: [
      ...pluginManifests.map((m) => ({ id: m.id, name: m.name, version: m.version, layer: m.layer, state: "enabled", alwaysOn: false, requires: [], requiredBy: [], effects: 0 })),
      ...(installed ? [{ id: "org.example.log", name: "Reading Log", version: "0.1.0", description: "Logs reading time.", publisher: "Example", layer: "user", state: on ? "enabled" : "disabled", alwaysOn: false, requires: [], requiredBy: [], effects: 0 }] : []),
    ] }),
    setKernelPlugin: async (id: string, value: boolean) => { if (id === "org.example.log") on = value; return value ? { enabled: [id] } : { disabled: [id] }; },
    scheduler: { activity: vi.fn(), control: vi.fn(), uninstall },
  };
  const { default: PluginsSettings } = await import("../PluginsSettings");
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await kernelPlugins.list();
    await act(async () => root.render(<PluginsSettings />));
    const back = host.querySelector<HTMLButtonElement>(".kx-plugins-back");
    if (back) await act(async () => back.click());
    // Installed plugins start off; the person switches them on through the kernel.
    const toggle = host.querySelector<HTMLInputElement>('input[aria-label="Reading Log on"]')!;
    expect(toggle.checked).toBe(false);
    await act(async () => toggle.click());
    expect(on).toBe(true);
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Reading Log: details"]')!.click());
    expect(host.textContent).toContain("Logs reading time.");
    expect(host.textContent).not.toContain("no switch yet");
    const open = [...host.querySelectorAll("button")].find((b) => b.textContent === "Uninstall…")!;
    await act(async () => open.click());
    const sheet = document.querySelector<HTMLFormElement>(".kx-uninstall-sheet")!;
    expect([...sheet.querySelectorAll("strong")].map((s) => s.textContent)).toEqual(["Keep its data", "Export, then delete", "Delete its data"]);
    await act(async () => sheet.querySelector<HTMLInputElement>('input[value="delete"]')!.click());
    await act(async () => sheet.requestSubmit());
    expect(uninstall).toHaveBeenCalledWith("org.example.log", "delete");
    await act(async () => { await kernelPlugins.list(); });
    // Back on the list, which says so; the plugin is gone.
    expect(host.textContent).toContain("Reading Log was uninstalled.");
    expect(host.querySelector('button[aria-label="Reading Log: details"]')).toBeNull();
    // Key's own plugins have no Uninstall section.
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Feeds: details"]')!.click());
    expect([...host.querySelectorAll("button")].some((b) => b.textContent === "Uninstall…")).toBe(false);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    delete (window as unknown as { key?: unknown }).key;
  }
});

it("lists an installed plugin that changed on disk as off, with the kernel's reason, and no switch to turn it on (M2)", async () => {
  const reason = "Reading Log changed on disk since it was installed, so Key did not load it. Install it again to use it.";
  const setKernelPlugin = vi.fn();
  (window as unknown as { key: unknown }).key = {
    kernelPlugins: async () => ({ plugins: [
      ...pluginManifests.map((m) => ({ id: m.id, name: m.name, version: m.version, layer: m.layer, state: "enabled", alwaysOn: false, requires: [], requiredBy: [], effects: 0 })),
      { id: "org.example.log", name: "Reading Log", version: "0.1.0", description: "Logs reading time.", publisher: "Example", layer: "user", state: "disabled", alwaysOn: false, requires: [], requiredBy: [], effects: 0, blocked: reason },
    ] }),
    setKernelPlugin,
    scheduler: { activity: vi.fn(), control: vi.fn() },
  };
  const { default: PluginsSettings } = await import("../PluginsSettings");
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await kernelPlugins.list();
    await act(async () => root.render(<PluginsSettings />));
    const back = host.querySelector<HTMLButtonElement>(".kx-plugins-back");
    if (back) await act(async () => back.click());
    const toggle = host.querySelector<HTMLInputElement>('input[aria-label="Reading Log on"]')!;
    expect(toggle.checked).toBe(false);
    expect(toggle.disabled).toBe(true);
    expect(host.querySelector(".kx-plugins-refused")?.textContent).toBe(reason);
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Reading Log: details"]')!.click());
    expect(host.textContent).toContain(reason);
    expect(setKernelPlugin).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    host.remove();
    delete (window as unknown as { key?: unknown }).key;
  }
});
