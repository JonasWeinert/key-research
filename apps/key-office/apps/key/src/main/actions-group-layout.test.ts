import { describe, expect, it, vi } from "vitest";
import { groupLayoutActions } from "./actions-group-layout";
import { UiActions, type UiWindowHost } from "./actions-ui";
import { uiWindowSnapshot } from "./actions-shell";
import { activeWorkspaceTab, newTabGroup } from "../shared/tab-model";
import { uiVerbStubs } from "./actions-ui-stubs";

function fixture() {
  const first = { state: { groups: [newTabGroup([{ id: "a", viewId: "va" }], 0.25), newTabGroup([{ id: "b", viewId: "vb" }], 0.75)], activeGroupId: "" } };
  first.state.activeGroupId = first.state.groups[0].id;
  const second = { state: structuredClone(first.state) };
  const calls: string[] = [];
  const layout = groupLayoutActions<typeof first>({ layout: () => calls.push("layout"), place: () => calls.push("place"), changed: () => calls.push("changed"), focusShown: () => calls.push("focus") });
  const hosts = [first, second].map((window, index): UiWindowHost => ({
    ...uiVerbStubs(), snapshot: () => uiWindowSnapshot(index + 1, {
      workspaceId: `w${index}`, activeGroupId: window.state.activeGroupId,
      groups: window.state.groups.map(g => ({ id: g.id, size: g.size, tabIds: g.tabs.map(t => t.id), activeTabId: g.activeTabId })),
      tabs: window.state.groups.flatMap(g => g.tabs.map(t => ({ id: t.id, title: t.id, groupId: g.id, views: [{ id: t.viewId, title: t.id }] }))),
      activeTabId: activeWorkspaceTab(window.state)?.id ?? null,
    }),
    open: vi.fn(), activate: vi.fn(), close: vi.fn(), move: vi.fn(), split: vi.fn(), splitRight: vi.fn(), reorder: vi.fn(), pin: vi.fn(), history: vi.fn(), focus: vi.fn(), revealPdf: vi.fn(), openContent: vi.fn(), openSource: vi.fn(), setTitle: vi.fn(), sidebarWidth: vi.fn(), inspectorWidth: vi.fn(), overlay: vi.fn(), focusWindow: vi.fn(),
    groupFocus: (group, keyboard) => layout.focus(window, group, keyboard),
    groupResize: (sizes, done) => layout.resize(window, sizes, done), groupEqualize: () => layout.equalize(window),
  }));
  const renderer = vi.fn();
  const actions = new UiActions({ windows: () => hosts, renderer });
  const run = (action: string, params: Record<string, unknown> = {}) => actions.run(action, { windowId: 1, ...params });
  return { first, second, calls, hosts, renderer, run, layout };
}
describe("shell group layout actions", () => {
  it("keeps native content focus exclusive to the keyboard path and discovers active group/shares", async () => {
    const { first, second, calls, hosts, run } = fixture(), untouched = structuredClone(second.state);
    const groupId = first.state.groups[1].id;
    const state = await run("ui.group.focus", { groupId });
    expect(state).toMatchObject({ activeGroupId: groupId, activeTabId: "b", groups: [{ size: 0.25 }, { size: 0.75 }] });
    expect(calls).toEqual(["layout"]);
    await run("ui.group.focus", { groupId, keyboard: true }); expect(calls).toEqual(["layout", "layout", "focus"]);
    await run("ui.group.focus", { groupId: first.state.groups[0].id, keyboard: false }); expect(calls.at(-1)).toBe("layout");
    const detached = hosts[0].snapshot(); detached.groups[0].size = 123;
    expect(first.state.groups[0].size).toBe(0.25); expect(second.state).toEqual(untouched);
  });
  it("places preview resizes, publishes only completed resizes and normalizes exact shares", async () => {
    const { first, second, calls, run } = fixture(), untouched = structuredClone(second.state);
    const groupIds = first.state.groups.map(g => g.id);
    const preview = await run("ui.group.resize", { groupIds, sizes: [3, 1], done: false });
    expect(preview).toMatchObject({ groups: [{ size: 0.75 }, { size: 0.25 }] }); expect(calls).toEqual(["place"]);
    await run("ui.group.resize", { groupIds, sizes: [1, 3], done: true });
    expect(first.state.groups.map(g => g.size)).toEqual([0.25, 0.75]); expect(calls).toEqual(["place", "place", "changed"]);
    await run("ui.group.resize", { groupIds, sizes: [0, -1], done: false });
    expect(first.state.groups.map(g => g.size)).toEqual([0.25, 0.75]); expect(calls.at(-1)).toBe("place");
    await run("ui.group.equalize");
    expect(first.state.groups.map(g => g.size)).toEqual([0.5, 0.5]); expect(calls.at(-1)).toBe("layout"); expect(second.state).toEqual(untouched);
  });
  it("refuses stale/incomplete/reordered/duplicate group sets before placement or persistence", async () => {
    const { first, calls, run } = fixture(), before = structuredClone(first.state), groupIds = first.state.groups.map(g => g.id);
    for (const groupSet of [[], [groupIds[0]], [...groupIds].reverse(), [groupIds[0], groupIds[0]], [groupIds[0], "stale"]]) {
      await expect(run("ui.group.resize", { groupIds: groupSet, sizes: [1, 1], done: true })).rejects.toMatchObject({ failure: { code: groupSet[0] === groupSet[1] && groupSet.length === 2 ? "invalid_params" : "target_unavailable" } });
    }
    await expect(run("ui.group.resize", { groupIds, sizes: [1], done: false })).rejects.toMatchObject({ failure: { code: "target_unavailable" } });
    await expect(run("ui.group.focus", { groupId: "stale", keyboard: true })).rejects.toMatchObject({ failure: { code: "target_unavailable" } });
    await expect(run("ui.group.equalize", { windowId: 99 })).rejects.toMatchObject({ failure: { code: "target_unavailable" } });
    expect(first.state).toEqual(before); expect(calls).toEqual([]);
  });
  it("rejects implicit targets, coercions, nonfinite shares and unknown fields", async () => {
    const { run, calls, renderer } = fixture();
    for (const [name, params] of [
      ["ui.group.focus", { groupId: "g", keyboard: "true" }], ["ui.group.focus", { groupId: "g", keyboard: null }],
      ["ui.group.resize", { groupIds: ["g"], sizes: [NaN], done: false }],
      ["ui.group.resize", { groupIds: ["g"], sizes: [Infinity], done: false }],
      ["ui.group.resize", { groupIds: ["g"], sizes: ["1"], done: false }],
      ["ui.group.resize", { groupIds: ["g"], sizes: [1] }],
      ["ui.group.equalize", { workspaceId: "w" }], ["ui.group.equalize", { windowId: undefined }],
    ] as const) await expect(run(name, params)).rejects.toMatchObject({ failure: { code: "invalid_params" } });
    expect(calls).toEqual([]); expect(renderer).not.toHaveBeenCalled();
  });
  it("retains legacy missing-group and wrong-length no-ops and their shell effects", () => {
    const { first, layout, calls } = fixture(), before = structuredClone(first.state);
    layout.focus(first, "stale"); expect(first.state).toEqual(before); expect(calls).toEqual(["layout"]);
    layout.resize(first, [], true); expect(first.state).toEqual(before); expect(calls).toEqual(["layout", "place", "changed"]);
  });
});
