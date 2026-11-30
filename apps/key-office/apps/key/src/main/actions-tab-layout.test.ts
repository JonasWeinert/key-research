import { describe, expect, it, vi } from "vitest";
import { tabLayoutActions } from "./actions-tab-layout";
import { UiActions, type UiWindowHost } from "./actions-ui";
import { uiWindowSnapshot } from "./actions-shell";
import { validateUiAction } from "../shared/actions-ui";
import { activeWorkspaceTab, allTabs, MAX_GROUPS, newTabGroup, tabsState, type WorkspaceTabsState } from "../shared/tab-model";
import { uiVerbStubs } from "./actions-ui-stubs";

function fixture() {
  const calls: string[] = [];
  const first = { state: tabsState([{ id: "a", viewId: "va" }, { id: "b", viewId: "vb" }, { id: "c", viewId: "vc" }]) };
  const second = { state: tabsState([{ id: "other", viewId: "vo" }]) };
  const launcher = vi.fn(() => "launcher");
  const layout = tabLayoutActions<typeof first>({ layout: () => calls.push("layout"), focusShown: () => calls.push("focus"), changed: () => calls.push("changed"), home: () => calls.push("home"), launcher });
  const hosts = [first, second].map((window, index): UiWindowHost => ({
    ...uiVerbStubs(), snapshot: () => uiWindowSnapshot(index + 1, {
      workspaceId: `w${index}`, groups: window.state.groups.map(g => ({ id: g.id, tabIds: g.tabs.map(t => t.id), activeTabId: g.activeTabId })),
      tabs: window.state.groups.flatMap(g => g.tabs.map(t => ({ id: t.id, groupId: g.id, title: t.id, pinned: t.pinned, views: [{ id: t.viewId, title: t.id }] }))),
      activeTabId: activeWorkspaceTab(window.state)?.id ?? null,
    }),
    open: vi.fn(), activate: vi.fn(), close: vi.fn(), groupFocus: vi.fn(), groupResize: vi.fn(), groupEqualize: vi.fn(), history: vi.fn(), focus: vi.fn(), revealPdf: vi.fn(), openContent: vi.fn(), openSource: vi.fn(), setTitle: vi.fn(), sidebarWidth: vi.fn(), inspectorWidth: vi.fn(), overlay: vi.fn(), focusWindow: vi.fn(),
    move: (tab, group, index) => layout.move(window, tab, group, index), split: (tab, group, side) => layout.split(window, tab, group, side),
    splitRight: tab => layout.splitRight(window, tab), reorder: (tab, index) => layout.reorder(window, tab, index), pin: (tab, pinned) => layout.pin(window, tab, pinned),
  }));
  const renderer = vi.fn();
  const actions = new UiActions({ windows: () => hosts, renderer });
  const run = (action: string, params: Record<string, unknown>) => actions.run(action, { windowId: 1, ...params });
  return { first, second, hosts, calls, launcher, layout, renderer, run };
}
describe("shell tab layout actions", () => {
  it("reorders within pin boundaries and explicitly pins/unpins without changing focus", async () => {
    const { first, second, calls, run } = fixture(), untouched = structuredClone(second.state);
    await run("ui.tab.pin", { tabId: "b", pinned: true });
    expect(first.state.groups[0].tabs.map(t => t.id)).toEqual(["b", "a", "c"]);
    await run("ui.tab.reorder", { tabId: "a", index: 0 });
    await run("ui.tab.reorder", { tabId: "a", index: -1 });
    await run("ui.tab.reorder", { tabId: "b", index: 999 });
    expect(first.state.groups[0].tabs.map(t => t.id)).toEqual(["b", "a", "c"]);
    expect(activeWorkspaceTab(first.state)?.id).toBe("c");
    const pinned = await run("ui.tab.pin", { tabId: "a", pinned: true });
    expect(pinned).toMatchObject({ tabs: [{ tabId: "b", pinned: true }, { tabId: "a", pinned: true }, { tabId: "c", pinned: false }] });
    await run("ui.tab.pin", { tabId: "b", pinned: false });
    expect(first.state.groups[0].tabs.map(t => [t.id, !!t.pinned])).toEqual([["a", true], ["b", false], ["c", false]]);
    expect(calls).toEqual(Array(6).fill("changed")); expect(second.state).toEqual(untouched);
  });
  it("moves a named hidden tab, inserts at the requested index and removes an emptied source group", async () => {
    const { first, calls, run } = fixture();
    const source = first.state.groups[0].id;
    await run("ui.tab.split", { tabId: "a", groupId: source, direction: "left" });
    const target = first.state.groups[0].id;
    expect(first.state.groups.map(g => g.tabs.map(t => t.id))).toEqual([["a"], ["b", "c"]]);
    await run("ui.tab.move", { tabId: "b", groupId: target, index: 0 });
    expect(first.state.groups[0].tabs.map(t => t.id)).toEqual(["b", "a"]);
    expect(activeWorkspaceTab(first.state)?.id).toBe("b");
    await run("ui.tab.move", { tabId: "c", groupId: target });
    expect(first.state.groups).toHaveLength(1); expect(first.state.groups[0].size).toBe(1);
    expect(first.state.groups[0].tabs.map(t => t.id)).toEqual(["b", "a", "c"]);
    expect(calls).toEqual(["layout", "focus", "layout", "focus", "layout", "focus"]);
  });
  it("distinguishes drag split's lone-tab no-op from Split Right's Home launcher", async () => {
    const { first, calls, launcher, run } = fixture();
    first.state = tabsState([{ id: "a", viewId: "va" }]);
    const groupId = first.state.groups[0].id;
    await run("ui.tab.split", { tabId: "a", groupId, direction: "right" });
    expect(first.state.groups).toHaveLength(1); expect(launcher).not.toHaveBeenCalled();
    await run("ui.tab.split", { tabId: "a", direction: "right" });
    expect(first.state.groups.map(g => [g.size, g.tabs[0].viewId])).toEqual([[0.5, "va"], [0.5, "launcher"]]);
    expect(launcher).toHaveBeenCalledTimes(1); expect(calls).toEqual(["layout", "focus", "layout", "focus"]);
    expect(allTabs(first.state).filter(t => t.viewId === "va")).toHaveLength(1);
  });
  it("moves a named tab on Split Right and preserves the six-group limit without creating views", async () => {
    const { first, calls, launcher, run } = fixture();
    await run("ui.tab.split", { tabId: "a", direction: "right" });
    expect(first.state.groups.map(g => g.tabs.map(t => t.id))).toEqual([["b", "c"], ["a"]]);
    expect(launcher).not.toHaveBeenCalled();
    const groups = Array.from({ length: MAX_GROUPS }, (_, i) => newTabGroup([{ id: `t${i}`, viewId: `v${i}` }], 1 / MAX_GROUPS));
    first.state = { groups, activeGroupId: groups[0].id };
    const before = structuredClone(first.state), previousCalls = [...calls];
    await run("ui.tab.split", { tabId: "t0", direction: "right" });
    expect(first.state).toEqual(before); expect(calls).toEqual(previousCalls); expect(launcher).not.toHaveBeenCalled();
    await run("ui.tab.split", { tabId: "t0", groupId: groups[1].id, direction: "right" });
    expect(first.state.groups).toHaveLength(MAX_GROUPS);
    expect(first.state.groups.map(g => g.tabs[0].id)).toEqual(["t1", "t0", "t2", "t3", "t4", "t5"]);
    expect(first.state.groups.some(g => g.id === groups[0].id)).toBe(false);
    expect(calls.slice(-2)).toEqual(["layout", "focus"]);
    // A drag may replace an emptied group at the limit, but may not add a seventh.
    first.state.groups[0].tabs.push({ id: "extra", viewId: "extra-view" });
    const full = structuredClone(first.state);
    await run("ui.tab.split", { tabId: "t1", groupId: first.state.groups[1].id, direction: "left" });
    expect(first.state).toEqual(full);
  });
  it("rejects sibling-window/stale ids and malformed inputs before layout, focus or persistence", async () => {
    const { first, second, calls, launcher, renderer, run } = fixture();
    const before: WorkspaceTabsState[] = structuredClone([first.state, second.state]);
    for (const [action, params] of [
      ["ui.tab.move", { tabId: "a", groupId: second.state.groups[0].id }],
      ["ui.tab.split", { tabId: "other", groupId: first.state.groups[0].id, direction: "left" }],
      ["ui.tab.split", { tabId: "missing", direction: "right" }], ["ui.tab.reorder", { tabId: "other", index: 0 }],
      ["ui.tab.pin", { tabId: "a", pinned: true, windowId: 99 }],
    ] as const) await expect(run(action, params)).rejects.toMatchObject({ failure: { code: "target_unavailable" } });
    for (const [action, params] of [
      ["ui.tab.move", { tabId: "a", groupId: "g", index: -1 }], ["ui.tab.move", { tabId: "a", groupId: "g", index: null }],
      ["ui.tab.split", { tabId: "a", groupId: "g", direction: "down" }], ["ui.tab.split", { tabId: "", direction: "right" }],
      ["ui.tab.reorder", { tabId: "a", index: NaN }], ["ui.tab.reorder", { tabId: "a", index: 0.5 }],
      ["ui.tab.pin", { tabId: "a", pinned: "false" }], ["ui.tab.pin", { tabId: "a", pinned: true, force: true }],
    ] as const) await expect(run(action, params)).rejects.toMatchObject({ failure: { code: "invalid_params" } });
    expect([first.state, second.state]).toEqual(before); expect(calls).toEqual([]); expect(launcher).not.toHaveBeenCalled(); expect(renderer).not.toHaveBeenCalled();
    expect(validateUiAction("ui.tab.pin", { windowId: 1, tabId: "a", pinned: false }).pinned).toBe(false);
  });
  it("retains the legacy no-tab launcher fallback while explicit actions reject missing tabs", () => {
    const { first, layout, calls, launcher } = fixture();
    layout.splitRight(first, "absent"); expect(calls).toEqual(["home"]); expect(launcher).not.toHaveBeenCalled();
  });
});
