import { describe, expect, it, vi } from "vitest";
import { UiActions, type UiWindowHost } from "./actions-ui";
import { uiVerbStubs } from "./actions-ui-stubs";
import { ActionCatalogueService, mergeCatalogues } from "./actions";
import type { UiWindow } from "../shared/actions-ui";
import { UI_VERBS } from "../shared/actions-ui-verbs";
import { ADD_SOURCES_DIALOG, LINK_FOLDER_DIALOG, pathRequestDialog, pathsRequestDialog, type OsOpenDialog, type OsSaveDialog } from "../shared/actions-os";
import { kernel } from "./kernel/client";
import { NativeServices, RecordingPresenter } from "./native-services";

// Item 12: native OS services (os.*, plugin architecture §2.11) and the shell's last tab verbs
// (ui.*). Each reaches the one window-host method main's legacy path also runs, with exactly the
// explicit arguments, and answers the legacy result.
function fixture(verbReplies: Record<string, unknown> = {}) {
  const events: unknown[][] = [];
  const snapshot: UiWindow = { windowId: 3, workspaceId: "w", focused: true, groups: [{ groupId: "g", tabIds: ["t"], activeTabId: "t" }], tabs: [{ tabId: "t", groupId: "g", title: "T", views: [{ viewId: "v", kind: "pdf", title: "T", workspaceId: "w" }] }], activeTabId: "t", activeViewId: "v" };
  const plugin = { file: "/k.xpi", install: { state: "installed" } };
  const menu = { apps: [{ id: "default", title: "Default app" }], preferred: "default" };
  const host: UiWindowHost = {
    ...uiVerbStubs(),
    snapshot: () => snapshot, open: vi.fn(), activate: vi.fn(), close: vi.fn(), move: vi.fn(), split: vi.fn(), splitRight: vi.fn((tabId?: string) => { events.push(["splitRight", tabId]); }), reorder: vi.fn(), pin: vi.fn(), groupFocus: vi.fn(), groupResize: vi.fn(), groupEqualize: vi.fn(), history: vi.fn(), focus: vi.fn(), revealPdf: vi.fn(),
    openContent: vi.fn(), openSource: vi.fn(), setTitle: vi.fn(), sidebarWidth: vi.fn(), inspectorWidth: vi.fn(), overlay: vi.fn(), focusWindow: vi.fn(),
    verb: vi.fn(async (verb: string, payload: Record<string, unknown>) => { events.push([verb, payload]); return verbReplies[verb]; }),
    openDialog: vi.fn(async (request) => { events.push(["openDialog", request]); return ["/a.pdf"]; }),
    saveDialog: vi.fn(async (request) => { events.push(["saveDialog", request]); return "/a.bib"; }),
    openPath: vi.fn(async (path: string) => { events.push(["openPath", path]); }),
    revealPath: vi.fn((path: string) => { events.push(["revealPath", path]); }),
    openWith: vi.fn(async (path: string, app?: string) => { events.push(["openWith", path, app]); return app === undefined ? menu : undefined; }),
    zoteroPlugin: vi.fn(async (op?: string) => { events.push(["zoteroPlugin", op]); return op === "wake" ? null : plugin; }) as never,
  };
  return { events, snapshot, plugin, menu, actions: new UiActions({ windows: () => [host], renderer: vi.fn() }) };
}
const failure = (promise: Promise<unknown>) => promise.then(() => { throw Error("Expected a failure"); }, error => (error as { failure: unknown }).failure);

describe("native OS services (os.*)", () => {
  it("reach each shared implementation with explicit arguments and answer the legacy results", async () => {
    const { actions, events, snapshot, plugin, menu } = fixture({ "open-url": undefined, "share-sheet": { shared: true, filePaths: ["/x.pdf"] } });
    expect(await actions.run("os.dialog.open", { windowId: 3, ...ADD_SOURCES_DIALOG })).toEqual({ paths: ["/a.pdf"] });
    expect(await actions.run("os.dialog.save", { windowId: 3, title: "Export", defaultPath: "x.bib", kinds: [{ name: "Bibliography", extensions: ["bib"] }] })).toEqual({ path: "/a.bib" });
    expect(await actions.run("ui.zotero.plugin", { windowId: 3, op: "wake" })).toEqual({ plugin: null });
    expect(await actions.run("ui.zotero.plugin", { windowId: 3 })).toEqual({ plugin });
    expect(await actions.run("os.file.openWith", { windowId: 3, path: "/a.csv" })).toEqual({ menu });
    expect(await actions.run("os.file.openWith", { windowId: 3, path: "/a.csv", app: "finder" })).toEqual({ menu: null });
    expect(await actions.run("os.file.open", { windowId: 3, path: "/a.csv" })).toEqual(snapshot);
    expect(await actions.run("os.file.reveal", { windowId: 3, path: "/a.csv" })).toEqual(snapshot);
    expect(await actions.run("os.url.open", { windowId: 3, url: "https://x.example", placement: { mode: "split", fromViewId: "v" } })).toEqual(snapshot);
    await actions.run("os.url.open", { windowId: 3, url: "https://x.example/p", pdfFor: { workspaceId: "w", sourceId: "s", title: "T" } });
    expect(await actions.run("os.share.show", { windowId: 3, document: { viewId: "v", format: "pdf" }, x: 1, y: 2 })).toEqual({ shared: true, filePaths: ["/x.pdf"] });
    expect(events).toEqual([
      ["openDialog", ADD_SOURCES_DIALOG], ["saveDialog", { title: "Export", defaultPath: "x.bib", kinds: [{ name: "Bibliography", extensions: ["bib"] }] }],
      ["zoteroPlugin", "wake"], ["zoteroPlugin", undefined],
      ["openWith", "/a.csv", undefined], ["openWith", "/a.csv", "finder"], ["openPath", "/a.csv"], ["revealPath", "/a.csv"],
      ["open-url", { url: "https://x.example", placement: "split", fromViewId: "v" }],
      ["open-url", { url: "https://x.example/p", pdfFor: { workspaceId: "w", sourceId: "s", title: "T" } }],
      ["share-sheet", { document: { viewId: "v", format: "pdf" }, x: 1, y: 2 }],
    ]);
  });

  it("builds exactly the panels the legacy preload dialogs showed, in the kernel", async () => {
    const all = { name: "All files", extensions: ["*"] };
    const presenter = new RecordingPresenter();
    const services = new NativeServices({ kernel, presenter: () => presenter });
    // What main's presenter is told to draw: the kernel's instruction, which is Electron's options.
    const drawn = () => { const { kind: _kind, ...options } = presenter.recorded.panels.at(-1)!; return options; };
    const openDialogOptions = async (request: OsOpenDialog) => { await services.open(undefined, request); return drawn(); };
    const saveDialogOptions = async (request: OsSaveDialog) => { await services.save(undefined, request); return drawn(); };
    const open = (request: Parameters<typeof pathRequestDialog>[0]) => openDialogOptions((pathRequestDialog(request) as { open: never }).open);
    expect(await open({ mode: "folder", title: "Mirror", defaultPath: "/d" })).toEqual({ title: "Mirror", defaultPath: "/d", buttonLabel: "Choose", properties: ["openDirectory", "createDirectory"] });
    expect(await open({ mode: "open", title: "Import", extensions: ["bib"] })).toEqual({ title: "Import", filters: [{ name: "Bibliography", extensions: ["bib"] }, all], properties: ["openFile"] });
    expect(await open({ mode: "open", filterName: "Models", extensions: ["onnx"], allowFolders: true })).toEqual({ filters: [{ name: "Models", extensions: ["onnx"] }, all], properties: ["openFile", "openDirectory"] });
    const save = (pathRequestDialog({ mode: "save", title: "Export", defaultPath: "x.bib", extensions: ["bib"] }) as { save: never }).save;
    expect(await saveDialogOptions(save)).toEqual({ title: "Export", defaultPath: "x.bib", filters: [{ name: "Bibliography", extensions: ["bib"] }, all], properties: ["createDirectory", "showOverwriteConfirmation"] });
    expect(await openDialogOptions(pathsRequestDialog({ title: "Add to library", allowFolders: true }))).toEqual({ title: "Add to library", properties: ["openFile", "openDirectory", "multiSelections"] });
    expect(await openDialogOptions(pathsRequestDialog({}))).toEqual({ properties: ["openFile", "multiSelections"] });
    expect(await openDialogOptions(ADD_SOURCES_DIALOG)).toMatchObject({ title: "Add sources", properties: ["openFile", "multiSelections"], filters: [{ name: "Sources" }, all] });
    expect(await openDialogOptions(LINK_FOLDER_DIALOG)).toEqual({ title: "Link a folder", buttonLabel: "Link Folder", properties: ["openDirectory", "createDirectory"] });
  });

  it("refuses malformed requests and other windows before any effect", async () => {
    const { actions, events } = fixture();
    for (const [name, params] of [
      ["os.dialog.open", { windowId: 3, folders: "yes" }],
      ["os.dialog.open", { windowId: 3, kinds: [{ name: "PDF" }] }],
      ["os.dialog.save", { windowId: 3, multiple: true }],
      ["ui.zotero.plugin", { windowId: 3, op: "uninstall" }],
      ["os.file.openWith", { windowId: 3, path: " " }],
      ["os.file.open", { path: "/a" }],
      ["os.file.reveal", { windowId: 3 }],
      ["os.url.open", { windowId: 3, url: "https://x.example", placement: "split" }],
      ["os.url.open", { windowId: 3, url: "https://x.example", pdfFor: { workspaceId: "w" } }],
      ["os.share.show", { windowId: 3, paths: "/a" }],
    ] as const) expect(await failure(actions.run(name, params as unknown as Record<string, unknown>)), `${name} ${JSON.stringify(params)}`).toMatchObject({ code: "invalid_params" });
    expect(await failure(actions.run("os.file.reveal", { windowId: 9, path: "/a" }))).toMatchObject({ code: "target_unavailable" });
    expect(events).toEqual([]);
  });

  it("routes os.* to main's window host and keeps the namespace from Office", async () => {
    const ui = { list: () => [], run: vi.fn(async () => ({ paths: [] })) };
    const service = new ActionCatalogueService({ desktop: vi.fn() as never, office: { list: async () => [], run: vi.fn() }, ui });
    expect(await service.run("os.dialog.open", { windowId: 3 })).toEqual({ paths: [] });
    // With the kernel's decision, which the panel is drawn for.
    expect(ui.run).toHaveBeenCalledWith("os.dialog.open", { windowId: 3 }, expect.any(Number));
    const spec = { name: "os.dialog.open", title: "", description: "", params: {}, result: {}, kinds: [], contexts: [], mutates: true };
    expect(() => mergeCatalogues({ version: 1, actions: [] }, [], [{ ...spec, target: "main" }])).not.toThrow();
    const office = new ActionCatalogueService({ desktop: vi.fn(async () => ({ version: 1, actions: [] })) as never, office: { list: async () => [{ ...spec, target: "office" }], run: vi.fn() } });
    await expect(office.list("w")).rejects.toThrow(/reserved namespace/);
  });
});

describe("the shell's last tab verbs (ui.*)", () => {
  it("run main's verb with its legacy payload and answer its legacy reply", async () => {
    const replies = {
      "web-panel": "highlights", "save-document": { saved: true, path: "/d.docx" }, "autosave-document": { saved: false, reason: "clean" },
      "document-recovery": { copies: [] }, "print-document": { printed: true }, "workspace-add-files": { added: [], unsupported: [], failed: [] },
      "clipboard-files": { files: ["/a"], text: "" }, "file-rename": "/w/b.md", "files-duplicate": ["/w/a copy.md"], "files-trash": ["/w/a.md"],
      "share-info": null, "share-save": { path: "/n.md" }, "share-print": { printed: false }, "share-office-export": { path: "/d (Zotero).docx" },
      "full-screen-state": true, "embedded-browser-open": { id: "b", state: {} },
    };
    const { actions, events, snapshot } = fixture(replies);
    const run = (name: string, params: Record<string, unknown>) => actions.run(name, { windowId: 3, ...params });
    expect(await run("ui.panel.tab", { viewId: "v", tab: "notes" })).toEqual(snapshot);
    await run("ui.panel.resize", { viewId: "v", ratio: 0.4, done: true });
    expect(await run("ui.web.panel", { viewId: "v", tab: "highlights" })).toEqual({ panel: "highlights" });
    await run("ui.web.findPdf", { viewId: "v", op: "open", url: "https://p", x: 1, y: 2 });
    expect(await run("ui.browser.open", { url: "https://p", review: { workspaceId: "w", reviewId: "r", recordId: "c" } })).toEqual({ id: "b", state: {} });
    await run("ui.browser.history", { id: "b", step: -1 });
    await run("ui.pane.split", { viewId: "v", edge: "right" });
    await run("ui.document.open", { workspaceId: "w", path: "/d.docx", placement: { mode: "here", fromViewId: "v" } });
    expect(await run("ui.document.save", { viewId: "v", saveAs: true })).toEqual({ saved: true, path: "/d.docx" });
    expect(await run("ui.document.autosave", { viewId: "v" })).toEqual({ saved: false, reason: "clean" });
    expect(await run("ui.document.print", { viewId: "v", layout: "handouts", perPage: 6 })).toEqual({ printed: true });
    expect(await run("ui.workspace.addFiles", { workspaceId: "w", paths: ["/a.docx"], tracked: "ask" })).toEqual({ added: [], unsupported: [], failed: [] });
    expect(await run("ui.clipboard.readFiles", {})).toEqual({ files: ["/a"], text: "" });
    expect(await run("ui.file.rename", { workspaceId: "w", path: "/w/a.md", name: "b.md" })).toEqual({ path: "/w/b.md" });
    expect(await run("ui.file.duplicate", { workspaceId: "w", paths: ["/w/a.md"] })).toEqual({ paths: ["/w/a copy.md"] });
    expect(await run("ui.file.trash", { paths: ["/w/a.md"] })).toEqual({ paths: ["/w/a.md"] });
    expect(await run("ui.share.info", { viewId: "gone" })).toEqual({ info: null });
    expect(await run("ui.window.fullScreen", {})).toEqual({ fullScreen: true });
    expect(await run("ui.tab.split", { direction: "right" })).toEqual(snapshot);
    expect(events).toEqual([
      ["panel-tab", { viewId: "v", tab: "notes" }], ["panel-resize", { viewId: "v", ratio: 0.4, done: true }], ["web-panel", { viewId: "v", tab: "highlights" }],
      ["find-pdf-banner", { viewId: "v", op: "open", url: "https://p", x: 1, y: 2 }],
      ["embedded-browser-open", { url: "https://p", review: { workspaceId: "w", reviewId: "r", recordId: "c" } }], ["history", { viewId: "b", step: -1 }],
      ["split", { viewId: "v", edge: "right" }], ["open-document", { workspaceId: "w", path: "/d.docx", placement: "here", fromViewId: "v" }],
      ["save-document", { viewId: "v", saveAs: true }], ["autosave-document", { viewId: "v" }], ["print-document", { viewId: "v", layout: "handouts", perPage: 6 }],
      ["workspace-add-files", { workspaceId: "w", paths: ["/a.docx"], tracked: "ask" }], ["clipboard-files", {}],
      ["file-rename", { workspaceId: "w", path: "/w/a.md", name: "b.md" }], ["files-duplicate", { workspaceId: "w", paths: ["/w/a.md"] }], ["files-trash", { paths: ["/w/a.md"] }],
      ["share-info", { viewId: "gone" }], ["full-screen-state", {}], ["splitRight", undefined],
    ]);
  });

  it("names a verb main has for every verb action", () => {
    for (const [name, entry] of Object.entries(UI_VERBS)) expect(entry!.verb, name).toMatch(/^[a-z-]+$/);
    expect(new UiActions({ windows: () => [], renderer: vi.fn() }).list().map(spec => spec.name)).toEqual(expect.arrayContaining(Object.keys(UI_VERBS)));
  });
});
