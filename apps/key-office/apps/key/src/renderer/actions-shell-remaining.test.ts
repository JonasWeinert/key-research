// Item 12: the renderer's remaining shell verbs as explicit ui.* calls. Each typed request,
// read in its legacy verb's terms (main's shared implementation), equals what the old call site
// sent through tabAction, and is validated against the published schema on the way out.
import { beforeEach, expect, it } from "vitest";
import { shellUi } from "./actions-shell";
import { TEST_WINDOW_ID, legacyShellVerb } from "./test-action-host";

let sent: [string, Record<string, unknown>][] = [];
beforeEach(() => {
  sent = [];
  const global = globalThis as unknown as { window?: unknown }; global.window ??= globalThis;
  (window as unknown as { key: unknown }).key = {
    actionWindowId: () => TEST_WINDOW_ID,
    action: async (name: string, params: Record<string, unknown>) => { sent.push(legacyShellVerb(name, structuredClone(params))); return name === "ui.note.takeAppends" ? { appends: [{ text: "Q", page: 1 }] } : null; },
  };
});

it("sends each verb's legacy payload as an explicit, schema-checked ui action", async () => {
  await shellUi.show("view-1");
  await shellUi.switchWorkspace("w2", false);
  await shellUi.switchWorkspace("w2", true);
  await shellUi.quickCapture();
  await shellUi.tabSwitcher("open");
  await shellUi.tabSwitcher("pick", { tabId: "t1" });
  await shellUi.tabSwitcher("select", { index: 0 });
  await shellUi.openHome();
  await shellUi.openRecordFile("w", "r1");
  await shellUi.openRecordFile(undefined, "r1");
  expect(await shellUi.takeNoteAppends("s1")).toEqual([{ text: "Q", page: 1 }]);
  await shellUi.paneState({ viewId: "v", dirty: true, title: "Untitled", recordId: undefined });
  await shellUi.paneState({ viewId: "v", docId: undefined, dirty: undefined, title: undefined });
  await shellUi.paneSaved("v", "r1");
  await shellUi.readerFocus({ workspaceId: "w", documentHash: "h", page: undefined, annotationId: "a1", text: undefined });
  await shellUi.readerFocus({ workspaceId: "w", documentHash: "h", page: 4, top: 0.25 });
  const hit = { id: "p", documentHash: "h", documentTitle: "T", page: 0, workspaceId: "w" };
  await shellUi.searchPreview({ sourceViewId: "v", source: { documentHash: "h", documentId: "h", title: "T", workspaceId: "w" }, hit, results: [hit], query: "q" });
  expect(sent).toEqual([
    ["focus", { viewId: "view-1" }],
    ["switch-workspace", { workspaceId: "w2", newWindow: false }],
    ["switch-workspace", { workspaceId: "w2", newWindow: true }],
    ["quick-capture", {}],
    ["tab-switcher", { op: "open" }],
    ["tab-switcher", { op: "pick", tabId: "t1" }],
    ["tab-switcher", { op: "select", index: 0 }],
    ["open-home", {}],
    ["open-record-file", { recordId: "r1", workspaceId: "w" }],
    ["open-record-file", { recordId: "r1", workspaceId: undefined }],
    ["take-note-appends", { sourceId: "s1" }],
    ["content-state", { viewId: "v", dirty: true, title: "Untitled", recordId: undefined }],
    ["content-state", { viewId: "v" }],
    ["content-saved", { viewId: "v", recordId: "r1" }],
    ["reader-focus", { workspaceId: "w", documentHash: "h", annotationId: "a1" }],
    ["reader-focus", { workspaceId: "w", documentHash: "h", page: 4, top: 0.25 }],
    ["preview-result", { sourceViewId: "v", source: { documentHash: "h", documentId: "h", title: "T", workspaceId: "w" }, hit, results: [hit], query: "q" }],
  ]);
});

it("refuses a malformed verb before sending anything", async () => {
  await expect(shellUi.tabSwitcher("select", { index: -1 })).rejects.toMatchObject({ failure: { code: "invalid_params" } });
  await expect(shellUi.paneSaved("", "r")).rejects.toMatchObject({ failure: { code: "invalid_params" } });
  expect(sent).toEqual([]);
});
