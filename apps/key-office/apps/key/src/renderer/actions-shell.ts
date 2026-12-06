/** The shell's content verbs as explicit ui.* catalogue calls from this window's own views. */
import { bridge, type ZoteroInstall } from "./library-api";
import { libraryAction } from "./actions-library";
import { ADD_SOURCES_DIALOG, LINK_FOLDER_DIALOG, pathRequestDialog, pathsRequestDialog, type OsOpenDialog, type OsSaveDialog, type PathRequest } from "../shared/actions-os";
import type { TabRef } from "../shared/tab-ref";
import { validateUiAction, type UiActionName, type UiActionParams, type UiPlacement, type UiShellContent, type UiWindow } from "../shared/actions-ui";

let ownWindow: number | undefined;
/** This window's numeric id, read once from main (preload's actionWindowId). */
export function shellWindowId(): number | undefined {
  return (ownWindow ??= bridge().actionWindowId?.() || undefined);
}
// Async so an invalid call rejects like any other failed action instead of throwing at the caller.
const run = async <K extends UiActionName, R = UiWindow>(name: K, params: Omit<UiActionParams[K], "windowId">) =>
  bridge().action<R>(name, validateUiAction(name, { windowId: shellWindowId(), ...params }) as unknown as Record<string, unknown>);
/** Omitted optional fields stay omitted rather than travelling as undefined. */
const defined = <T extends object>(value: T): T => Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T;
/** Placement beside or in place of a pane. Without a pane, main opens a plain tab, so none is sent. */
function placementOf(mode: unknown, fromViewId: unknown): { placement?: UiPlacement } {
  return (mode === "split" || mode === "here") && typeof fromViewId === "string" && fromViewId ? { placement: { mode, fromViewId } } : {};
}
/** Legacy payload shape (section fields plus workspaceId, placement, fromViewId) to explicit params. */
export function contentParams(payload: Record<string, unknown>): Omit<UiActionParams["ui.tab.open"], "windowId"> {
  const { workspaceId, placement, fromViewId, ...given } = payload;
  // Omitted fields stay omitted; an empty project is no project (main's content keys treat both alike).
  const content = Object.fromEntries(Object.entries(given).filter(([key, value]) => value !== undefined && !(key === "projectId" && value === "")));
  return {
    ...(typeof workspaceId === "string" && workspaceId ? { workspaceId } : {}),
    target: content as unknown as UiShellContent,
    ...placementOf(placement, fromViewId),
  };
}
export const shellUi = {
  openContent: (payload: Record<string, unknown>) => run("ui.tab.open", contentParams(payload)),
  openSource: ({ placement, fromViewId, workspaceId, ...source }: { workspaceId: string; sourceId: string; title?: string; read?: boolean; pdf?: Record<string, unknown>; placement?: string; fromViewId?: string }) =>
    run("ui.tab.open", { workspaceId, target: { section: "source", ...(Object.fromEntries(Object.entries(source).filter(([, value]) => value !== undefined)) as typeof source) }, ...placementOf(placement, fromViewId) }),
  title: (viewId: string, title: string, icon?: string, key?: string) => run("ui.pane.setTitle", { viewId, title, ...(icon ? { icon } : {}), ...(key ? { key } : {}) }),
  sidebarWidth: (width: number | null) => run("ui.sidebar.setWidth", { width }),
  inspectorWidth: (width: number) => run("ui.inspector.setWidth", { width }),
  contentFrame: (frame: { x: number; y: number; width: number; height: number; strip: number; inset: number; radius: number; titleBar?: number }) => run("ui.content.setFrame", frame),
  openOverlay: (overlayId: string) => run<"ui.overlay.open", { frames: unknown[] }>("ui.overlay.open", { overlayId }),
  closeOverlay: (overlayId: string) => run("ui.overlay.close", { overlayId }),
  focus: (target: "shell" | "content") => run("ui.window.focus", { target }),
  /** Shows a pane without moving keyboard focus into it (the legacy "focus" verb). */
  show: (viewId: string) => run("ui.pane.show", { viewId }),
  /** S8: a tab recipe opened in its workspace's window (brought forward, or opened). */
  openRef: (ref: TabRef) => run("ui.tab.openRef", { ref }),
  switchWorkspace: (workspaceId: string, newWindow: boolean) => run("ui.workspace.switch", { workspaceId, newWindow }),
  quickCapture: () => run("ui.capture.open", {}),
  /** Search Everything, with `text` typed in (a selection looked up). */
  openSearch: (text?: string) => run("ui.search.open", text ? { text } : {}),
  /** Runs a macOS Services menu service on text (Look Up in Dictionary); the text it gave back. */
  systemService: async (service: string, text: string) => (await run<"os.services.invoke", { text: string | null }>("os.services.invoke", { service, text })).text,
  tabSwitcher: (op: UiActionParams["ui.tabSwitcher"]["op"], args: { tabId?: string; index?: number } = {}) => run("ui.tabSwitcher", { op, ...defined(args) }),
  openHome: () => run("ui.home.open", {}),
  // S7: tab groups, and tabs as recipes (bookmarks and sets, org.key.tabs).
  groupTabs: (tabIds: string[], into: { groupTag?: string | null; name?: string; color?: string } = {}) => run<"ui.tab.group", UiWindow & { groupTag: string | null }>("ui.tab.group", { tabIds, ...defined(into) }),
  updateTabGroup: (groupTag: string, patch: { name?: string; color?: string; collapsed?: boolean }) => run("ui.tabGroup.update", { groupTag, ...defined(patch) }),
  removeTabGroup: (groupTag: string, closeTabs = false) => run("ui.tabGroup.remove", { groupTag, closeTabs }),
  tabRef: (tabId: string) => run<"ui.tab.ref", { ref: Record<string, unknown> | null; title: string }>("ui.tab.ref", { tabId }),
  savedTabs: async () => (await run<"ui.tabs.saved", { saved: Record<string, unknown> }>("ui.tabs.saved", {})).saved,
  restoreTabs: (saved: Record<string, unknown>) => run("ui.tabs.restore", { saved }),
  openRecordFile: (workspaceId: string | undefined, recordId: string) => run("ui.record.openFile", { ...(workspaceId ? { workspaceId } : {}), recordId }),
  takeNoteAppends: async (sourceId: string) => (await run<"ui.note.takeAppends", { appends: { text: string; page: number; color?: string }[] }>("ui.note.takeAppends", { sourceId })).appends,
  paneState: (state: Omit<UiActionParams["ui.pane.state"], "windowId">) => run("ui.pane.state", defined(state)),
  paneSaved: (viewId: string, recordId: string) => run("ui.pane.saved", { viewId, recordId }),
  searchPreview: (preview: Omit<UiActionParams["ui.search.preview"], "windowId">) => run("ui.search.preview", defined(preview)),
  readerFocus: (target: Omit<UiActionParams["ui.reader.focus"], "windowId">) => run("ui.reader.focus", defined(target)),
  runCommand: (viewId: string, commandId: string) => run("ui.command.run", { viewId, commandId }),
  // Dialogs and other apps over this window (os.*), each answering what its preload call answered.
  openDialog: async (request: OsOpenDialog) => (await run<"os.dialog.open", { paths: string[] }>("os.dialog.open", defined(request))).paths,
  saveDialog: async (request: OsSaveDialog) => (await run<"os.dialog.save", { path: string | null }>("os.dialog.save", defined(request))).path,
  /** The older one-path request: a file to open or save, or a folder; null when cancelled. */
  choosePath: async (request: PathRequest) => {
    const asked = pathRequestDialog(defined(request));
    return "save" in asked ? shellUi.saveDialog(asked.save) : (await shellUi.openDialog(asked.open))[0] ?? null;
  },
  choosePaths: (request: { title?: string; allowFolders?: boolean }) => shellUi.openDialog(pathsRequestDialog(request)),
  /** Files as library sources (library.import.files), in a collection when given. */
  importPaths: (workspaceId: string, paths: string[], collectionId?: string | null) =>
    libraryAction("library.import.files", { workspaceId, paths, collectionId: collectionId ?? null }) as Promise<unknown[]>,
  /** Add sources: the files chosen, imported; none when cancelled. */
  addFiles: async (workspaceId: string, collectionId?: string | null) => {
    const paths = await shellUi.openDialog(ADD_SOURCES_DIALOG);
    return paths.length ? shellUi.importPaths(workspaceId, paths, collectionId) : [];
  },
  /** Link a folder: the chooser, then library.folder.link (main's watcher follows it). Null when cancelled. */
  linkFolder: async <T,>(workspaceId: string) => {
    const [path] = await shellUi.openDialog(LINK_FOLDER_DIALOG);
    return path ? (libraryAction("library.folder.link", { workspaceId, path }) as Promise<T>) : null;
  },
  zoteroPlugin: async (op?: UiActionParams["ui.zotero.plugin"]["op"]) =>
    (await run<"ui.zotero.plugin", { plugin: { file: string | null; install?: ZoteroInstall; error?: string } | null }>("ui.zotero.plugin", op ? { op } : {})).plugin,
  fileOpenIn: async (path: string, app?: string) =>
    (await run<"os.file.openWith", { menu: { apps: { id: string; title: string }[]; preferred: string } | null }>("os.file.openWith", { path, ...(app === undefined ? {} : { app }) })).menu ?? undefined,
  openPath: async (path: string) => void (await run("os.file.open", { path })),
  revealPath: async (path: string) => void (await run("os.file.reveal", { path })),
  /** A link, as the legacy open-url verb's payload: placement "split"/"here" beside fromViewId. */
  openUrl: ({ placement, fromViewId, ...link }: Omit<UiActionParams["os.url.open"], "windowId" | "placement"> & { placement?: string; fromViewId?: string }) =>
    run("os.url.open", { ...defined(link), ...(link.link ? { link: defined(link.link) } : {}), ...placementOf(placement, fromViewId) }),
  // The shell's remaining verbs (shared/actions-ui-verbs.ts), each answering what its verb answered.
  panelTab: (viewId: string, tab: string) => run("ui.panel.tab", { viewId, tab }),
  panelPopOut: (viewId: string) => run("ui.panel.popOut", { viewId }),
  panelClose: (viewId: string) => run("ui.panel.close", { viewId }),
  panelResize: (viewId: string, ratio: number, done?: boolean) => run("ui.panel.resize", { viewId, ratio, ...(done ? { done } : {}) }),
  webPanel: async (viewId: string, tab: string) => (await run<"ui.web.panel", { panel: string | false }>("ui.web.panel", { viewId, tab })).panel,
  webPage: (viewId: string, op: string, url?: string) => run("ui.web.page", defined({ viewId, op, url })),
  findPdfBanner: (viewId: string, op: string, url?: string, at?: { x: number; y: number }) => run("ui.web.findPdf", defined({ viewId, op, url, ...at })),
  splitPane: (viewId: string, edge?: "left" | "right") => run("ui.pane.split", defined({ viewId, edge })),
  closePane: (viewId: string) => run("ui.pane.close", { viewId }),
  /** A document tab, from the legacy open-document payload (placement "split"/"here" beside fromViewId). */
  openDocument: ({ placement, fromViewId, ...open }: Omit<UiActionParams["ui.document.open"], "windowId" | "placement"> & { placement?: unknown; fromViewId?: unknown }) =>
    run("ui.document.open", { ...defined(open), ...placementOf(placement, fromViewId) }),
  chooseDocument: () => run("ui.document.choose", {}),
  saveDocument: <T,>(viewId: string, saveAs?: boolean) => run<"ui.document.save", T>("ui.document.save", defined({ viewId, saveAs })),
  autosaveDocument: <T,>(viewId: string, force?: boolean) => run<"ui.document.autosave", T>("ui.document.autosave", defined({ viewId, force })),
  documentRecovery: <T,>(viewId: string, request: { action?: "discard" | "restore"; id?: string } = {}) => run<"ui.document.recovery", T>("ui.document.recovery", defined({ viewId, ...request })),
  printDocument: <T,>(request: Omit<UiActionParams["ui.document.print"], "windowId">) => run<"ui.document.print", T>("ui.document.print", defined(request)),
  exportDocument: (viewId: string, format?: string) => run("ui.document.export", defined({ viewId, format })),
  startShow: (request: Omit<UiActionParams["ui.slideShow.start"], "windowId">) => run("ui.slideShow.start", defined(request)),
  linkProjectFolder: (workspaceId: string, projectId: string) => run("ui.project.linkFolder", { workspaceId, projectId }),
  addWorkspaceFiles: <T,>(request: Omit<UiActionParams["ui.workspace.addFiles"], "windowId">) => run<"ui.workspace.addFiles", T>("ui.workspace.addFiles", defined(request)),
  clipboardFiles: () => run<"ui.clipboard.readFiles", { files: string[]; text: string }>("ui.clipboard.readFiles", {}),
  copyFiles: (paths: string[]) => run("ui.clipboard.writeFiles", { paths }),
  renameFile: async (workspaceId: string, path: string, name: string) => (await run<"ui.file.rename", { path: string }>("ui.file.rename", { workspaceId, path, name })).path,
  duplicateFiles: async (workspaceId: string, paths: string[]) => (await run<"ui.file.duplicate", { paths: string[] }>("ui.file.duplicate", { workspaceId, paths })).paths,
  trashFiles: async (workspaceId: string, paths: string[]) => (await run<"ui.file.trash", { paths: string[] }>("ui.file.trash", { workspaceId, paths })).paths,
  shareInfo: async <T,>(viewId: string) => (await run<"ui.share.info", { info: T | null }>("ui.share.info", { viewId })).info,
  shareSheet: <T,>(request: Omit<UiActionParams["os.share.show"], "windowId">) => run<"os.share.show", T>("os.share.show", defined(request)),
  shareSave: <T,>(request: Omit<UiActionParams["ui.share.save"], "windowId">) => run<"ui.share.save", T>("ui.share.save", defined(request)),
  sharePrint: <T,>(path: string, title?: string) => run<"ui.share.print", T>("ui.share.print", defined({ path, title })),
  shareOfficeExport: <T,>(request: Omit<UiActionParams["ui.share.officeExport"], "windowId">) => run<"ui.share.officeExport", T>("ui.share.officeExport", defined(request)),
  fullScreen: async () => (await run<"ui.window.fullScreen", { fullScreen: boolean }>("ui.window.fullScreen", {})).fullScreen,
  splitRight: (tabId?: string) => run("ui.tab.split", { direction: "right", ...(tabId ? { tabId } : {}) }),
};
