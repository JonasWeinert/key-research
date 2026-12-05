import { describe, expect, it, vi } from "vitest";
import { UiActions, type UiWindowHost } from "./actions-ui";
import type { UiWindow } from "../shared/actions-ui";
import { uiVerbStubs } from "./actions-ui-stubs";

function fixture() {
  const events: unknown[][] = [];
  const snapshot: UiWindow = { windowId: 3, workspaceId: "w", focused: true, groups: [{ groupId: "g", tabIds: ["shown", "hidden"], activeTabId: "shown" }], tabs: [
    { tabId: "shown", groupId: "g", title: "Reader", views: [{ viewId: "pdf", kind: "pdf", title: "Reader", workspaceId: "w" }, { viewId: "panel", kind: "home", title: "Notes", workspaceId: "w" }] },
    { tabId: "hidden", groupId: "g", title: "Note", views: [{ viewId: "note", kind: "home", title: "Note", workspaceId: "w" }] },
  ], activeTabId: "shown", activeViewId: "pdf" };
  const record = (name: string) => vi.fn((...args: unknown[]) => { events.push([name, ...args]); });
  const host: UiWindowHost = {
    ...uiVerbStubs(), snapshot: () => snapshot, open: vi.fn(), activate: vi.fn(), close: vi.fn(), move: vi.fn(), split: vi.fn(), splitRight: vi.fn(), reorder: vi.fn(), pin: vi.fn(), groupFocus: vi.fn(), groupResize: vi.fn(), groupEqualize: vi.fn(), history: vi.fn(), focus: vi.fn(), revealPdf: vi.fn(),
    openContent: vi.fn(async (...args: unknown[]) => { events.push(["openContent", ...args]); }), openSource: vi.fn(async (source: unknown) => { events.push(["openSource", source]); }),
    setTitle: record("setTitle"), sidebarWidth: record("sidebarWidth"), inspectorWidth: record("inspectorWidth"), focusWindow: record("focusWindow"),
    overlay: vi.fn(async (id: string, open: boolean) => { events.push(["overlay", id, open]); return open ? { frames: [{ id: "pdf", image: "data:," }] } : undefined; }),
  };
  return { events, snapshot, actions: new UiActions({ windows: () => [host], renderer: vi.fn() }) };
}
const failure = (promise: Promise<unknown>) => promise.then(() => { throw Error("Expected a failure"); }, error => (error as { failure: unknown }).failure);

describe("shell content UI actions", () => {
  it("opens every content section with explicit identities and placement through the shared shell verb", async () => {
    const { actions, events, snapshot } = fixture();
    expect(await actions.run("ui.tab.open", { windowId: 3, workspaceId: "w", target: { section: "note", noteId: "n", title: "Note", reveal: "heading:methods" }, placement: { mode: "split", fromViewId: "pdf" } })).toEqual(snapshot);
    await actions.run("ui.tab.open", { windowId: 3, target: { section: "sources" } });
    await actions.run("ui.tab.open", { windowId: 3, workspaceId: "other", target: { section: "record", record: { id: "", kind: "page", title: "" }, projectId: null } });
    await actions.run("ui.tab.open", { windowId: 3, workspaceId: "w", target: { section: "review", entityId: "r", recordId: "rec", stage: "ta", page: 2 } });
    await actions.run("ui.tab.open", { windowId: 3, workspaceId: "w", target: { section: "source", sourceId: "s", title: "Paper", read: true, pdf: { documentHash: "h" } } });
    expect(events).toEqual([
      ["openContent", "w", { section: "note", noteId: "n", title: "Note", reveal: "heading:methods" }, { mode: "split", fromViewId: "pdf" }],
      ["openContent", undefined, { section: "sources" }, undefined],
      ["openContent", "other", { section: "record", record: { id: "", kind: "page", title: "" }, projectId: null }, undefined],
      ["openContent", "w", { section: "review", entityId: "r", recordId: "rec", stage: "ta", page: 2 }, undefined],
      ["openSource", { workspaceId: "w", sourceId: "s", title: "Paper", read: true, pdf: { documentHash: "h" } }],
    ]);
  });
  it("refuses hidden-state fallbacks, unknown sections and malformed placements before any effect", async () => {
    const { actions, events } = fixture();
    for (const [name, params] of [
      ["ui.tab.open", { windowId: 3, target: { section: "note", noteId: "n" } }],
      ["ui.tab.open", { windowId: 3, workspaceId: "w", target: { section: "settings" } }],
      ["ui.tab.open", { windowId: 3, workspaceId: "w", target: { section: "note" } }],
      ["ui.tab.open", { windowId: 3, workspaceId: "w", target: { section: "note", noteId: "n", extra: 1 } }],
      ["ui.tab.open", { windowId: 3, workspaceId: "w", target: { section: "sources" }, placement: { mode: "beside", fromViewId: "pdf" } }],
      ["ui.tab.open", { windowId: 3, workspaceId: "w", target: { section: "sources" }, placement: { mode: "split", fromViewId: "" } }],
      ["ui.tab.open", { windowId: 3, target: { section: "source", sourceId: "s" } }],
      ["ui.pane.setTitle", { windowId: 3, viewId: "note" }],
      ["ui.sidebar.setWidth", { windowId: 3 }],
      ["ui.window.focus", { windowId: 3, target: "inspector" }],
    ] as const) expect(await failure(actions.run(name, params as never))).toMatchObject({ action: name, code: "invalid_params" });
    expect(await failure(actions.run("ui.tab.open", { windowId: 9, workspaceId: "w", target: { section: "sources" } }))).toMatchObject({ code: "target_unavailable" });
    expect(events).toEqual([]);
  });
  it("titles hidden and docked panes of the named window only", async () => {
    const { actions, events } = fixture();
    await actions.run("ui.pane.setTitle", { windowId: 3, viewId: "note", title: "Renamed" });
    await actions.run("ui.pane.setTitle", { windowId: 3, viewId: "panel", title: "" });
    expect(await failure(actions.run("ui.pane.setTitle", { windowId: 3, viewId: "elsewhere", title: "X" }))).toMatchObject({ code: "target_unavailable" });
    const icon = `key-media://icons/${"a".repeat(64)}-64.png#dark`;
    await actions.run("ui.pane.setTitle", { windowId: 3, viewId: "note", title: "Site", icon });
    expect(await failure(actions.run("ui.pane.setTitle", { windowId: 3, viewId: "note", title: "Site", icon: "https://tracker.test/icon.png" }))).toMatchObject({ code: "invalid_params" });
    await actions.run("ui.pane.setTitle", { windowId: 3, viewId: "note", title: "Thread", key: "thread-1" });
    expect(events).toEqual([["setTitle", "note", "Renamed", undefined, undefined], ["setTitle", "panel", "", undefined, undefined], ["setTitle", "note", "Site", icon, undefined], ["setTitle", "note", "Thread", undefined, "thread-1"]]);
  });
  it("passes layout widths, overlays and focus through unchanged, returning the overlay's frames", async () => {
    const { actions, events, snapshot } = fixture();
    await actions.run("ui.sidebar.setWidth", { windowId: 3, width: 512 });
    await actions.run("ui.sidebar.setWidth", { windowId: 3, width: null });
    await actions.run("ui.inspector.setWidth", { windowId: 3, width: -4 });
    expect(await actions.run("ui.overlay.open", { windowId: 3, overlayId: "sheet-1" })).toEqual({ frames: [{ id: "pdf", image: "data:," }] });
    expect(await actions.run("ui.overlay.close", { windowId: 3, overlayId: "sheet-1" })).toEqual(snapshot);
    await actions.run("ui.window.focus", { windowId: 3, target: "shell" });
    await actions.run("ui.window.focus", { windowId: 3, target: "content" });
    expect(events).toEqual([["sidebarWidth", 512], ["sidebarWidth", null], ["inspectorWidth", -4], ["overlay", "sheet-1", true], ["overlay", "sheet-1", false], ["focusWindow", "shell"], ["focusWindow", "content"]]);
  });
});
