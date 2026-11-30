/** The shell's content verbs as explicit ui.* catalogue calls from this window's own views. */
import { bridge, type ZoteroInstall } from "./library-api";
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
export function contentParams(payload: Record<string, unknown>): Omit<UiActionParams["ui.content.open"], "windowId"> {
  const { workspaceId, placement, fromViewId, ...given } = payload;
  // Omitted fields stay omitted; an empty project is no project (main's content keys treat both alike).
  const content = Object.fromEntries(Object.entries(given).filter(([key, value]) => value !== undefined && !(key === "projectId" && value === "")));
  return {
    ...(typeof workspaceId === "string" && workspaceId ? { workspaceId } : {}),
    content: content as unknown as UiShellContent,
    ...placementOf(placement, fromViewId),
  };
}
export const shellUi = {
  openContent: (payload: Record<string, unknown>) => run("ui.content.open", contentParams(payload)),
  openSource: ({ placement, fromViewId, ...source }: Omit<UiActionParams["ui.source.open"], "windowId" | "placement"> & { placement?: string; fromViewId?: string }) =>
    run("ui.source.open", { ...(Object.fromEntries(Object.entries(source).filter(([, value]) => value !== undefined)) as typeof source), ...placementOf(placement, fromViewId) }),
  title: (viewId: string, title: string) => run("ui.pane.title", { viewId, title }),
  sidebarWidth: (width: number | null) => run("ui.sidebar.width", { width }),
  inspectorWidth: (width: number) => run("ui.inspector.width", { width }),
  openOverlay: (overlayId: string) => run<"ui.overlay.open", { frames: unknown[] }>("ui.overlay.open", { overlayId }),
  closeOverlay: (overlayId: string) => run("ui.overlay.close", { overlayId }),
  focus: (target: "shell" | "content") => run("ui.window.focus", { target }),
  /** Shows a pane without moving keyboard focus into it (the legacy "focus" verb). */
  show: (viewId: string) => run("ui.pane.show", { viewId }),
  switchWorkspace: (workspaceId: string, newWindow: boolean) => run("ui.workspace.switch", { workspaceId, newWindow }),
  quickCapture: () => run("ui.capture.open", {}),
  tabSwitcher: (op: UiActionParams["ui.tabSwitcher"]["op"], args: { tabId?: string; index?: number } = {}) => run("ui.tabSwitcher", { op, ...defined(args) }),
  openHome: () => run("ui.home.open", {}),
  openRecordFile: (workspaceId: string | undefined, recordId: string) => run("ui.record.openFile", { ...(workspaceId ? { workspaceId } : {}), recordId }),
  takeNoteAppends: async (sourceId: string) => (await run<"ui.note.takeAppends", { appends: { text: string; page: number; color?: string }[] }>("ui.note.takeAppends", { sourceId })).appends,
  paneState: (state: Omit<UiActionParams["ui.pane.state"], "windowId">) => run("ui.pane.state", defined(state)),
  paneSaved: (viewId: string, recordId: string) => run("ui.pane.saved", { viewId, recordId }),
  searchPreview: (preview: Omit<UiActionParams["ui.search.preview"], "windowId">) => run("ui.search.preview", defined(preview)),
  readerFocus: (target: Omit<UiActionParams["ui.reader.focus"], "windowId">) => run("ui.reader.focus", defined(target)),
  runCommand: (viewId: string, commandId: string) => run("ui.command.run", { viewId, commandId }),
  // Dialogs and other apps, over this window. Each answers what its legacy IPC answered.
  addFiles: async (workspaceId: string, collectionId?: string | null) =>
    (await run<"ui.files.add", { sources: unknown[] }>("ui.files.add", { workspaceId, ...(collectionId ? { collectionId } : {}) })).sources,
  importPaths: async (workspaceId: string, paths: string[], collectionId?: string | null) =>
    (await run<"ui.paths.import", { sources: unknown[] }>("ui.paths.import", { workspaceId, paths, ...(collectionId ? { collectionId } : {}) })).sources,
  choosePath: async (request: Omit<UiActionParams["ui.path.choose"], "windowId">) => (await run<"ui.path.choose", { path: string | null }>("ui.path.choose", defined(request))).path,
  choosePaths: async (request: Omit<UiActionParams["ui.paths.choose"], "windowId">) => (await run<"ui.paths.choose", { paths: string[] }>("ui.paths.choose", defined(request))).paths,
  zoteroPlugin: async (op?: UiActionParams["ui.zotero.plugin"]["op"]) =>
    (await run<"ui.zotero.plugin", { plugin: { file: string | null; install?: ZoteroInstall; error?: string } | null }>("ui.zotero.plugin", op ? { op } : {})).plugin,
  fileOpenIn: async (path: string, application?: string) =>
    (await run<"ui.file.openIn", { menu: { apps: { id: string; title: string }[]; preferred: string } | null }>("ui.file.openIn", { path, ...(application === undefined ? {} : { application }) })).menu ?? undefined,
  openPath: async (path: string) => void (await run("ui.file.open", { path })),
  revealPath: async (path: string) => void (await run("ui.file.reveal", { path })),
  linkFolder: async <T,>(workspaceId: string) => (await run<"ui.folder.link", { folder: T | null }>("ui.folder.link", { workspaceId })).folder,
  /** A link, as the legacy open-url verb's payload: placement "split"/"here" beside fromViewId. */
  openUrl: ({ placement, fromViewId, ...link }: Omit<UiActionParams["ui.url.open"], "windowId" | "placement"> & { placement?: string; fromViewId?: string }) =>
    run("ui.url.open", { ...defined(link), ...(link.pdfFor ? { pdfFor: defined(link.pdfFor) } : {}), ...placementOf(placement, fromViewId) }),
};
