// @vitest-environment jsdom
// Switching plugins off and on (Settings › Plugins, through the kernel's lifecycle actions):
// a switched-off app plugin's contributions leave every point at once and come back without a
// reload; what needs it goes with it; core plugins cannot be switched off.
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, expect, it } from "vitest";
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
  expect(ids(sidebar, "org.key.review")).toEqual(["reviews"]);
  expect(ids(statusItems, "org.key.feeds")).toEqual(["inbox"]);
  expect(ids(views, "org.key.review")).toEqual(["review"]);
  const before = { views: views.snapshot(), sidebar: sidebar.snapshot() };

  await kernelPlugins.setEnabled({ pluginId: "org.key.feeds", enabled: false });
  await kernelPlugins.setEnabled({ pluginId: "org.key.review", enabled: false });
  expect(isPluginEnabled("org.key.feeds")).toBe(false);
  expect(ids(sidebar, "org.key.review")).toEqual([]);
  expect(ids(statusItems, "org.key.feeds")).toEqual([]);
  // The Inbox's row is the library's: it stays without feeds.
  expect(ids(sidebar, "org.key.library")).toContain("inbox");
  expect(ids(views, "org.key.review")).toEqual([]);
  expect(sidebar.all().map((c) => c.data.id)).not.toContain("reviews");
  // Subscribers (React's useSyncExternalStore) see a new snapshot, so the shell draws again.
  expect(views.snapshot()).not.toBe(before.views);
  expect(sidebar.snapshot()).not.toBe(before.sidebar);
  // Still registered: Settings › Plugins lists what it would add.
  expect(sidebar.registered().some((c) => c.owner === "org.key.review")).toBe(true);

  await kernelPlugins.setEnabled({ pluginId: "org.key.feeds", enabled: true });
  await kernelPlugins.setEnabled({ pluginId: "org.key.review", enabled: true });
  expect(ids(sidebar, "org.key.review")).toEqual(["reviews"]);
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

it("refuses to switch off core plugins, the kernel and the shell", async () => {
  await expect(kernelPlugins.setEnabled({ pluginId: "org.key.notes", enabled: false })).rejects.toThrow("cannot be switched off");
  await expect(kernelPlugins.setEnabled({ pluginId: "org.key.shell", enabled: false })).rejects.toThrow("cannot be switched off");
  await expect(kernelPlugins.setEnabled({ pluginId: "org.example.missing", enabled: false })).rejects.toThrow("No plugin");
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
  // Core plugins have no switch.
  expect(host.querySelector('input[aria-label="Notes on"]')).toBeNull();
  await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Feeds: details"]')!.click());
  expect(host.textContent).toContain("Adds to Key");
  expect(host.textContent).toContain("Feeds & alerts");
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
