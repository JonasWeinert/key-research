// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { groupTabsApi, shellLayoutApi, type ShellLayoutBridge } from "./actions-shell-layout";
import { GroupTabStrip } from "./tab-strip";
import { UiActions, type UiWindowHost } from "../main/actions-ui";
import type { UiWindow } from "../shared/actions-ui";
import { uiVerbStubs } from "../main/actions-ui-stubs";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let container: HTMLDivElement, root: Root;
beforeEach(() => {
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value() {} });
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => window.setTimeout(() => callback(0), 0));
  vi.stubGlobal("cancelAnimationFrame", (id: number) => clearTimeout(id));
  vi.stubGlobal("CSS", { escape: (text: string) => text });
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); });
function fixture() {
  const events: unknown[][] = [];
  const state: UiWindow = { windowId: 7, workspaceId: "w", focused: true, groups: [{ groupId: "g", tabIds: ["a", "b"], activeTabId: "a" }], tabs: ["a", "b"].map(id => ({ tabId: id, groupId: "g", title: id, views: [{ viewId: `v${id}`, kind: "note", title: id, workspaceId: "w" }] })), activeTabId: "a", activeViewId: "va" };
  const host: UiWindowHost = {
    ...uiVerbStubs(), snapshot: () => state, open: vi.fn(), activate: vi.fn(), close: vi.fn(), focus: vi.fn(), revealPdf: vi.fn(), openContent: vi.fn(), openSource: vi.fn(), setTitle: vi.fn(), sidebarWidth: vi.fn(), inspectorWidth: vi.fn(), overlay: vi.fn(), focusWindow: vi.fn(), pin: vi.fn(), groupFocus: group => { events.push(["focus", group]); }, groupResize: (sizes, done) => { events.push(["resize", sizes, done]); }, groupEqualize: () => { events.push(["equalize"]); },
    splitRight: tab => { events.push(["splitRight", tab]); }, reorder: (tab, index) => { events.push(["reorder", tab, index]); },
    move: (tab, group, index) => { events.push(["move", tab, group, index]); }, split: (tab, group, side) => { events.push(["split", tab, group, side]); }, history: (view, step) => { events.push(["history", view, step]); },
  };
  const actions = new UiActions({ windows: () => [host], renderer: vi.fn() });
  const bridge: ShellLayoutBridge = {
    action: vi.fn((name, params) => actions.run(name, params) as Promise<never>),
    tabAction: vi.fn(async (name, p = {}) => {
      if (["reorder", "drop-tab", "split-right", "focus-group", "resize-groups", "equalize-groups", "history"].includes(name)) throw Error(`Migrated legacy shell call: ${name}`);
      events.push([name, p]);
    }),
  };
  return { bridge, events, state, layout: shellLayoutApi(bridge, 7), tabs: groupTabsApi(bridge, 7, "g") };
}
const key = async (element: Element, value: string, extra: KeyboardEventInit = {}) => act(async () => { element.dispatchEvent(new KeyboardEvent("keydown", { key: value, bubbles: true, ...extra })); });
describe("actual shell layout control adapters", () => {
  it("keeps keyboard activation/close and signed reorder boundaries on the real tab strip", async () => {
    const { tabs, events } = fixture();
    await act(async () => root.render(<GroupTabStrip api={tabs} groupId="g" tabs={[{ id: "a", title: "Pinned", kind: "note", active: true, closable: false, pinned: true }, { id: "b", title: "Note", kind: "note", active: false, closable: true }]} first focused lone={false} />));
    const first = container.querySelector('[data-tab-id="a"]')!, second = container.querySelector('[data-tab-id="b"]')!;
    await key(first, "ArrowLeft", { altKey: true }); await key(second, "ArrowRight", { altKey: true });
    await key(second, "Enter"); await key(first, "Delete"); await key(second, "Delete");
    expect(events).toEqual([["reorder", "a", -1], ["reorder", "b", 2], ["activate", { tabId: "b" }], ["close", { tabId: "b" }]]);
    await key(first, "ArrowRight"); expect(document.activeElement).toBe(second);
    expect(events).toHaveLength(4);
  });
  it("preserves exact drop variants, menus and chrome dismissal through the production strip adapter", async () => {
    const { tabs, events } = fixture();
    await tabs.dropTab!({ kind: "move", tabId: "a", groupId: "g", index: 0 });
    await tabs.dropTab!({ kind: "split", tabId: "b", groupId: "g", side: "left" });
    await tabs.showNewMenu(12, 34); await tabs.showMenu(12, 34); await tabs.showTabMenu!("a", 4, 5); await tabs.tearOff!("b"); tabs.notifyChromePressed!();
    expect(events).toEqual([["move", "a", "g", 0], ["split", "b", "g", "left"], ["new", { groupId: "g" }], ["tab-menu", { groupId: "g", x: 12, y: 34 }], ["tab-context-menu", { tabId: "a", x: 4, y: 5 }], ["tear-off", { tabId: "b" }], ["chrome-pressed", {}]]);
  });
  it("draws a tab group's chip before its tabs, folds it, and asks for its menu (S7)", async () => {
    const tabs = { activate: vi.fn(), close: vi.fn(), reorder: vi.fn(), showNewMenu: vi.fn(), showMenu: vi.fn(), showTagMenu: vi.fn(), updateTag: vi.fn() } as never as Parameters<typeof GroupTabStrip>[0]["api"];
    const tag = { id: "t", name: "Reading", color: "teal", collapsed: true };
    await act(async () => root.render(<GroupTabStrip api={tabs} groupId="g" tabs={[{ id: "a", title: "A", kind: "note", active: true, closable: true, tag }, { id: "b", title: "B", kind: "note", active: false, closable: true, tag }, { id: "c", title: "C", kind: "note", active: false, closable: true }]} first focused />));
    const chip = container.querySelector<HTMLButtonElement>('[data-tag-chip="t"]')!;
    expect(chip.getAttribute("aria-label")).toBe("Reading, Teal tab group, 2 tabs");
    expect(chip.nextElementSibling?.getAttribute("data-tab-id")).toBe("a");
    // Folded: the tab in front stays, the other hides.
    expect(container.querySelector('[data-tab-id="a"]')!.hasAttribute("hidden")).toBe(false);
    expect(container.querySelector('[data-tab-id="b"]')!.hasAttribute("hidden")).toBe(true);
    await act(async () => chip.click());
    expect(tabs.updateTag).toHaveBeenCalledWith("t", { collapsed: false });
    await key(chip, "F10", { shiftKey: true });
    expect(tabs.showTagMenu).toHaveBeenCalledWith("t", expect.any(Number), expect.any(Number));
    // Arrow keys pass over the folded tab.
    await key(container.querySelector('[data-tab-id="a"]')!, "ArrowRight");
    expect(document.activeElement?.getAttribute("data-tab-id")).toBe("c");
  });
  it("retains explicit split, group focus, preview/final sizes and history requests", async () => {
    const { layout, events } = fixture();
    await layout.splitRight("b"); await layout.focusGroup("g");
    await layout.resize(["g"], [3], false); await layout.resize(["g"], [2], true); await layout.equalize();
    await layout.history("va", -1); await layout.history("va", 1);
    expect(events).toEqual([["splitRight", "b"], ["focus", "g"], ["resize", [3], false], ["resize", [2], true], ["equalize"], ["history", "va", -1], ["history", "va", 1]]);
  });
  it("sends closed typed requests with the numeric runtime window id and detached resize arrays", async () => {
    const { bridge, layout, tabs } = fixture();
    const groups = ["g"], sizes = [1];
    await layout.resize(groups, sizes, false); groups.push("stale"); sizes[0] = 99;
    await tabs.reorder("a", -1); await layout.splitRight("b");
    expect(bridge.action).toHaveBeenNthCalledWith(1, "ui.group.resize", { windowId: 7, groupIds: ["g"], sizes: [1], done: false });
    expect(bridge.action).toHaveBeenNthCalledWith(2, "ui.tab.reorder", { windowId: 7, tabId: "a", index: -1 });
    expect(bridge.action).toHaveBeenNthCalledWith(3, "ui.tab.split", { windowId: 7, tabId: "b", direction: "right" });
    expect(bridge.tabAction).not.toHaveBeenCalled();
  });
  it("rejects missing ids, stale groups and transport errors without legacy fallback", async () => {
    const { bridge, events, layout } = fixture();
    await expect(shellLayoutApi(bridge).equalize()).rejects.toMatchObject({ failure: { code: "invalid_params" } });
    await expect(layout.splitRight(null)).rejects.toMatchObject({ failure: { code: "invalid_params" } });
    await expect(layout.resize(["stale"], [1], true)).rejects.toMatchObject({ failure: { code: "target_unavailable" } });
    vi.mocked(bridge.action).mockRejectedValueOnce(Error("window closed"));
    await expect(layout.history("va", -1)).rejects.toThrow("window closed");
    expect(events).toEqual([]); expect(bridge.tabAction).not.toHaveBeenCalled();
  });
});
