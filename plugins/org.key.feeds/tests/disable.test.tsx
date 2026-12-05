// @vitest-environment jsdom
// Turning org.key.feeds off and on (docs/architecture/plugin-packages.md, "Disabling"), in the
// renderer and main: every feeds surface goes at once (the new-items status item, the workspace
// settings page, the follow buttons and the Inbox's feed filters, "Check now" and "Feeds &
// alerts…"), what is left keeps working (the Inbox is the library's: its sidebar row and count
// stay, and it lists and triages saved works without asking feeds anything), main's half stops
// and its host prelude goes, and turning it on brings all of it back without a reload. The kernel's and the host's halves are tested in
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
// The preload bridge, as far as the Inbox uses it: library changes, and typed actions (each
// recorded; the kernel's half of refusing feeds' is tested in crates/key-feeds/tests/lifecycle.rs).
const asked: string[] = [];
const saved = { id: "i1", work: { title: "Napping and learning", authors: ["Priya Shah"], year: 2026 }, foundAt: 0, read: false, saved: false, dismissed: false, added: false, subscriptions: [], subscriptionIds: [], origin: { kind: "web-search", label: "napping" } };
const answers: Record<string, unknown> = {
  "library.inbox.items": { items: [saved], total: 1, nextOffset: null, unread: 1, saved: 0 },
  "library.inbox.counts": { unread: 1, fresh: 0, subscriptions: 0 },
  "library.inbox.set": 1,
  "feeds.subscription.list": [],
};
(globalThis as { key?: object }).key = {
  on: () => () => {},
  action: async (name: string) => {
    asked.push(name);
    if (name.startsWith("feeds.") && !isPluginEnabled(FEEDS)) throw Error("Feeds is turned off in Settings › Plugins");
    return answers[name] ?? null;
  },
  invoke: async (command: string) => {
    asked.push(command);
    return command === "store_match_identifiers" ? [] : null;
  },
};
beforeAll(async () => {
  // As the shell does: every plugin's renderer half, the packages' with them.
  await import("../../../apps/key-office/apps/key/src/renderer/plugin-index");
});
afterEach(resetPluginsForTest);

const FEEDS = "org.key.feeds";
const owned = (point: { all(): readonly { owner: string; data: { id: string } }[] }) => point.all().filter((c) => c.owner === FEEDS).map((c) => c.data.id);
const libraryInboxRow = () => sidebar.all().find((c) => c.owner === "org.key.library" && c.data.id === "inbox");
const surfaces = () => ({
  sidebar: owned(sidebar),
  inboxRow: !!libraryInboxRow(),
  status: owned(statusItems),
  settings: settingsSections("workspace").some((s) => s.id === "feeds"),
  follow: !!seam<FeedsFollow>("org.key.feeds.follow"),
  inbox: !!seam<FeedsInbox>("org.key.feeds.inbox"),
});

it("loads from the package through the shell's plugin index", async () => {
  const { pluginModules } = await import("../../../apps/key-office/apps/key/src/renderer/plugin-index");
  expect(Object.keys(pluginModules).some((file) => file.endsWith("plugins/org.key.feeds/ui/index.tsx"))).toBe(true);
  expect(surfaces()).toEqual({ sidebar: [], inboxRow: true, status: ["inbox"], settings: true, follow: true, inbox: true });
});

it("hides every feeds surface while it is off and brings them back", async () => {
  await kernelPlugins.setEnabled({ pluginId: FEEDS, enabled: false });
  expect(isPluginEnabled(FEEDS)).toBe(false);
  expect(surfaces()).toEqual({ sidebar: [], inboxRow: true, status: [], settings: false, follow: false, inbox: false });
  // The library's own seam is untouched.
  expect(seam("org.key.library.inbox")).toBeDefined();
  await kernelPlugins.setEnabled({ pluginId: FEEDS, enabled: true });
  expect(surfaces()).toEqual({ sidebar: [], inboxRow: true, status: ["inbox"], settings: true, follow: true, inbox: true });
});

it("leaves the Inbox working without feeds: its row and count, saved works and triage, no feeds calls", async () => {
  const { default: InboxPage } = await import("../../org.key.library/ui/InboxPage");
  const invoke = (globalThis as unknown as { key: { invoke: never } }).key.invoke;
  const draw = async (then?: (host: HTMLElement) => Promise<void>) => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => root.render(<InboxPage invoke={invoke} workspaceId="w1" />));
    await then?.(host);
    const text = host.textContent ?? "";
    await act(async () => root.unmount());
    host.remove();
    return text;
  };
  await kernelPlugins.setEnabled({ pluginId: FEEDS, enabled: false });
  asked.length = 0;
  const off = await draw(async (host) => {
    // Triage works: s saves the item the keyboard is on.
    const list = host.querySelector<HTMLElement>(".kx-inbox-list")!;
    await act(async () => list.dispatchEvent(new KeyboardEvent("keydown", { key: "s", bubbles: true })));
  });
  expect(off).toContain("Napping and learning");
  expect(off).toContain("Mark all read");
  expect(off).not.toContain("Check now");
  expect(off).not.toContain("Feeds & alerts");
  expect(asked).toContain("library.inbox.items");
  expect(asked).toContain("library.inbox.set");
  expect(asked.filter((name) => name.startsWith("feeds"))).toEqual([]);

  // The sidebar row and its unread count, from the library.
  const row = libraryInboxRow()!;
  const section = (row.native as unknown as { section: { render(cx: object): React.ReactNode } }).section;
  const host = document.createElement("div");
  const root = createRoot(host);
  const Row = () => <>{section.render({ workspaceId: "w1", content: {}, openContent() {}, fail() {}, refreshKey: 0, height: 0 })}</>;
  await act(async () => root.render(<Row />));
  await act(async () => {});
  expect(host.querySelector(".kx-tree-label small")?.textContent).toBe("1");
  // Without feeds, nothing is nested under it and there is no +.
  expect(host.querySelector("[aria-label='Follow something']")).toBeNull();
  expect(asked).toContain("library.inbox.counts");
  await act(async () => root.unmount());

  await kernelPlugins.setEnabled({ pluginId: FEEDS, enabled: true });
  asked.length = 0;
  const on = await draw();
  expect(on).toContain("Check now");
  expect(on).toContain("Feeds & alerts");
  expect(asked).toContain("feeds.subscription.list");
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
