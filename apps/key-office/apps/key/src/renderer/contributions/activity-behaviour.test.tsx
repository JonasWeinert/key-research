// @vitest-environment jsdom
// The activity bar's contribution point: first-party items in order, the person's order and
// hidden items, keyboard order changes, and a switched-off plugin's items gone at once.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { activityItems, arrangeActivity, moveActivity, type ActivityContext } from "./activity";
import { kernelPlugins, resetPluginsForTest } from "./lifecycle";
import { ActivityBar } from "../shell/ActivityBar";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
beforeAll(async () => {
  await import("../plugin-index");
});
afterEach(() => {
  resetPluginsForTest();
  document.body.innerHTML = "";
});

const cx = (over: Partial<ActivityContext> = {}): ActivityContext => ({
  invoke: (async () => undefined) as never,
  workspaceId: "w",
  section: "sources",
  openContent: vi.fn(),
  revealSidebar: vi.fn(),
  panelOpen: () => false,
  togglePanel: vi.fn(),
  openSettings: vi.fn(),
  ...over,
});
const ids = () => arrangeActivity(activityItems.all()).map((a) => a.id);

it("offers Library, Search, Inbox, Databases, Notes, Reviews, Agent and Settings", () => {
  expect(ids()).toEqual([
    "org.key.library/library", "org.key.search/search", "org.key.library/inbox", "org.key.databases/databases",
    "org.key.notes/notes", "org.key.review/reviews", "org.key.agent/agent", "org.key.shell/settings",
  ]);
});

it("follows the person's order and hides what they hid", () => {
  const arranged = arrangeActivity(activityItems.all(), { order: ["org.key.agent/agent", "org.key.library/library"], hidden: ["org.key.search/search"] });
  expect(arranged.slice(0, 3).map((a) => a.id)).toEqual(["org.key.agent/agent", "org.key.library/library", "org.key.search/search"]);
  expect(arranged.find((a) => a.id === "org.key.search/search")?.hidden).toBe(true);
  expect(moveActivity(["a/x", "b/y", "c/z"], "c/z", -1)).toEqual(["a/x", "c/z", "b/y"]);
  expect(moveActivity(["a/x", "b/y"], "a/x", -1)).toEqual(["a/x", "b/y"]);
});

it("draws the bar, runs items, moves them by keyboard, and drops a switched-off plugin's items", async () => {
  // The Inbox's count comes from the library (`library.inbox.counts`).
  (window as unknown as { key: unknown }).key = { action: async (name: string) => (name === "library.inbox.counts" ? { unread: 3, total: 5 } : undefined) };
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const context = cx();
  const orders: string[][] = [];
  const draw = () => root.render(<ActivityBar cx={context} choice={{ hidden: ["org.key.databases/databases"] }} side="left" onOrder={(o) => orders.push(o)} />);
  await act(async () => draw());
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  const inbox = host.querySelector<HTMLButtonElement>('[data-activity-id="org.key.library/inbox"]')!;
  expect(inbox.querySelector(".kx-activity-badge")?.textContent).toBe("3");
  expect(inbox.getAttribute("aria-label")).toBe("Inbox, 3 unread");
  const labels = () => [...host.querySelectorAll<HTMLButtonElement>(".kx-activity-button")].map((b) => b.title);
  expect(labels()).toEqual(["Library", "Search", "Inbox", "Notes", "Reviews", "Agent", "Settings"]);
  // The open view is marked, and is where the bar's tab stop is.
  const library = host.querySelector<HTMLButtonElement>('[data-activity-id="org.key.library/library"]')!;
  expect(library.getAttribute("aria-current")).toBe("page");
  expect(library.tabIndex).toBe(0);
  await act(async () => host.querySelector<HTMLButtonElement>('[data-activity-id="org.key.library/inbox"]')!.click());
  expect(context.openContent).toHaveBeenCalledWith({ section: "inbox", workspaceId: "w" });
  await act(async () => host.querySelector<HTMLButtonElement>('[data-activity-id="org.key.agent/agent"]')!.click());
  expect(context.togglePanel).toHaveBeenCalledWith("agent");
  await act(async () => { library.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", altKey: true, bubbles: true })); });
  expect(orders.at(-1)?.slice(0, 2)).toEqual(["org.key.search/search", "org.key.library/library"]);

  await kernelPlugins.setEnabled({ pluginId: "org.key.review", enabled: false });
  await act(async () => draw());
  expect(labels()).not.toContain("Reviews");
  await kernelPlugins.setEnabled({ pluginId: "org.key.review", enabled: true });
  await act(async () => draw());
  expect(labels()).toContain("Reviews");
  act(() => root.unmount());
  delete (window as unknown as { key?: unknown }).key;
});
