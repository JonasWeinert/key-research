import { describe, expect, it, vi } from "vitest";
import { UiActions, type UiHosts, type UiWindowHost } from "./actions-ui";
import { ActionCatalogueService } from "./actions";
import { ActionRunError } from "../shared/actions";
import type { UiWindow } from "../shared/actions-ui";
import { activateWorkspaceTab, allTabs, closeWorkspaceTab, findTab, tabsState } from "../shared/tab-model";
import { uiVerbStubs } from "./actions-ui-stubs";

function windowHost(windowId: number) {
  let state = tabsState([{ id: `tab-${windowId}`, viewId: `view-${windowId}` }, { id: `hidden-${windowId}`, viewId: `hidden-view-${windowId}` }]);
  state = activateWorkspaceTab(state, `tab-${windowId}`);
  const snapshot = (): UiWindow => ({ windowId, workspaceId: `workspace-${windowId}`, focused: windowId === 1, groups: state.groups.map(group => ({ groupId: group.id, tabIds: group.tabs.map(tab => tab.id), activeTabId: group.activeTabId })), tabs: allTabs(state).map(tab => ({ tabId: tab.id, groupId: findTab(state, tab.id)!.group.id, title: tab.id, views: [{ viewId: tab.viewId, kind: windowId === 2 ? "pdf" : "note", title: tab.id, workspaceId: `workspace-${windowId}` }, ...(tab.id === "tab-1" ? [{ viewId: "panel-1", kind: "source", title: "Details", workspaceId: "workspace-1" }] : [])] })), activeTabId: allTabs(state).find(tab => tab.id === state.groups[0].activeTabId)?.id ?? null, activeViewId: `view-${windowId}` });
  const host: UiWindowHost = {
    ...uiVerbStubs(), snapshot, open: vi.fn(async () => ({ tabId: "new-tab", viewId: "new-view" })),
    activate: vi.fn(tabId => { state = activateWorkspaceTab(state, tabId); }),
    close: vi.fn(async tabId => { state = closeWorkspaceTab(state, tabId); return true; }),
    move: vi.fn(), split: vi.fn(), splitRight: vi.fn(), reorder: vi.fn(), pin: vi.fn(),
    groupFocus: vi.fn(), groupResize: vi.fn(), groupEqualize: vi.fn(), history: vi.fn(), focus: vi.fn(), revealPdf: vi.fn(), openContent: vi.fn(), openSource: vi.fn(), setTitle: vi.fn(), sidebarWidth: vi.fn(), inspectorWidth: vi.fn(), overlay: vi.fn(), focusWindow: vi.fn(),
  };
  return host;
}
function fixture() {
  const first = windowHost(1), second = windowHost(2);
  let windows = [first, second];
  const renderer = vi.fn(async () => ({ focus: { viewId: "view-1", role: "textbox", label: "Note" }, views: [] }));
  const actions = new UiActions({ windows: () => windows, renderer: renderer as UiHosts["renderer"] });
  return { actions, first, second, renderer, close: () => { windows = [second]; } };
}
describe("main UI actions", () => {
  it("bootstraps all windows without focus lookup, renderer requests or engine startup", async () => {
    const { actions, renderer } = fixture();
    const result = await actions.run("ui.context", {}) as { windows: UiWindow[] };
    expect(result.windows.map(window => [window.windowId, window.workspaceId])).toEqual([[1, "workspace-1"], [2, "workspace-2"]]);
    expect(result.windows[0].tabs[0].views.map(view => view.viewId)).toEqual(["view-1", "panel-1"]);
    expect(renderer).not.toHaveBeenCalled();
  });
  it("reads only a named renderer and refuses closed context targets", async () => {
    const { actions, renderer, close } = fixture();
    expect(await actions.run("ui.context", { windowId: 1 })).toMatchObject({ renderer: { focus: { viewId: "view-1" } } });
    expect(renderer).toHaveBeenCalledWith("ui.context", { windowId: 1 });
    renderer.mockImplementationOnce(async () => { close(); return { focus: { viewId: "view-1", role: "textbox", label: "Note" }, views: [] }; });
    await expect(actions.run("ui.context", { windowId: 1 })).rejects.toMatchObject({ failure: { code: "target_unavailable" } });
  });
  it("opens only in an explicit owning workspace and group, preserving the content", async () => {
    const { actions, first, second } = fixture(), groupId = first.snapshot().groups[0].groupId;
    const input = { windowId: 1, workspaceId: "workspace-1", groupId, target: { section: "note", noteId: "n", title: "" } };
    expect(await actions.run("ui.tab.open", input)).toMatchObject({ windowId: 1, opened: { tabId: "new-tab", viewId: "new-view" } });
    expect(first.open).toHaveBeenCalledWith(groupId, "workspace-1", input.target); expect(second.open).not.toHaveBeenCalled();
    for (const wrong of [{ ...input, groupId: second.snapshot().groups[0].groupId }, { ...input, workspaceId: "workspace-2" }, { ...input, workspaceId: "all" }]) await expect(actions.run("ui.tab.open", wrong)).rejects.toMatchObject({ failure: { code: "target_unavailable" } });
    expect(first.open).toHaveBeenCalledTimes(1);
  });
  it("opens a plain source target as its source page and reports an id that names nothing", async () => {
    const first = windowHost(1), exists = vi.fn(async (_workspace: string, _kind: string, id: string) => id === "s1");
    const actions = new UiActions({ windows: () => [first], renderer: vi.fn() as UiHosts["renderer"], exists });
    await actions.run("ui.tab.open", { windowId: 1, workspaceId: "workspace-1", target: { section: "source", sourceId: "s1", title: "Attention" } });
    expect(first.openSource).toHaveBeenCalledWith({ workspaceId: "workspace-1", sourceId: "s1", title: "Attention" }); expect(first.openContent).not.toHaveBeenCalled();
    for (const target of [{ section: "source", sourceId: "nope" }, { section: "note", noteId: "nope" }, { section: "canvas", canvasId: "nope" }])
      await expect(actions.run("ui.tab.open", { windowId: 1, workspaceId: "workspace-1", target })).rejects.toMatchObject({ failure: { code: "not_found", message: expect.stringContaining("`nope`") } });
    expect(first.openSource).toHaveBeenCalledTimes(1);
    // A host that can't tell (no reader, or the read failed) doesn't block opening.
    exists.mockResolvedValueOnce(undefined as never);
    await actions.run("ui.tab.open", { windowId: 1, workspaceId: "workspace-1", target: { section: "note", noteId: "n2" } });
    expect(first.openContent).toHaveBeenCalledOnce();
  });
  it("activates, focuses a docked pane and closes through existing save checks", async () => {
    const { actions, first, second } = fixture();
    await actions.run("ui.tab.activate", { windowId: 1, tabId: "hidden-1" });
    expect(first.snapshot().groups[0].activeTabId).toBe("hidden-1");
    expect(second.snapshot().groups[0].activeTabId).toBe("tab-2");
    await actions.run("ui.pane.focus", { windowId: 1, viewId: "panel-1" }); expect(first.focus).toHaveBeenCalledWith("panel-1");
    vi.mocked(first.close).mockResolvedValueOnce(false);
    expect(await actions.run("ui.tab.close", { windowId: 1, tabId: "tab-1" })).toEqual({ closed: false });
    expect(first.snapshot().tabs.some(tab => tab.tabId === "tab-1")).toBe(true);
    expect(await actions.run("ui.tab.close", { windowId: 1, tabId: "tab-1" })).toEqual({ closed: true });
    expect(first.snapshot().tabs.some(tab => tab.tabId === "tab-1")).toBe(false);
  });
  it("rejects stale, sibling-window and hidden targets before any side effect", async () => {
    const { actions, first, renderer } = fixture();
    for (const [name, params] of [
      ["ui.tab.close", { windowId: 99, tabId: "tab-1" }], ["ui.tab.close", { windowId: 1, tabId: "tab-2" }],
      ["ui.pane.focus", { windowId: 1, viewId: "view-2" }], ["ui.selection.set", { windowId: 1, viewId: "hidden-view-1", ids: ["s"] }],
      ["ui.reveal", { windowId: 1, viewId: "stale", anchor: { kind: "text", text: "quote" } }],
    ] as const) await expect(actions.run(name, params)).rejects.toMatchObject({ failure: { code: "target_unavailable" } });
    expect(first.close).not.toHaveBeenCalled(); expect(first.focus).not.toHaveBeenCalled(); expect(renderer).not.toHaveBeenCalled();
  });
  it("queues exact zero-based PDF anchors and routes note reveals/selection to the named renderer", async () => {
    const { actions, first, second, renderer } = fixture();
    const anchor = { kind: "pdf", page: 0, top: 0, annotationId: "highlight", text: "quote" };
    expect(await actions.run("ui.reveal", { windowId: 2, viewId: "view-2", anchor })).toEqual({ queued: true });
    expect(second.revealPdf).toHaveBeenCalledWith("view-2", anchor); expect(first.revealPdf).not.toHaveBeenCalled();
    await expect(actions.run("ui.reveal", { windowId: 1, viewId: "view-1", anchor })).rejects.toMatchObject({ failure: { code: "target_unavailable" } });
    renderer.mockResolvedValueOnce({ found: true } as never);
    await actions.run("ui.reveal", { windowId: 1, viewId: "view-1", anchor: { kind: "heading", anchor: "heading:methods" } });
    expect(renderer).toHaveBeenLastCalledWith("ui.reveal", { windowId: 1, viewId: "view-1", anchor: { kind: "heading", anchor: "heading:methods" } });
    renderer.mockResolvedValueOnce({ kind: "source", ids: [] } as never);
    await actions.run("ui.selection.set", { windowId: 1, viewId: "view-1", ids: [] });
    expect(renderer).toHaveBeenLastCalledWith("ui.selection.set", { windowId: 1, viewId: "view-1", ids: [] });
  });
  it("rejects malformed renderer results rather than publishing success outside the schema", async () => {
    const { actions, renderer } = fixture();
    renderer.mockResolvedValueOnce({ kind: "source", ids: [null] } as never);
    await expect(actions.run("ui.selection.set", { windowId: 1, viewId: "view-1", ids: ["s"] })).rejects.toMatchObject({ failure: { action: "ui.selection.set", code: "execution_failed" } });
  });
  it("federates UI specs and runs independently of Office or desktop availability", async () => {
    const { actions } = fixture();
    const office = { list: vi.fn(async () => { throw Error("Office stopped"); }), run: vi.fn() };
    const desktop = vi.fn(async () => { throw Error("Library stopped"); });
    const service = new ActionCatalogueService({ office, desktop, ui: actions });
    expect(await service.run("ui.context", {})).toHaveProperty("windows");
    expect(await service.reply("ui.missing", {})).toMatchObject({ ok: false, error: { code: "unknown_action" } });
    expect(office.list).not.toHaveBeenCalled(); expect(desktop).not.toHaveBeenCalled();
    const available = new ActionCatalogueService({ desktop: async <T>() => ({ version: 1, actions: [] }) as T, office: { list: async () => [], run: vi.fn() }, ui: actions });
    expect((await available.list("workspace-1")).actions).toEqual(actions.list());
  });
  it("preserves structured renderer failures through the public IPC envelope", async () => {
    const { actions, renderer } = fixture();
    const failure = { action: "ui.selection.set", code: "target_unavailable" as const, message: "This view does not support row selection" };
    renderer.mockRejectedValueOnce(new ActionRunError(failure));
    const service = new ActionCatalogueService({ desktop: vi.fn(), office: { list: vi.fn(), run: vi.fn() }, ui: actions });
    expect(await service.reply(failure.action, { windowId: 1, viewId: "view-1", ids: ["s"] })).toEqual({ ok: false, error: failure });
  });
});
