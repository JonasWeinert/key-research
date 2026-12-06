import { describe, expect, it, vi } from "vitest";
import { paneHistoryEntry, stepPaneHistory, type PaneHistoryEntry, type PaneHistoryView } from "./actions-pane-history";
import { UiActions, type UiWindowHost } from "./actions-ui";
import { ActionCatalogueService } from "./actions";
import type { UiWindow } from "../shared/actions-ui";
import { uiVerbStubs } from "./actions-ui-stubs";

type Content = { section: string; noteId?: string };
type View = PaneHistoryView<Content>;
const entry = (title: string): PaneHistoryEntry<Content> => ({ title, contentKey: title, content: { section: "note", noteId: title } });
function fixture() {
  const pane: View = { id: "pane", kind: "home", ...entry("now"), back: [entry("first"), entry("previous")] };
  const records = new Map<string, View>([[pane.id, pane]]);
  const calls: string[] = [];
  const open = vi.fn((_view: View) => true);
  const focus = vi.fn((id: string) => { calls.push(`focus:${id}`); });
  const history = { canGoBack: vi.fn(() => true), canGoForward: vi.fn(() => true), goBack: vi.fn(), goForward: vi.fn() };
  const effects = { views: () => records.values(), open, focus, webHistory: vi.fn(() => history), syncResidency: () => calls.push("residency"), changed: () => calls.push("changed") };
  const step = (direction: number) => stepPaneHistory<Content, View>(pane, direction, effects);
  const snapshot: UiWindow = { windowId: 1, workspaceId: "w", focused: true, groups: [{ groupId: "g", tabIds: ["tab", "hidden"], activeTabId: "tab" }], tabs: [{ tabId: "tab", groupId: "g", title: "Note", views: [{ viewId: pane.id, kind: "note", title: "Note", workspaceId: "w" }, { viewId: "panel", kind: "source", title: "Details", workspaceId: "w" }] }, { tabId: "hidden", groupId: "g", title: "Hidden", views: [{ viewId: "hidden-pane", kind: "note", title: "Hidden", workspaceId: "w" }] }], activeTabId: "tab", activeViewId: pane.id };
  const host: UiWindowHost = {
    ...uiVerbStubs(), snapshot: () => snapshot, open: vi.fn(), activate: vi.fn(), close: vi.fn(), focus: vi.fn(), revealPdf: vi.fn(), openContent: vi.fn(), openSource: vi.fn(), setTitle: vi.fn(), sidebarWidth: vi.fn(), inspectorWidth: vi.fn(), overlay: vi.fn(), focusWindow: vi.fn(), move: vi.fn(), split: vi.fn(), splitRight: vi.fn(), reorder: vi.fn(), pin: vi.fn(), groupFocus: vi.fn(), groupResize: vi.fn(), groupEqualize: vi.fn(),
    history: vi.fn((id, direction) => stepPaneHistory<Content, View>(records.get(id), direction, effects)),
  };
  const renderer = vi.fn();
  const actions = new UiActions({ windows: () => [host], renderer });
  return { pane, records, calls, effects, history, step, host, actions, renderer };
}
describe("pane history shell actions", () => {
  it("preserves entry references, opposite stacks, nav count and residency-before-publish order", () => {
    const { pane, step, calls } = fixture(), current = paneHistoryEntry(pane), previous = pane.back![1];
    step(-1);
    expect(pane).toMatchObject({ title: "previous", contentKey: "previous", dirty: false, nav: 1, back: [entry("first")], forward: [current] });
    expect(pane.content).toBe(previous.content); expect(pane.forward![0].content).toBe(current.content);
    expect(calls).toEqual(["residency", "changed"]);
    step(1);
    expect(pane).toMatchObject({ title: "now", nav: 2, back: [entry("first"), previous], forward: [] });
    expect(pane.content).toBe(current.content); expect(calls).toEqual(["residency", "changed", "residency", "changed"]);
  });
  it("does nothing for dirty, absent or exhausted DOM panes", () => {
    const { pane, effects, step, calls } = fixture(); pane.dirty = true;
    const dirty = structuredClone(pane); step(-1); expect(pane).toEqual(dirty);
    pane.dirty = false; pane.back = []; step(-1); step(1);
    stepPaneHistory<Content, View>(undefined, -1, effects);
    expect(calls).toEqual([]); expect(effects.views()).toBeDefined(); expect(effects.open).not.toHaveBeenCalled(); expect(effects.webHistory).not.toHaveBeenCalled();
  });
  it("consumes the existing entry before focusing its already-open owner, retaining the original pane", () => {
    const { pane, records, effects, calls, step } = fixture();
    records.set("other-window-pane", { id: "other-window-pane", kind: "home", ...entry("previous") });
    step(-1);
    expect(pane.title).toBe("now"); expect(pane.back).toEqual([entry("first")]); expect(pane.forward).toBeUndefined(); expect(pane.nav).toBeUndefined();
    expect(effects.open).toHaveBeenCalledWith(records.get("other-window-pane")); expect(calls).toEqual(["focus:other-window-pane"]);
  });
  it("keeps the legacy first-match rule when a matching view is no longer open", () => {
    const { pane, records, effects, step, calls } = fixture();
    records.set("closed", { id: "closed", kind: "home", ...entry("previous") });
    records.set("later-open", { id: "later-open", kind: "home", ...entry("previous") });
    effects.open.mockImplementation(view => view.id !== "closed");
    step(-1);
    expect(pane.title).toBe("previous"); expect(effects.open).toHaveBeenCalledTimes(1); expect(calls).toEqual(["residency", "changed"]);
  });
  it("retains the legacy consumed-entry state if owner focus throws", () => {
    const { pane, records, effects, step } = fixture();
    records.set("other", { id: "other", kind: "home", ...entry("previous") });
    effects.focus.mockImplementation(() => { throw Error("window closed"); });
    expect(() => step(-1)).toThrow("window closed");
    expect(pane.title).toBe("now"); expect(pane.back).toEqual([entry("first")]); expect(pane.forward).toBeUndefined();
  });
  it("requests only the native web direction when available, even when the web view is dirty", () => {
    const { pane, history, effects, calls, step } = fixture(); pane.kind = "web"; pane.dirty = true;
    const before = structuredClone(pane);
    step(-1); expect(history.goBack).toHaveBeenCalledTimes(1); expect(history.goForward).not.toHaveBeenCalled();
    step(1); expect(history.goForward).toHaveBeenCalledTimes(1);
    history.canGoBack.mockReturnValue(false); history.canGoForward.mockReturnValue(false); step(-1); step(1);
    effects.webHistory.mockReturnValueOnce(undefined as never); step(-1);
    expect(history.goBack).toHaveBeenCalledTimes(1); expect(history.goForward).toHaveBeenCalledTimes(1); expect(pane).toEqual(before); expect(calls).toEqual([]);
  });
  it("routes named visible panes/panels and returns the existing shell state independently of engines", async () => {
    const { pane, actions, host, records, renderer } = fixture();
    const service = new ActionCatalogueService({ desktop: vi.fn(), office: { list: vi.fn(), run: vi.fn() }, ui: actions });
    expect(await service.run("ui.pane.navigate", { windowId: 1, viewId: pane.id, step: -1 })).toMatchObject({ activeViewId: pane.id });
    expect(pane.title).toBe("previous"); expect(host.history).toHaveBeenLastCalledWith("pane", -1);
    records.set("panel", { id: "panel", kind: "home", ...entry("panel-now"), forward: [entry("panel-next")] });
    await actions.run("ui.pane.navigate", { windowId: 1, viewId: "panel", step: 1 });
    expect(records.get("panel")?.title).toBe("panel-next"); expect(renderer).not.toHaveBeenCalled();
    expect(actions.list().find(s => s.name === "ui.pane.navigate")).toMatchObject({ target: "main", mutates: true });
  });
  it("rejects hidden/stale/foreign panes and malformed directions without navigating or using focus fallback", async () => {
    const { pane, actions, host, calls } = fixture(), before = structuredClone(pane);
    for (const params of [{ windowId: 1, viewId: "hidden-pane", step: -1 }, { windowId: 1, viewId: "foreign", step: 1 }, { windowId: 2, viewId: "pane", step: -1 }]) await expect(actions.run("ui.pane.navigate", params)).rejects.toMatchObject({ failure: { code: "target_unavailable" } });
    for (const params of [{ windowId: 1, step: -1 }, ...[0, -2, 2, "-1", NaN, null].map(step => ({ windowId: 1, viewId: "pane", step })), { windowId: 1, viewId: "pane", step: -1, count: 2 }]) await expect(actions.run("ui.pane.navigate", params)).rejects.toMatchObject({ failure: { code: "invalid_params" } });
    expect(pane).toEqual(before); expect(host.history).not.toHaveBeenCalled(); expect(calls).toEqual([]);
  });
  it("reads a pane's history, a hidden one's too, nearest first (S2)", async () => {
    const { host, actions } = fixture();
    const read = { back: [{ title: "Paper", kind: "pdf" }, { title: "Notes", kind: "note" }], forward: [] };
    host.paneHistory = vi.fn(() => read);
    expect(await actions.run("ui.pane.history.get", { windowId: 1, viewId: "hidden-pane" })).toEqual(read);
    expect(host.paneHistory).toHaveBeenCalledWith("hidden-pane");
    expect(actions.list().find(s => s.name === "ui.pane.history.get")).toMatchObject({ target: "main", mutates: false });
    await expect(actions.run("ui.pane.history.get", { windowId: 1, viewId: "foreign" })).rejects.toMatchObject({ failure: { code: "target_unavailable" } });
  });
});
