import { describe, expect, it, vi } from "vitest";
import { UiActions, type UiWindowHost } from "./actions-ui";
import { uiVerbStubs } from "./actions-ui-stubs";
import type { UiWindow } from "../shared/actions-ui";

// Item 12: the shell's remaining verbs as ui.* actions. Each reaches the window host method that
// main's legacy tab action also calls (main/shell-main.ts), with exactly the explicit arguments.
function fixture() {
  const events: unknown[][] = [];
  const snapshot: UiWindow = { windowId: 3, workspaceId: "w", focused: true, groups: [{ groupId: "g", tabIds: ["shown", "hidden"], activeTabId: "shown" }], tabs: [
    { tabId: "shown", groupId: "g", title: "Reader", views: [{ viewId: "pdf", kind: "pdf", title: "Reader", workspaceId: "w" }, { viewId: "panel", kind: "home", title: "Notes", workspaceId: "w" }] },
    { tabId: "hidden", groupId: "g", title: "Note", views: [{ viewId: "note", kind: "home", title: "Note", workspaceId: "w" }] },
  ], activeTabId: "shown", activeViewId: "pdf" };
  const record = (name: string, reply?: unknown) => vi.fn((...args: unknown[]) => { events.push([name, ...args]); return reply; }) as unknown as (...args: never[]) => never;
  const host: UiWindowHost = {
    ...uiVerbStubs(),
    snapshot: () => snapshot, open: vi.fn(), activate: vi.fn(), close: vi.fn(), move: vi.fn(), split: vi.fn(), splitRight: vi.fn(), reorder: vi.fn(), pin: vi.fn(), groupFocus: vi.fn(), groupResize: vi.fn(), groupEqualize: vi.fn(), history: vi.fn(), focus: record("focus"), revealPdf: vi.fn(),
    openContent: vi.fn(), openSource: vi.fn(), setTitle: vi.fn(), sidebarWidth: vi.fn(), inspectorWidth: vi.fn(), overlay: vi.fn(), focusWindow: vi.fn(),
    show: record("show"), switchWorkspace: record("switchWorkspace", Promise.resolve()), quickCapture: record("quickCapture"), tabSwitcher: record("tabSwitcher", Promise.resolve()),
    openHome: record("openHome"), openRecordFile: record("openRecordFile", Promise.resolve()), takeNoteAppends: record("takeNoteAppends", [{ text: "Quote", page: 2 }]),
    paneState: record("paneState"), paneSaved: record("paneSaved", Promise.resolve()), searchPreview: record("searchPreview", Promise.resolve()), openSearch: record("openSearch"), readerFocus: record("readerFocus"), runCommand: record("runCommand"),
  };
  return { events, snapshot, actions: new UiActions({ windows: () => [host], renderer: vi.fn() }) };
}
const failure = (promise: Promise<unknown>) => promise.then(() => { throw Error("Expected a failure"); }, error => (error as { failure: unknown }).failure);

describe("shell verb UI actions", () => {
  it("reaches each shared shell verb with explicit arguments and returns the window", async () => {
    const { actions, events, snapshot } = fixture();
    expect(await actions.run("ui.pane.show", { windowId: 3, viewId: "note" })).toEqual(snapshot);
    await actions.run("ui.workspace.switch", { windowId: 3, workspaceId: "other" });
    await actions.run("ui.workspace.switch", { windowId: 3, workspaceId: "other", newWindow: true });
    await actions.run("ui.capture.open", { windowId: 3 });
    await actions.run("ui.tabSwitcher", { windowId: 3, op: "open" });
    await actions.run("ui.tabSwitcher", { windowId: 3, op: "select", index: 2 });
    await actions.run("ui.tabSwitcher", { windowId: 3, op: "close-tab", tabId: "hidden" });
    await actions.run("ui.home.open", { windowId: 3 });
    await actions.run("ui.record.openFile", { windowId: 3, workspaceId: "w", recordId: "r" });
    await actions.run("ui.record.openFile", { windowId: 3, recordId: "r" });
    expect(await actions.run("ui.note.takeAppends", { windowId: 3, sourceId: "s" })).toEqual({ appends: [{ text: "Quote", page: 2 }] });
    await actions.run("ui.pane.state", { windowId: 3, viewId: "note", dirty: true, title: "Draft", recordId: "" });
    await actions.run("ui.pane.state", { windowId: 3, viewId: "doc", docId: 4, dirty: false });
    await actions.run("ui.pane.saved", { windowId: 3, viewId: "note", recordId: "r" });
    const hit = { id: "p1", documentHash: "h", page: 0, workspaceId: "w" };
    await actions.run("ui.search.preview", { windowId: 3, sourceViewId: "note", hit, results: [hit], query: "sleep" });
    await actions.run("ui.reader.focus", { windowId: 3, workspaceId: "w", documentHash: "h", page: 3, annotationId: "", text: "q" });
    await actions.run("ui.search.open", { windowId: 3, text: "working memory" });
    await actions.run("ui.command.run", { windowId: 3, viewId: "pdf", commandId: "reader.find" });
    expect(events).toEqual([
      ["show", "note"], ["switchWorkspace", "other", false], ["switchWorkspace", "other", true], ["quickCapture"],
      ["tabSwitcher", "open", undefined, undefined], ["tabSwitcher", "select", undefined, 2], ["tabSwitcher", "close-tab", "hidden", undefined],
      ["openHome"], ["openRecordFile", "w", "r"], ["openRecordFile", undefined, "r"], ["takeNoteAppends", "s"],
      ["paneState", { viewId: "note", dirty: true, title: "Draft", recordId: "" }], ["paneState", { viewId: "doc", docId: 4, dirty: false }],
      ["paneSaved", "note", "r"], ["searchPreview", { sourceViewId: "note", hit, results: [hit], query: "sleep" }],
      ["readerFocus", { workspaceId: "w", documentHash: "h", page: 3, annotationId: "", text: "q" }], ["openSearch", "working memory"], ["runCommand", "pdf", "reader.find"],
    ]);
  });
  it("keeps keyboard focus where it is on show, unlike ui.pane.focus, and refuses other windows' views", async () => {
    const { actions, events } = fixture();
    await actions.run("ui.pane.show", { windowId: 3, viewId: "panel" });
    await actions.run("ui.pane.focus", { windowId: 3, viewId: "panel" });
    expect(events).toEqual([["show", "panel"], ["focus", "panel"]]);
    expect(await failure(actions.run("ui.pane.show", { windowId: 3, viewId: "elsewhere" }))).toMatchObject({ code: "target_unavailable" });
    expect(await failure(actions.run("ui.home.open", { windowId: 9 }))).toMatchObject({ code: "target_unavailable" });
  });
  it("refuses malformed verbs before any effect", async () => {
    const { actions, events } = fixture();
    for (const [name, params] of [
      ["ui.tabSwitcher", { windowId: 3, op: "close" }],
      ["ui.workspace.switch", { windowId: 3, workspaceId: "" }],
      ["ui.record.openFile", { windowId: 3, workspaceId: "w" }],
      ["ui.pane.state", { windowId: 3, viewId: "note", dirty: "yes" }],
      ["ui.search.preview", { windowId: 3, sourceViewId: "note" }],
      ["ui.reader.focus", { windowId: 3, workspaceId: "w" }],
      ["ui.capture.open", { windowId: 3, extra: true }],
    ] as const) expect(await failure(actions.run(name, params as unknown as Record<string, unknown>))).toMatchObject({ code: "invalid_params" });
    expect(events).toEqual([]);
  });
});
