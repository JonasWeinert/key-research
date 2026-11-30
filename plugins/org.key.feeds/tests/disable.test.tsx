// @vitest-environment jsdom
// Turning org.key.feeds off and on (docs/architecture/plugin-packages.md, "Disabling"), in the
// renderer and main: every feeds surface goes at once (the Inbox row and count, the new-items
// status item, the workspace settings page, the follow buttons and the Inbox's feed filters,
// "Check now" and "Feeds & alerts…"), what is left keeps working (the Inbox lists saved works
// without asking feeds anything), main's half stops and its host prelude goes, and turning it
// on brings all of it back without a reload. The kernel's and the host's halves are tested in
// crates/key-feeds/tests/lifecycle.rs.
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { isPluginEnabled, kernelPlugins, resetPluginsForTest } from "../../../apps/key-office/apps/key/src/renderer/contributions/lifecycle";
import { sidebar } from "../../../apps/key-office/apps/key/src/renderer/contributions/sidebar";
import { statusItems } from "../../../apps/key-office/apps/key/src/renderer/contributions/status";
import { seam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import { settingsSections } from "../../../apps/key-office/apps/key/src/renderer/settings-catalog";
import type { FeedsFollow, FeedsInbox } from "../ui/api";

vi.mock("electron", () => ({ net: { isOnline: () => true }, powerMonitor: { isOnBatteryPower: () => false, on: vi.fn(), off: vi.fn() } }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// jsdom has no layout; the Inbox measures its width.
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
Element.prototype.scrollIntoView ??= function () {};
// The preload bridge, as far as the Inbox listens to it (library changes).
(globalThis as { key?: object }).key = { on: () => () => {} };
beforeAll(async () => {
  // As the shell does: every plugin's renderer half, the packages' with them.
  await import("../../../apps/key-office/apps/key/src/renderer/plugin-index");
});
afterEach(resetPluginsForTest);

const FEEDS = "org.key.feeds";
const owned = (point: { all(): readonly { owner: string; data: { id: string } }[] }) => point.all().filter((c) => c.owner === FEEDS).map((c) => c.data.id);
const surfaces = () => ({
  sidebar: owned(sidebar),
  status: owned(statusItems),
  settings: settingsSections("workspace").some((s) => s.id === "feeds"),
  follow: !!seam<FeedsFollow>("org.key.feeds.follow"),
  inbox: !!seam<FeedsInbox>("org.key.feeds.inbox"),
});

it("loads from the package through the shell's plugin index", async () => {
  const { pluginModules } = await import("../../../apps/key-office/apps/key/src/renderer/plugin-index");
  expect(Object.keys(pluginModules).some((file) => file.endsWith("plugins/org.key.feeds/ui/index.tsx"))).toBe(true);
  expect(surfaces()).toEqual({ sidebar: ["inbox"], status: ["inbox"], settings: true, follow: true, inbox: true });
});

it("hides every feeds surface while it is off and brings them back", async () => {
  await kernelPlugins.setEnabled({ pluginId: FEEDS, enabled: false });
  expect(isPluginEnabled(FEEDS)).toBe(false);
  expect(surfaces()).toEqual({ sidebar: [], status: [], settings: false, follow: false, inbox: false });
  // The library's own seam is untouched.
  expect(seam("org.key.library.inbox")).toBeDefined();
  await kernelPlugins.setEnabled({ pluginId: FEEDS, enabled: true });
  expect(surfaces()).toEqual({ sidebar: ["inbox"], status: ["inbox"], settings: true, follow: true, inbox: true });
});

it("leaves the Inbox working without feeds: saved works, no feed tools, no feeds calls", async () => {
  const { default: InboxPage } = await import("../../../apps/key-office/apps/key/src/renderer/InboxPage");
  const saved = { id: "i1", work: { title: "Napping and learning", authors: ["Priya Shah"], year: 2026 }, foundAt: 0, read: false, saved: false, dismissed: false, added: false, subscriptions: [], subscriptionIds: [], origin: { kind: "web-search", label: "napping" } };
  const asked: string[] = [];
  const invoke = (async (command: string) => {
    asked.push(command);
    if (command === "feeds_items") return { items: [saved], total: 1, nextOffset: null, unread: 1, saved: 0 };
    if (command === "feeds_subscriptions") return [];
    if (command === "store_match_identifiers") return [];
    return null;
  }) as never;
  const draw = async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => root.render(<InboxPage invoke={invoke} workspaceId="w1" />));
    const text = host.textContent ?? "";
    await act(async () => root.unmount());
    host.remove();
    return text;
  };
  await kernelPlugins.setEnabled({ pluginId: FEEDS, enabled: false });
  asked.length = 0;
  const off = await draw();
  expect(off).toContain("Napping and learning");
  expect(off).toContain("Mark all read");
  expect(off).not.toContain("Check now");
  expect(off).not.toContain("Feeds & alerts");
  expect(asked).not.toContain("feeds_subscriptions");

  await kernelPlugins.setEnabled({ pluginId: FEEDS, enabled: true });
  asked.length = 0;
  const on = await draw();
  expect(on).toContain("Check now");
  expect(on).toContain("Feeds & alerts");
  expect(asked).toContain("feeds_subscriptions");
});

it("stops main's half with the plugin and takes its host prelude away", async () => {
  const { MainPlugins } = await import("../../../apps/key-office/apps/key/src/main/app-plugins");
  const { default: feeds } = await import("../main/plugin");
  const broadcast = vi.fn(async () => undefined);
  const plugins = new MainPlugins([feeds]);
  await plugins.activate(() => ({ broadcast }) as never);
  expect(plugins.preludeRequests()).toEqual([{ command: "feeds_environment", args: { online: true, lowPower: false } }]);
  expect(broadcast).toHaveBeenCalledWith("feeds_environment", { online: true, lowPower: false });
  await plugins.stateChanged({ id: FEEDS, state: "disabled" });
  expect(plugins.preludeRequests()).toEqual([]);
  expect(plugins.running).toBe(false);
  await plugins.stateChanged({ id: FEEDS, state: "enabled" });
  expect(plugins.preludeRequests()).toHaveLength(1);
  await plugins.stop();
});
