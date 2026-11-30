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

it("sends the last verbs (panels, pages, embedded browsers, documents, files, share) as their legacy payloads", async () => {
  await shellUi.panelTab("r", "notes"); await shellUi.panelPopOut("r"); await shellUi.panelClose("r");
  await shellUi.panelResize("r", 0.3); await shellUi.panelResize("r", 0.35, true);
  await shellUi.webPage("w1", "reload"); await shellUi.webPage("w1", "signin-start", "https://idp");
  await shellUi.findPdfBanner("w1", "save", undefined, { x: 4, y: 5 }); await shellUi.findPdfBanner("w1", "open", "https://p");
  await shellUi.browserOpen("https://p", { workspaceId: "w", reviewId: "r1", recordId: "c1", title: undefined });
  await shellUi.browserBounds("b", null); await shellUi.browserBounds("b", { x: 0, y: 1, width: 2, height: 3 });
  await shellUi.browserNavigate("b", "example.org"); await shellUi.browserReject("b", undefined); await shellUi.browserReject("b", "Too large"); await shellUi.browserClose("b");
  await shellUi.browserHistory("b", -1);
  await shellUi.splitPane("pdf:w:h", "right"); await shellUi.closePane("doc-1");
  await shellUi.openDocument({ workspaceId: undefined }); await shellUi.openDocument({ workspaceId: "w", format: "pptx" });
  await shellUi.openDocument({ workspaceId: "w", hostDoc: 4, title: "Labels" }); await shellUi.openDocument({ path: "/d.docx", workspaceId: "w", placement: "split", fromViewId: "v", anchor: "heading:x" });
  await shellUi.chooseDocument(); await shellUi.saveDocument("doc-1", true); await shellUi.autosaveDocument("doc-1", undefined); await shellUi.autosaveDocument("doc-1", true);
  await shellUi.documentRecovery("doc-1"); await shellUi.documentRecovery("doc-1", { action: "restore", id: "c" });
  await shellUi.printDocument({ viewId: "doc-1" }); await shellUi.printDocument({ viewId: "doc-1", layout: "handouts", perPage: 6 }); await shellUi.exportDocument("doc-1", "pdf");
  await shellUi.startShow({ viewId: "deck", from: 2 }); await shellUi.startShow({ viewId: "deck", from: 0, rehearse: true });
  await shellUi.linkProjectFolder("w", "p1");
  await shellUi.addWorkspaceFiles({ workspaceId: "w", paths: ["/a.docx"], folderId: undefined, dir: undefined, tracked: "ask", open: undefined });
  await shellUi.copyFiles(["/a"]); await shellUi.splitRight(); await shellUi.splitRight("t1");
  await shellUi.shareSheet({ urls: ["https://x"], x: 1, y: 2 }); await shellUi.shareSave({ text: "# N", name: "N", extension: "md", filterName: "Markdown" });
  await shellUi.sharePrint("/p.pdf", "P"); await shellUi.shareOfficeExport({ viewId: "doc-1", action: "document.exportFor", option: "zotero", label: "For Zotero" });
  expect(sent).toEqual([
    ["panel-tab", { viewId: "r", tab: "notes" }], ["panel-pop-out", { viewId: "r" }], ["panel-close", { viewId: "r" }],
    ["panel-resize", { viewId: "r", ratio: 0.3 }], ["panel-resize", { viewId: "r", ratio: 0.35, done: true }],
    ["web-page", { viewId: "w1", op: "reload" }], ["web-page", { viewId: "w1", op: "signin-start", url: "https://idp" }],
    ["find-pdf-banner", { viewId: "w1", op: "save", x: 4, y: 5 }], ["find-pdf-banner", { viewId: "w1", op: "open", url: "https://p" }],
    ["embedded-browser-open", { url: "https://p", review: { workspaceId: "w", reviewId: "r1", recordId: "c1" } }],
    ["embedded-browser-bounds", { id: "b", rect: null }], ["embedded-browser-bounds", { id: "b", rect: { x: 0, y: 1, width: 2, height: 3 } }],
    ["embedded-browser-navigate", { id: "b", url: "example.org" }], ["embedded-browser-reject", { id: "b" }], ["embedded-browser-reject", { id: "b", why: "Too large" }], ["embedded-browser-close", { id: "b" }],
    ["history", { viewId: "b", step: -1 }],
    ["split", { viewId: "pdf:w:h", edge: "right" }], ["close-view", { viewId: "doc-1" }],
    ["open-document", {}], ["open-document", { workspaceId: "w", format: "pptx" }],
    ["open-document", { workspaceId: "w", hostDoc: 4, title: "Labels" }], ["open-document", { path: "/d.docx", workspaceId: "w", anchor: "heading:x", placement: "split", fromViewId: "v" }],
    ["choose-document", {}], ["save-document", { viewId: "doc-1", saveAs: true }], ["autosave-document", { viewId: "doc-1" }], ["autosave-document", { viewId: "doc-1", force: true }],
    ["document-recovery", { viewId: "doc-1" }], ["document-recovery", { viewId: "doc-1", action: "restore", id: "c" }],
    ["print-document", { viewId: "doc-1" }], ["print-document", { viewId: "doc-1", layout: "handouts", perPage: 6 }], ["export-document", { viewId: "doc-1", format: "pdf" }],
    ["start-show", { viewId: "deck", from: 2 }], ["start-show", { viewId: "deck", from: 0, rehearse: true }],
    ["link-folder", { workspaceId: "w", projectId: "p1" }],
    ["workspace-add-files", { workspaceId: "w", paths: ["/a.docx"], tracked: "ask" }],
    ["clipboard-write-files", { paths: ["/a"] }], ["split-right", {}], ["split-right", { tabId: "t1" }],
    ["share-sheet", { urls: ["https://x"], x: 1, y: 2 }], ["share-save", { text: "# N", name: "N", extension: "md", filterName: "Markdown" }],
    ["share-print", { path: "/p.pdf", title: "P" }], ["share-office-export", { viewId: "doc-1", action: "document.exportFor", option: "zotero", label: "For Zotero" }],
  ]);
});
