import { fileRequest } from "./file-transport";
import { FileOpenIn } from "./file-open-in";
import { helpMenu, menuCommands, projectCommandMenus, type MenuCommand } from "./command-menu";
import { menubarEntries, menubarTemplate, menubarTree, TITLED, type MenubarEntry, type MenubarHost } from "./menubar";
import { testMode, testWindowOptions } from "./test-mode";
import { routeDatabaseHistory } from "./database-edit-menu";
import { startupMark } from "./startup-marks";
import { KeyTray, trayBitmap, type TrayFrame } from "./tray";
import { TrayPanel } from "./tray-panel";
import {
  app,
  BrowserWindow,
  WebContentsView,
  webContents,
  ipcMain,
  dialog,
  Menu,
  screen,
  session,
  shell as systemShell,
  clipboard,
  nativeImage,
  Tray,
  globalShortcut,
  nativeTheme,
  type MenuItemConstructorOptions,
} from "electron";
import { existsSync } from "node:fs";
import { join, resolve, basename, dirname } from "node:path";
import { randomUUID } from "node:crypto";
import { access, copyFile, mkdtemp, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import type { AiHostSeam } from "../../../../../../plugins/org.key.ai/main/plugin";
import { secrets as secretStore } from "./services/setup";
import { kernel, type KernelClient } from "./kernel/client";
import type { EventBus } from "./kernel/bus";
import type { NativePluginStates } from "./kernel/native-plugins";
import { registerKernelIpc } from "./kernel/ipc";
import { isLockedDownSession } from "./plugin-runtime/sandbox";
import { registerThemeIpc, type ThemeService } from "./themes";
import { appInfo, type AppSettingsStore } from "./app-settings";
import { SpellingService, spellingEnv } from "./spelling";
import { DEFAULT_SPELLING } from "../shared/spelling";
import { NATIVE_ACCELERATORS } from "../shared/command-keys";
import { dismissOnBlur, dismissOnMove, relayDismiss } from "./dismiss-relay";
import { WebSearch } from "./web-search";
import { publicSettings, type KeyedServices } from "./services";
import { onWebProvidersChanged, pushHostKeys, startKeyedServices } from "./services/setup";
import type { FindAllResult, Registry, WorkspaceInfo } from "./workspaces";
import { addIdentifier, type AddDeps } from "./add-identifier";
import type { KernelEarly, KernelServices, ShellEntry, ShellHooks } from "./kernel-services";
import type { ActionCatalogueService } from "./actions";
import type { MainPlugins } from "./app-plugins";
import { requireWorkspaceActionOwner } from "./actions-workspace";
import { registerActionIpc } from "./actions-ipc";
import { RendererActionRouter, registerRendererActionReplies, rendererActionTarget } from "./actions-routing";
import { UiActions, type UiWindowHost } from "./actions-ui";
import type { OsOpenDialog, OsSaveDialog } from "../shared/actions-os";
import { ActionRunError, unwrapActionReply } from "../shared/actions";
import { savedTabItem } from "./saved-tabs";
import { paneHistoryEntry as paneEntry, stepPaneHistory } from "./actions-pane-history";
import { groupLayoutActions } from "./actions-group-layout";
import { tabLayoutActions } from "./actions-tab-layout";
import { requireUiOpenTarget, uiWindowSnapshot } from "./actions-shell";
import { isDocumentPath, isPresentationPath, officeKind, type OfficeKind } from "../shared/document-kinds";
import type { OfficeAppServices, OfficeMain } from "../../../../../../plugins/org.key.office/main/api";
import { registerSchedulerActivity } from "./scheduler-activity";
import { rendererUsage } from "./plugin-runtime/worker-usage";
import { coldViewers, databaseResidencies, databaseResidencyAction, DatabaseResidencyController, ViewerResidencyReporter } from "./viewer-residency";
import { databaseRowReveal } from "./database-row-reveal";
import type { AutosaveResult, DocumentView } from "../../../../../../plugins/org.key.office/main/document-files";
import type { LibraryAppServices, LibraryMain } from "../../../../../../plugins/org.key.library/main/api";
import { OpenFileQueue, clipboardFilePaths, filePathsPlist } from "./finder-files";
import { printPdf } from "./document-print";
import { shareFileName } from "./share";
import { nativeServices } from "./native-services";
import { Launcher, launcherEnabled, moveFolder } from "./launcher";
import { notify, serveNotices, isTestRun } from "./app-notices";
import { serveStatusItems } from "./status-items";
import { STATUS_BAR_HEIGHT } from "../shared/status-items";
import { routeEmbeddedMedia, serveNoteMedia } from "./note-media";
import type { startPluginHost } from "./plugin-runtime/ipc";
import { deliverDeepLinks, listenForDeepLinks } from "./deep-links";
import { citationTarget } from "./citation-deep-links";
import { BrowserService, creatingPage } from "./browser/pages";
import { browserSession, clearBrowsingData } from "./browser/profile";
import { createWebTab, type WebTabState } from "./browser/tab";
import { SignInService, type SignInOp } from "./browser/sign-in";
import { properUrlOf, ProxyService, withLibraryAccess, type ProxyOp } from "./browser/proxy-service";
import { proxyForHost, toProxy } from "./browser/proxies";
import type { BrowserAccessSeam } from "./browser/access-seam";
import type { AccessRouteSeam } from "../../../../../../plugins/org.key.access/main/api";
import type { ReadingEventsSeam } from "../../../../../../plugins/org.key.reading/main/api";
import { BrowserContributions, capabilityPhrase, contributionsApi, type BrowserManifest } from "./plugin-runtime/browser-contributions";
import { BROWSER_EXTENSION_SEAM, type BrowserExtensionHost } from "../shared/browser-extension";
import type { BridgeConnection, PersonNeeded } from "../../../../../../plugins/org.key.browser-bridge/main/api";
import { simulateNetwork } from "./browser/network";
import { importProxies } from "./browser/proxy-import";
import { PageActions } from "./browser/page-actions";
import { citeInOverleaf, overleafProject, type CiteItem } from "./browser/overleaf-cite";
import type { BridgeCitations } from "../../../../../../plugins/org.key.browser-bridge/main/api";
import { DEFAULT_MAX_BYTES, DEFAULT_TTL, TempPdfs, isPdfFile, type TempPdf } from "./browser/temp-pdfs";
import { hostLabel, pdfTitle, safeFileName, systemUrl, webUrl } from "./browser/urls";
import { FIND_PDF_BANNER_HEIGHT, webPageRect } from "../shared/browser-layout";
import type { FindPdfAppServices, FindPdfBanner, FindPdfPagesService, ReaderFilesService } from "../../../../../../plugins/org.key.pdf/main/api";
import type { SearchMain } from "../../../../../../plugins/org.key.search/main/api";
import type { WebAppServices, WebPages } from "../../../../../../plugins/org.key.web/main/api";
import { pointAtPdf, showPdfPointer } from "./browser/pdf-pointer";
import { watchPowerState } from "./power-state";
import { TabSwitcher } from "./tab-switcher";
import { switcherOrder, touchMru } from "../shared/tab-switcher";
import { readSavedTabs, WindowStateStore, type SavedGroup, type SavedTab, type SavedTabs, type SavedView, type SavedWindow, type WindowState } from "./window-state";
import {
  activateWorkspaceTab,
  activeGroup,
  activeWorkspaceTab,
  addGroupWithTab,
  addWorkspaceTab,
  newTabIndex,
  allTabs,
  closeWorkspaceTab,
  emptyTabsState,
  equalizeGroups,
  findTab,
  findViewTab,
  focusGroup,
  groupBody,
  layoutGroups,
  layoutPanel,
  moveWorkspaceTab,
  neighbourGroup,
  newTabGroup,
  normalizeTabs,
  replaceWorkspaceView,
  shownTabs,
  singleWorkspaceTab,
  splitWorkspaceTab,
  tabsState,
  tabsToClose,
  addTagGroup,
  tagGroupTabs,
  tagWorkspaceTab,
  TAG_COLORS,
  ungroupTagGroup,
  updateTagGroup,
  withoutTag,
  MAX_GROUPS,
  PANEL_RATIO,
  placeSearchResultBeside,
  placeSearchResultTab,
  type GroupSide,
  type TabGroup,
  type WorkspaceTab,
  type WorkspaceTabsState,
} from "../shared/tab-model";
import { SAVED_HISTORY, isTabRef, tabHistory, tabRefKey, type TabHistoryEntry, type TabRef } from "../shared/tab-ref";
import { couldNot } from "../shared/plain-error";
import { userBusyBroadcaster } from "./user-busy";

type OwnedView = {
  id: string;
  title: string;
  /** "home" views are drawn by the shell's renderer; every other kind is a native view (see `nativeKinds`). */
  kind: "home" | "pdf" | "web";
  /** A browser tab's page: where it is and what its bar shows. */
  web?: WebTabState;
  /** A browser tab that is a workspace item (a linked web project, such as an Overleaf
   * project): it keeps the item's title, the sidebar shows its row as open, and opening the
   * item again comes back to this tab. */
  link?: { workspaceId: string; recordId: string };
  /** The title of the page a browser tab was opened from. */
  referrer?: string;
  /** The address of that page. */
  referrerUrl?: string;
  /** A browser tab on an article page: the library source it is (once looked up), and an add in progress. */
  articleState?: { key: string; sourceId?: string; busy?: boolean; possible?: boolean };
  /** Cite in an Overleaf project (browser/overleaf-cite.ts) is running. */
  overleafCiting?: boolean;
  /** A PDF opened from the browser: kept for a while in the browser's cache, not in a library.
   * `referrer` is the page that led to it. */
  temp?: { url: string; hash: string; referrer?: string };
  /** Find PDF sent this browser tab (or the tab that led to this PDF) for a library source
   * without a file: a PDF captured from it is attached to that source. */
  pdfFor?: { workspaceId: string; sourceId: string; title?: string };
  /** The banner over a Find PDF tab: what the publisher's page offers (plugins/org.key.pdf/main/find-pdf-pages.ts). */
  findPdf?: FindPdfBanner;
  /** Says once, when the reader opens, that this PDF was just added to (or found in) the library. */
  libraryNotice?: "added" | "exists" | "replaced" | "reloaded";
  /** A reader's details-and-notes panel: the source's page, docked beside it in the same tab. */
  panel?: { viewId: string; ratio: number; focused?: boolean; tab?: PanelTab };
  /** The panel's share when it was last open, so it comes back the same size. */
  panelRatio?: number;
  /** A Home tab opened by Split Right: what it opens takes its place. */
  launcher?: boolean;
  content?: {
    section: string;
    workspaceId?: string;
    projectId?: string;
    record?: any;
    rowReveal?: { rowId: string; token: string };
    noteId?: string;
    sourceId?: string;
    canvasId?: string;
    fileId?: string;
    folderId?: string;
    dir?: string;
    /** A person, venue or topic of the library's metadata graph. */
    entityId?: string;
    /** A plugin's contributed view in a tab (section "view"): its id and what it shows. */
    view?: string;
    key?: string;
    /** A document (section "document"): its file, none until an untitled one is saved. */
    path?: string;
    /** The document's id in the office host, once its editor opened it (renderer/office). */
    docId?: number;
    /** Which editor: "pptx" for a deck, else a Word document (untitled tabs have no path to say). */
    format?: OfficeKind;
    /** An untitled document: the template it starts from. */
    template?: string;
    /** A document Key named after its title at its first save (main/document-files.ts). */
    autoNamed?: boolean;
    /** A document reopened from a recovery copy (`doc.recoverable` id): its editor opens that. */
    recovered?: string;
    /** A new document a command made in the DOCX host (Labels, Envelopes, Merge, Compare into a
     *  new document), until its tab's editor shows it: its id there. */
    hostDoc?: number;
  };
  contentKey?: string;
  /** What this pane showed before a link was followed in place, and after going back. */
  back?: PaneEntry[];
  forward?: PaneEntry[];
  /** Counts links followed in place, so the renderer knows to show the pane afresh. */
  nav?: number;
  returnViewId?: string;
  searchPreviewOwner?: string;
  sharedSearchNavigation?: boolean;
  dirty?: boolean;
  /** A source page's site icon (`key-media://icons/…`), shown in its tab. */
  icon?: string;
  workspaceId?: string;
  source?: any;
  searchTarget?: any;
  /** Where the reader should go once it is ready: a page, and the annotation to light up. */
  pendingFocus?: { page?: number; annotationId?: string; text?: string };
  searchResults?: {
    id: string;
    documentHash: string;
    documentTitle?: string;
    workspaceId: string;
  }[];
  searchIndex?: number;
  viewState?: any;
  view?: WebContentsView;
  lastUsed: number;
  /** A document tab put away by the viewer residency policy (viewer-residency.ts). */
  suspended?: boolean;
  /** The window whose content view currently holds this view's native WebContentsView. */
  host?: ShellWindow;
};
/** One place in a tab's history: a DOM pane's content (followed in place), or, for any kind of
 *  view the tab showed before (S2), its reopen recipe (F9). */
type PaneEntry = Pick<OwnedView, "title" | "contentKey" | "content"> & { ref?: TabRef };
/** One window: one workspace, its own tabs, sidebar width and modal overlay. Every window
 * talks to the same registry, Rust hosts and view records, so a document is never open twice. */
type ShellWindow = {
  id: string;
  window: BrowserWindow;
  /** The library this window's sidebar, new items and title belong to. */
  workspaceId: string;
  state: WorkspaceTabsState;
  sidebarWidth: number;
  /** The inspector panel at the right edge, 0 while it is closed. */
  inspectorWidth?: number;
  /** Where the renderer's layout puts the editor groups (`ui.content.setFrame`); while set it
   * replaces the sidebar and inspector widths. */
  contentFrame?: { x: number; y: number; width: number; height: number; strip: number; inset: number; radius: number };
  /** The title band's height the traffic lights are centred in (40, or 32 for a compact one). */
  titleBar?: number;
  globalOverlay?: string;
  overlayCaptureSequence: number;
  overlayCaptureKey: string;
  /** Tab ids, most recently shown first (for Ctrl-Tab). */
  mru?: string[];
  closed?: boolean;
};
const shells = new Map<string, ShellWindow>();
let lastFocusedShell: ShellWindow | undefined;
let quitRequested = false;
function liveShells() {
  return [...shells.values()].filter((w) => !w.closed && !w.window.isDestroyed());
}
function shellBySender(sender: number) {
  return liveShells().find((w) => w.window.webContents.id === sender);
}
const rendererActionRouter = new RendererActionRouter(windowId => {
  const shell = liveShells().find(shell => shell.window.id === windowId);
  return shell && rendererActionTarget(shell.window);
});
/** What a reader's panel shows: the source's details and note, the PDF's references, a page's
 *  highlights, or the agent (org.key.agent's tab, drawn while that plugin is on). */
type PanelTab = "details" | "references" | "highlights" | "agent";
const panelTab = (value: unknown): PanelTab | undefined => (value === "details" || value === "references" || value === "highlights" || value === "agent" ? value : undefined);
/** The reader whose panel shows `viewId`, if it is a docked panel. */
function panelHost(viewId: string) {
  for (const v of views.values()) if (v.panel?.viewId === viewId) return v;
  return undefined;
}
/** The view whose tab holds `viewId`: itself, or the reader it is docked in. */
const tabViewId = (viewId: string) => panelHost(viewId)?.id ?? viewId;
function shellOfView(viewId: string) {
  const id = tabViewId(viewId);
  return liveShells().find((w) => findViewTab(w.state, id));
}
/** Every view a window holds: its tabs' views and their panels. */
function windowViewIds(w: ShellWindow) {
  return allTabs(w.state).flatMap((t) => withPanel(t.viewId));
}
const withPanel = (viewId: string) => {
  const panel = views.get(viewId)?.panel;
  return panel ? [viewId, panel.viewId] : [viewId];
};
/** What a window shows now: each group's tab, with its panel. */
function shownViewIds(w: ShellWindow) {
  return shownTabs(w.state).flatMap((t) => withPanel(t.viewId));
}
/** The view with keyboard focus: the focused group's tab, or its panel. */
function activeViewId(w: ShellWindow) {
  const tab = activeWorkspaceTab(w.state);
  const panel = tab && views.get(tab.viewId)?.panel;
  return panel?.focused ? panel.viewId : tab?.viewId;
}
/** The window a menu command or new document should go to. */
function focusedShell(): ShellWindow {
  const focused = BrowserWindow.getFocusedWindow();
  return (
    liveShells().find((w) => w.window === focused) ??
    (lastFocusedShell && !lastFocusedShell.closed && !lastFocusedShell.window.isDestroyed() ? lastFocusedShell : undefined) ??
    liveShells()[0]
  );
}
let registry: Registry;
const databaseResidency = new DatabaseResidencyController(databaseResidencyAction((name, params) => actionCatalogue.run(name, params)));
function syncDatabaseResidency() {
  if (!registry || !actionCatalogue) return;
  const shown = new Set(liveShells().flatMap(shell => shownViewIds(shell)));
  const viewers = residentViewers();
  databaseResidency.update(databaseResidencies(viewers, shown));
  viewerResidency.update(viewers, shown);
}
/** PDF readers' and document tabs' residency, reported to the kernel's ledger (viewer-residency.ts). */
const viewerResidency = new ViewerResidencyReporter((reports) => kernelClient?.scheduler.report(reports));
function residentViewers() {
  return [...views.values()].flatMap(view => {
    const content = view.content;
    const record = content?.record;
    const database = content?.section === "record" && content.workspaceId && record?.kind === "database" && record?.properties?.table === true && record.id
      ? { workspaceId: content.workspaceId, id: String(record.id) } : undefined;
    const plugin = view.kind === "pdf" ? "org.key.pdf" : content?.section === "document" ? "org.key.office" : undefined;
    return (view.kind === "pdf" && view.view) || content?.section === "document" || database
      ? [{ id: view.id, lastUsed: view.lastUsed, database, plugin }] : [];
  });
}
let actionCatalogue: ActionCatalogueService;
/** Main-process app plugins and main's event bus: the kernel's (main/index.ts), lent at the
 *  shell's early part. */
let appPlugins: MainPlugins;
let bus: EventBus;
let nativePlugins: NativePluginStates | undefined;
/** The kernel's process client and plugin themes, lent at the shell's start. */
let kernelClient: KernelClient | undefined;
let themes: ThemeService;
/** Office's main half (plugins/org.key.office/main) while it is on: the document engine, the
 *  office actions, documents' files and slide shows. Turned off, documents stay on disk and in the
 *  library, their tabs keep their place and say so, and what asks for the engine is told. */
const office = () => appPlugins.service<OfficeMain>("org.key.office.main");
/** The library's main half (plugins/org.key.library/main) while it is on: downloading a PDF into
 *  it, documents brought into a workspace, the sidebar's Duplicate and Rename. */
const libraryMain = () => {
  const library = appPlugins.service<LibraryMain>("org.key.library.main");
  if (!library) throw Error("The library is turned off. Turn it on in Settings › Plugins.");
  return library;
};
const OFFICE_OFF = "Office is turned off in Settings › Plugins.";
/** Save / Save As for a plugin's tab; a document tab whose plugin is off says so, as before the move. */
async function saveTabContent(w: ShellWindow, view: OwnedView, saveAs: boolean) {
  const handler = appPlugins.contentHandler(view.content?.section);
  if (handler?.save) return handler.save(w, view.id, saveAs);
  if (view.content?.section === "document")
    await dialog.showMessageBox(w.window, { type: "warning", message: `“${view.title}” could not be saved`, detail: OFFICE_OFF });
}
function needOffice(): OfficeMain {
  const on = office();
  if (!on) throw Error(OFFICE_OFF);
  return on;
}
/** The document engine (key-office-host): off, it is not there and has nothing open. */
const officeHost = {
  available: () => office()?.host.available() ?? false,
  running: () => office()?.host.running() ?? false,
  isOpen: (doc: number) => office()?.host.isOpen(doc) ?? false,
  recoverable: async () => (await office()?.host.recoverable()) ?? [],
  closeDocument: (doc: number) => office()?.host.closeDocument(doc),
  thumbnail: (path: string, edge: number) => needOffice().host.thumbnail(path, edge),
  save: (doc: number, path?: string) => needOffice().host.save(doc, path),
  invoke: (command: string, args: Record<string, unknown> = {}) => needOffice().host.invoke(command, args),
  /** A document page's port: none while Office is off (its tab shows Turn on Office). */
  connect: (contents: Electron.WebContents) => office()?.host.connect(contents),
};
/** The office actions (office-actions.ts): none while Office is off. The kernel's, lent at the
 *  shell's start. */
let officeActions: KernelServices["officeActions"];
/** Documents' files: autosave, another app's changes, new documents' place (document-files.ts).
 *  Off, there is nothing of a document's in memory to save. */
const documents = {
  opened: async (view: DocumentView) => office()?.documents.opened(view),
  closed: (viewId: string) => office()?.documents.closed(viewId),
  closing: async (view: DocumentView): Promise<AutosaveResult> => (await office()?.documents.closing(view)) ?? { saved: false, reason: "closed" },
  autosave: async (view: DocumentView, force = false): Promise<AutosaveResult> => (await office()?.documents.autosave(view, force)) ?? { saved: false, reason: "closed" },
  savedAs: async (view: DocumentView) => office()?.documents.savedAs(view),
};
/** The workspaces window (main/launcher.ts); with it on, closing the last workspace window shows it. */
let launcher: Launcher | undefined;
const launcherMode = launcherEnabled();
let appSettings: AppSettingsStore;
/** Spelling & AutoCorrect for every editor (main/spelling.ts). */
let spelling: SpellingService | undefined;
const views = new Map<string, OwnedView>();
const readerCalls = new Map<number, Set<Promise<unknown>>>();
const readerReleases = new Map<string, Promise<void>>();
function disposePdf(record: OwnedView) {
  readerFiles()?.forget(record.id);
  appPlugins.service<ReadingEventsSeam>("org.key.reading.events")?.forget(record.id);
  const view = record.view;
  if (!view) return;
  const calls = [...(readerCalls.get(view.webContents.id) ?? [])];
  readerCalls.delete(view.webContents.id);
  if (record.host && !record.host.window.isDestroyed()) record.host.window.contentView.removeChildView(view);
  record.host = undefined;
  view.webContents.close();
  record.view = undefined;
  const previous = readerReleases.get(record.id);
  const release = (async () => {
    await previous;
    await Promise.allSettled(calls);
    await Promise.allSettled([
      registry.invoke(
        "release_disposable_document",
        { id: record.source.hash },
        record.workspaceId,
      ),
      registry.invoke(
        "native_close",
        { id: record.source.hash },
        record.workspaceId,
      ),
    ]);
  })();
  readerReleases.set(record.id, release);
  void release.finally(() => {
    if (readerReleases.get(record.id) === release)
      readerReleases.delete(record.id);
  });
}
type SearchResultRef = {
  id: string;
  documentHash: string;
  documentTitle?: string;
  workspaceId: string;
  page: number;
};
type SearchPreviewSession = {
  sourceViewId: string;
  previewViewId?: string;
  hits: SearchResultRef[];
  index: number;
  query: string;
  busy: boolean;
  error?: string;
  sequence: number;
  dismissed: boolean;
  /** Results show beside the search in its tab (the search tab), not in a tab of their own. */
  beside?: boolean;
};
const searchPreviews = new Map<string, SearchPreviewSession>();
// The search bar belongs to the tab showing a result (results open in their own tab).
function activeSearchPreview(w: ShellWindow) {
  const shown = new Set(shownTabs(w.state).map((t) => t.viewId));
  return [...searchPreviews.values()].find(
    (session) =>
      !session.dismissed &&
      (session.previewViewId && shown.has(session.previewViewId)
        ? true
        : (session.busy || Boolean(session.error)) && shown.has(session.sourceViewId)),
  );
}
function searchPreviewSnapshot(w: ShellWindow) {
  const session = activeSearchPreview(w);
  if (!session) return undefined;
  return {
    sourceViewId: session.sourceViewId,
    previewViewId: session.previewViewId,
    index: session.index,
    total: session.hits.length,
    query: session.query,
    busy: session.busy,
    error: session.error,
    hit: session.hits[session.index],
  };
}
async function showSearchPreview(session: SearchPreviewSession, index: number) {
  const hit = session.hits[index];
  const w = shellOfView(session.sourceViewId);
  if (!hit || !w || !views.has(session.sourceViewId)) return;
  const sequence = ++session.sequence;
  session.busy = true;
  session.error = undefined;
  session.dismissed = false;
  layout(w);
  try {
    const cachedSource = views.get(
      `pdf:${hit.workspaceId}:${hit.documentHash}`,
    )?.source;
    const [info, target] = await Promise.all([
      cachedSource
        ? Promise.resolve(cachedSource)
        : registry.invoke(
            "library_source_info",
            { hash: hit.documentHash },
            hit.workspaceId,
          ),
      registry.invoke("resolve_search_target", { id: hit.id }, hit.workspaceId),
    ]);
    if (
      session.sequence !== sequence ||
      session.dismissed ||
      !views.has(session.sourceViewId)
    )
      return;
    // Only follow through while the user is still on the results or on the result's tab.
    const current = shownTabs(w.state).map((t) => t.viewId);
    if (!current.includes(session.sourceViewId) && !current.includes(session.previewViewId ?? "")) {
      session.busy = false;
      session.dismissed = true;
      return;
    }
    const id = `pdf:${hit.workspaceId}:${hit.documentHash}`;
    let preview = views.get(id);
    if (!preview) {
      preview = {
        id,
        kind: "pdf",
        title: hit.documentTitle || (info as any).title,
        workspaceId: hit.workspaceId,
        source: info,
        lastUsed: Date.now(),
        searchPreviewOwner: session.sourceViewId,
      };
      views.set(id, preview);
    }
    const old = views.get(session.previewViewId || "");
    const replaceable =
      old?.searchPreviewOwner === session.sourceViewId ? old.id : undefined;
    w.state = (session.beside ? placeSearchResultBeside : placeSearchResultTab)(w.state, session.sourceViewId, id, replaceable);
    if (
      old &&
      old.id !== id &&
      replaceable &&
      !liveShells().some((s) => findViewTab(s.state, old.id))
    ) {
      disposePdf(old);
      views.delete(old.id);
    }
    preview.searchTarget = target;
    preview.returnViewId = session.sourceViewId;
    preview.sharedSearchNavigation = true;
    preview.searchResults = session.hits;
    preview.searchIndex = index;
    session.hits[index] = {
      ...hit,
      documentTitle: preview.title,
      page: (target as any).page,
    };
    session.previewViewId = id;
    session.index = index;
    session.busy = false;
    preview.view?.webContents.send("search-target", target);
    preview.view?.webContents.send("search-navigation", {
      index,
      total: session.hits.length,
      shared: true,
      query: session.query,
    });
    layout(w);
  } catch (e) {
    if (session.sequence !== sequence) return;
    session.busy = false;
    session.error = String(e);
    layout(w);
  }
}
function dismissSearchPreview(sourceViewId: string) {
  const session = searchPreviews.get(sourceViewId);
  if (!session) return;
  session.dismissed = true;
  session.busy = false;
  ++session.sequence;
  const preview = views.get(session.previewViewId || "");
  if (preview) {
    preview.searchTarget = undefined;
    preview.searchPreviewOwner = undefined;
    preview.view?.webContents.send("search-target", undefined);
  }
  const w = shellOfView(sourceViewId);
  if (w) layout(w);
}
const preload = join(__dirname, "../preload/index.js");
let pluginHost: ReturnType<typeof startPluginHost> | undefined;
const renderer = join(__dirname, "../renderer");
/** The icon kind a view's tab shows. */
function viewKind(v: OwnedView | undefined) {
  const section = v?.content?.section;
  if (section === "record") return v?.content?.record?.kind || "page";
  if (!v?.contentKey) return v?.kind;
  if (section === "sources") return "library";
  if (section === "note" || section === "canvas" || section === "search" || section === "inbox") return section;
  if (section === "databases") return "database";
  if (section === "review") return "review";
  if (section === "document") return formatOf(v?.content) === "pptx" ? "presentation" : "document";
  if (section === "webpage") return "web";
  if (section === "source" || section === "file" || ENTITY_SECTIONS.includes(section ?? "")) return "page";
  return "records";
}
function viewSummary(id: string) {
  const v = views.get(id);
  return {
    id,
    title: `${v?.title ?? "Key"}${v?.dirty ? " •" : ""}`,
    workspaceId: v?.workspaceId,
    kind: viewKind(v),
    // A linked web project's tab names its workspace item, so the sidebar shows the row as open.
    content: v?.content ?? (v?.link ? { section: "weblink", workspaceId: v.link.workspaceId, record: { id: v.link.recordId } } : undefined),
    back: v?.back?.map((e) => e.title).slice(-3),
    forward: v?.forward?.at(-1)?.title,
    nav: v?.nav,
    favicon: v?.web?.favicon ?? v?.icon,
    web: v?.web && {
      // A page that came through a library proxy is shown by its own address.
      host: hostLabel(properUrlOf(v.web.url)),
      url: properUrlOf(v.web.url),
      proxy: proxyService?.barState(v.view?.webContents, v.web.url),
      signin: signInService?.barState(v.view?.webContents),
      loading: v.web.loading,
      canGoBack: v.web.canGoBack || !!v.back?.length,
      canGoForward: v.web.canGoForward || !!v.forward?.length,
      stalled: v.web.stalled || undefined,
      article: v.web.article && { title: v.web.article.title, doi: v.web.article.doi, inLibrary: !!v.articleState?.sourceId && !v.articleState.possible, possiblyInLibrary: !!v.articleState?.possible, busy: !!v.articleState?.busy },
      overleaf: overleafProject(v.web.url) ? { busy: !!v.overleafCiting } : undefined,
      findPdf: v.findPdf && { ...v.findPdf, proxy: v.findPdf.stage === "landed" ? proxyService?.proxyNameFor(v.web.url) : undefined },
    },
    temp: v?.temp ? true : undefined,
    suspended: v?.suspended,
  };
}
/** What the window's renderer draws: groups and their tabs (each tab shows one view, and a
 * reader may carry its panel). `tabs` lists every group's tabs, left to right. */
function snapshot(w: ShellWindow) {
  const state = w.state;
  return {
    windowId: w.id,
    actionWindowId: w.window.id,
    workspaceId: w.workspaceId,
    windowCount: liveShells().length,
    /** Which workspaces other windows show, for the switcher. */
    windows: liveShells().map((s) => ({ windowId: s.id, workspaceId: s.workspaceId })),
    searchPreview: searchPreviewSnapshot(w),
    groups: state.groups.map((g) => ({ id: g.id, size: g.size, activeTabId: g.activeTabId, tabIds: g.tabs.map((t) => t.id) })),
    activeGroupId: state.activeGroupId,
    tabs: state.groups.flatMap((g) =>
      g.tabs.map((t) => {
        const view = viewSummary(t.viewId);
        const panel = views.get(t.viewId)?.panel;
        return {
          id: t.id,
          groupId: g.id,
          pinned: Boolean(t.pinned),
          ...(t.groupTag ? { groupTag: t.groupTag } : {}),
          title: view.title,
          views: [view],
          ...(panel && views.has(panel.viewId) ? { panel: { ...viewSummary(panel.viewId), ratio: panel.ratio, tab: panel.tab ?? "details" } } : {}),
        };
      }),
    ),
    activeTabId: activeWorkspaceTab(state)?.id ?? null,
    activeViewId: activeViewId(w),
    /** S7: the window's tab groups, which tabs name by `groupTag`. */
    tagGroups: state.tagGroups ?? [],
  };
}
/** The shell's content verbs: one implementation for its legacy tab actions and the typed UI catalogue. */
async function openContentVerb(w: ShellWindow, p: any) {
  await withPlacement(p, () => openContent(w, p));
  // A note opened at a passage (renderer/note-reveal.ts).
  if (p.section === "note" && typeof p.reveal === "string" && p.reveal) emitTo(w, "note-reveal", { noteId: p.noteId, text: p.reveal.slice(0, 600) });
  // A review opened at a record and passage (a mirrored highlight on the source's page).
  if (p.section === "review" && typeof p.recordId === "string") emitTo(w, "review-reveal", { reviewId: p.entityId, recordId: p.recordId, stage: p.stage, page: p.page, quote: p.quote, markId: p.markId });
}
async function openSourcePageVerb(w: ShellWindow, p: any) {
  if (!p.workspaceId || !p.sourceId) throw Error("Choose a source");
  await withPlacement(p.read ? {} : p, () => openSourcePage(w, p));
}
function setContentTitle(w: ShellWindow, viewId: string, title: unknown, icon?: unknown, key?: unknown) {
  const view = views.get(viewId);
  if (!["note", "source", "webpage", "canvas", "view", ...ENTITY_SECTIONS].includes(view?.content?.section ?? "")) throw Error("Not a note, source or canvas page");
  // A plugin view's tab names what it now shows (a new agent thread once it exists), so it is
  // saved and reopened on it; content another tab already shows keeps its own owner.
  if (view!.content!.section === "view" && typeof key === "string" && key && key !== view!.content!.key) {
    const contentKeyNow = contentKey("view", view!.content!.workspaceId, undefined, `${view!.content!.view}:${key}`);
    if (![...views.values()].some((v) => v !== view && v.contentKey === contentKeyNow)) {
      view!.content!.key = key;
      view!.contentKey = contentKeyNow;
    }
  }
  view!.title = String(title || (view!.content!.section === "note" ? "Untitled note" : view!.content!.section === "canvas" ? "Untitled canvas" : "Untitled")).slice(0, 200);
  // A source's site icon, from the shared icon store only.
  if (icon === undefined || /^key-media:\/\/icons\/[0-9a-f]{64}(-64)?\.png(#(dark|light))?$/.test(String(icon))) view!.icon = icon as string | undefined;
  tabsChanged(w);
}
function setSidebarWidth(w: ShellWindow, width: unknown) {
  w.sidebarWidth = width !== null && Number.isFinite(Number(width)) ? Math.max(0, Math.min(360, Number(width))) : 240;
  placeViews(w);
}
function setContentFrame(w: ShellWindow, frame: NonNullable<ShellWindow["contentFrame"]> & { titleBar?: number }) {
  const n = (v: number, max: number) => Math.max(0, Math.min(max, Math.round(Number(v) || 0)));
  const band = frame.titleBar === undefined ? undefined : Math.max(24, Math.min(64, n(frame.titleBar, 64)));
  if (band !== undefined && band !== (w.titleBar ?? 40) && process.platform === "darwin" && !w.window.isDestroyed()) {
    w.titleBar = band;
    // The lights are 12pt tall: centred in the band (14 in Key's 40pt one).
    w.window.setWindowButtonPosition({ x: 16, y: Math.round((band - 12) / 2) });
  }
  w.contentFrame = { x: n(frame.x, 100000), y: n(frame.y, 100000), width: n(frame.width, 100000), height: n(frame.height, 100000), strip: n(frame.strip, 80), inset: n(frame.inset, 32), radius: n(frame.radius, 32) };
  placeViews(w);
}
function setInspectorWidth(w: ShellWindow, width: unknown) {
  w.inspectorWidth = Math.max(0, Math.min(480, Number(width) || 0));
  placeViews(w);
}
async function openOverlay(w: ShellWindow, id: string) {
  w.globalOverlay = id;
  w.overlayCaptureKey = "";
  const frames = await captureOverlayFrames(w);
  if (w.globalOverlay === id) {
    w.overlayCaptureKey = overlayKey(w);
    layout(w);
  }
  return { frames };
}
function closeOverlay(w: ShellWindow, id: unknown) {
  if (w.globalOverlay !== id) return;
  w.globalOverlay = undefined;
  w.overlayCaptureKey = "";
  ++w.overlayCaptureSequence;
  layout(w);
}
function focusWindowPart(w: ShellWindow, target: "shell" | "content") {
  if (target === "content") return focusShown(w);
  if (!w.window.isDestroyed()) w.window.webContents.focus();
}
/** The shell's own verbs, shared by its legacy tab actions and their ui.* catalogue actions. */
async function previewResult(w: ShellWindow, p: any) {
  const source = views.get(p.sourceViewId);
  if (!source?.content || !p.hit?.id || !p.hit?.documentHash)
    throw Error("Invalid search preview");
  const hitWorkspace =
    p.hit.workspaceId ?? p.source?.workspaceId ?? source.workspaceId;
  if (!hitWorkspace) throw Error("Choose a workspace");
  const all = (Array.isArray(p.results) ? p.results : []).map(
    (h: any) => ({
      id: h.id,
      documentHash: h.documentHash,
      documentTitle: h.documentTitle,
      workspaceId: h.workspaceId ?? hitWorkspace,
      page: h.page,
    }),
  );
  const selected = all.findIndex(
    (h: SearchResultRef) =>
      h.id === p.hit.id && h.workspaceId === hitWorkspace,
  );
  const start = selected >= 1000 ? selected - 500 : 0;
  const hits: SearchResultRef[] = all.slice(start, start + 1000);
  let index = hits.findIndex(
    (h) => h.id === p.hit.id && h.workspaceId === hitWorkspace,
  );
  if (index < 0) {
    hits.unshift({ ...p.hit, workspaceId: hitWorkspace });
    index = 0;
  }
  const previous = searchPreviews.get(source.id);
  if (previous) ++previous.sequence;
  const session: SearchPreviewSession = {
    sourceViewId: source.id,
    previewViewId: previous?.previewViewId,
    hits,
    index,
    query: String(p.query || ""),
    busy: false,
    sequence: 0,
    dismissed: false,
    beside: p.beside === true,
  };
  searchPreviews.set(source.id, session);
  await showSearchPreview(session, index);
}

async function contentSaved(w: ShellWindow, p: any) {
  const view = views.get(p.viewId);
  if (view?.content?.section !== "record")
    throw Error("Not a record view");
  const saved = await registry.invoke<any>(
    "workspace_record",
    { id: p.recordId },
    view.workspaceId,
  );
  if (!saved) throw Error("Saved item is missing");
  view.content.record = saved;
  view.contentKey = JSON.stringify([
    "record",
    view.workspaceId,
    saved.id,
  ]);
  view.title = saved.title;
  view.dirty = false;
  tabsChanged(w);
}

function contentState(w: ShellWindow, p: any) {
  const record = views.get(p.viewId);
  // A document's editor: its id in the DOCX host, whether it has unsaved changes,
  // and (while untitled) its title.
  if (record?.content?.section === "document") {
    const docId = Number.isSafeInteger(p.docId) ? Number(p.docId) : record.content.docId;
    const title = !record.content.path && typeof p.title === "string" && p.title ? p.title.slice(0, 200) : record.title;
    const changed = record.dirty !== Boolean(p.dirty) || record.title !== title;
    const opened = docId !== undefined && docId !== record.content.docId;
    Object.assign(record, { dirty: Boolean(p.dirty), title });
    record.content.docId = docId;
    // Its editor shows the document a command made: the tab's from now on.
    if (docId !== undefined && docId === record.content.hostDoc) delete record.content.hostDoc;
    if (changed) tabsChanged(w);
    if (opened) void documents.opened(record).catch(() => undefined);
    return;
  }
  if (record?.kind !== "home" || record.content?.section !== "record")
    return;
  const changed =
    record.title !== p.title || record.dirty !== Boolean(p.dirty);
  record.title = String(p.title || "Untitled");
  record.dirty = Boolean(p.dirty);
  if (p.recordId && record.content.record) {
    record.content.record.id = p.recordId;
    record.content.record.title = record.title;
  }
  if (p.recordId)
    record.contentKey = JSON.stringify([
      "record",
      record.workspaceId,
      p.recordId,
    ]);
  if (changed) tabsChanged(w);
}

function readerFocus(p: any) {
  const v = views.get(`pdf:${p.workspaceId}:${p.documentHash}`);
  if (v?.kind !== "pdf") throw Error("The PDF is not open");
  const target = {
    page: typeof p.page === "number" ? p.page : undefined,
    top: typeof p.top === "number" && Number.isFinite(p.top) ? p.top : undefined,
    annotationId: p.annotationId ? String(p.annotationId) : undefined,
    text: typeof p.text === "string" && p.text.trim() ? p.text.slice(0, 4000) : undefined,
  };
  queueReaderFocus(v, target);
}
/** Show in PDF's target, kept for a reader that is still loading. */
function queueReaderFocus(v: OwnedView, target: OwnedView["pendingFocus"] & { top?: number }) {
  v.pendingFocus = target;
  v.view?.webContents.send("reader-focus", target);
}

/** A command a pane registered, run in that pane when it belongs to `owner`. */
function runViewCommand(owner: ShellWindow, viewId: string, id: string) {
  const view = views.get(viewId);
  if (!view || shellOfView(viewId) !== owner || view.kind === "web" || !rendererCommands.get(view.view?.webContents.id ?? -1)?.some(spec => spec.id === id)) return;
  view.view?.webContents.send("registered-command", id);
}
function takeNoteAppends(sourceId: string) {
  const queued = pendingAppends.get(sourceId) ?? [];
  pendingAppends.delete(sourceId);
  return queued;
}

async function tabSwitcherOp(w: ShellWindow, p: { op?: unknown; tabId?: unknown; index?: unknown }) {
  if (p.op === "open") tabSwitcher.open(w);
  else if (p.op === "pick") tabSwitcher.pick(w, String(p.tabId));
  else if (p.op === "select") tabSwitcher.select(w, Number(p.index));
  else if (p.op === "close-tab") await tabSwitcher.closeTab(w, String(p.tabId));
  else tabSwitcher.cancel(w);
}

function openHome(w: ShellWindow) {
  const existing =
    allTabs(w.state).find((t) => views.get(t.viewId)?.content?.section === "home")?.viewId ??
    [...views.values()].find((v) => v.content?.section === "home" && shellOfView(v.id))?.id;
  if (existing) focus(existing); else home(w);
}

async function openRecordFile(w: ShellWindow, workspaceId: string | undefined, recordId: string) {
  const item: any = await registry.invoke("workspace_record", { id: recordId }, workspaceId);
  if (!item?.properties?.path) throw Error("No file is linked to this item");
  const tabs = officeTabs();
  if (isDocumentPath(String(item.properties.path)) && tabs?.available()) tabs.open(w, { path: String(item.properties.path), workspaceId });
  else await openInDefaultApp(String(item.properties.path));
}

/** Native OS services (os.*) over a window, shared by the os.* actions and the legacy preload. */
// The kernel builds each panel from the request and audits what was chosen (main/native-services.ts).
const openDialog = (w: ShellWindow, request: OsOpenDialog, decision?: number) => nativeServices().open(w.window, request, decision);
const saveDialog = (w: ShellWindow, request: OsSaveDialog, decision?: number) => nativeServices().save(w.window, request, decision);
/** Drag-out, notifications, mail and system services as actions (os.*): the kernel decided,
 *  builds and audits each; main draws what is window-bound (main/native-services.ts). */
async function osService(w: ShellWindow, action: string, request: Record<string, unknown>, decision?: number): Promise<unknown> {
  const services = nativeServices();
  switch (action) {
    case "os.drag.start":
      return services.run(action, request, { contents: w.window.webContents }, decision);
    case "os.notification.post":
      return services.run(action, request, { clicked: () => { if (!w.window.isDestroyed()) { w.window.show(); w.window.focus(); } } }, decision);
    case "os.notification.withdraw":
      return services.run(action, request, {}, decision);
    case "os.mail.compose":
      await services.mail(request, decision);
      return { composed: true };
    case "os.services.invoke": {
      if (!decision) throw Error("A system service runs only for an approved action");
      return kernel().os.service(decision, { service: String(request.service ?? ""), text: String(request.text ?? "") });
    }
  }
  throw Error(`No native service ${action}`);
}
// Files dropped or chosen, as library sources: library.import.files (its notification tells the windows).
const importPaths = (workspaceId: string, paths: unknown, collectionId: unknown) =>
  actionCatalogue.run<unknown[]>("library.import.files", { workspaceId, paths, collectionId: collectionId ?? null });
// os.files (plugins.md §2.11): the kernel opens and reveals files through NSWorkspace.
const openPath = (path: unknown) => kernel().os.open(String(path));
const revealPath = (path: unknown) => void kernel().os.reveal(String(path)).catch((error) => notify("error", `Couldn't show the file in Finder: ${error instanceof Error ? error.message : String(error)}`));
let fileOpenIn: FileOpenIn | undefined;
const openWith = (path: string, application?: string) => {
  if (!fileOpenIn) throw Error("Open in is not ready");
  return application === undefined ? fileOpenIn.menu(path) : fileOpenIn.open(path, application);
};
/** The shell's tab verbs for a window: the legacy key:tab-action handler and the typed ui.*
 *  actions (shared/actions-ui-verbs.ts) both run them here. Set once the shell is ready. */
let shellVerb: ((w: ShellWindow, action: string, p: any) => Promise<unknown>) | undefined;
const uiHosts = new WeakMap<ShellWindow, UiWindowHost>();
/** Catalogue actions use an explicit shell; legacy menus keep their existing focus paths. */
function uiHost(w: ShellWindow): UiWindowHost {
  let host = uiHosts.get(w);
  if (host) return host;
  host = {
    snapshot: () => uiWindowSnapshot(w.window.id, snapshot(w), w.window.isFocused()),
    open: async (groupId, workspaceId, content) => {
      const viewId = await openContent(w, { ...content, workspaceId }, { groupId });
      const found = findViewTab(w.state, viewId);
      if (!found) throw Error("The opened tab is no longer available");
      return { tabId: found.tab.id, viewId };
    },
    activate: tabId => { w.state = activateWorkspaceTab(w.state, tabId); layout(w); focusShown(w); },
    close: tabId => closeTab(w, tabId),
    move: (tabId, groupId, index) => shellTabLayout.move(w, tabId, groupId, index),
    split: (tabId, groupId, side) => shellTabLayout.split(w, tabId, groupId, side),
    splitRight: tabId => splitRight(w, tabId),
    reorder: (tabId, index) => shellTabLayout.reorder(w, tabId, index),
    pin: (tabId, pinned) => pinTab(w, tabId, pinned),
    tagTabs: (tabIds, groupTag, group) => tagTabs(w, tabIds, groupTag, group),
    tagGroupUpdate: (groupTag, patch) => tagGroupUpdate(w, groupTag, patch),
    tagGroupRemove: (groupTag, close) => tagGroupRemove(w, groupTag, close),
    tabRef: (tabId) => {
      const tab = findTab(w.state, tabId)?.tab;
      const ref = tab ? savedView(tab.viewId) : undefined;
      return { ref: ref && ref.type !== "home" ? (ref as unknown as Record<string, unknown>) : null, title: (tab && views.get(tab.viewId)?.title) ?? "" };
    },
    savedTabs: () => savedTabs(w) as unknown as Record<string, unknown>,
    restoreTabs: async (saved) => {
      const read = readSavedTabs(saved);
      if (!read) throw Error("These saved tabs cannot be read");
      await restoreTabs(w, read);
      layout(w);
    },
    groupFocus: (groupId, keyboard) => shellGroupLayout.focus(w, groupId, keyboard),
    groupResize: (sizes, done) => shellGroupLayout.resize(w, sizes, done),
    groupEqualize: () => shellGroupLayout.equalize(w),
    history: (viewId, step) => stepHistory(w, viewId, step),
    paneHistory: (viewId) => paneHistory(viewId),
    focus: viewId => { focus(viewId); focusShown(w); },
    openContent: async (workspaceId, content, placement) => {
      await openContentVerb(w, { ...content, ...(workspaceId ? { workspaceId } : {}), ...(placement ? { placement: placement.mode, fromViewId: placement.fromViewId } : {}) });
      layout(w);
    },
    openSource: async ({ placement, ...source }) => {
      await openSourcePageVerb(w, { ...source, ...(placement ? { placement: placement.mode, fromViewId: placement.fromViewId } : {}) });
    },
    setTitle: (viewId, title, icon, key) => setContentTitle(w, viewId, title, icon, key),
    sidebarWidth: width => setSidebarWidth(w, width),
    inspectorWidth: width => setInspectorWidth(w, width),
    contentFrame: frame => setContentFrame(w, frame),
    overlay: async (overlayId, open) => { if (open) return openOverlay(w, overlayId); closeOverlay(w, overlayId); },
    focusWindow: target => focusWindowPart(w, target),
    revealPdf: (viewId, anchor) => {
      const view = views.get(viewId);
      if (!view || view.kind !== "pdf" || shellOfView(viewId) !== w) throw Error("The PDF is no longer in this window");
      const { kind: _, ...target } = anchor;
      queueReaderFocus(view, target);
    },
    show: viewId => { focus(viewId); layout(w); },
    switchWorkspace: async (workspaceId, newWindow) => { await switchWorkspace(w, workspaceId, newWindow); layout(w); },
    quickCapture: () => quickCapture(),
    tabSwitcher: (op, tabId, index) => tabSwitcherOp(w, { op, tabId, index }),
    openHome: () => { openHome(w); layout(w); },
    openRecordFile: async (workspaceId, recordId) => { await openRecordFile(w, workspaceId, recordId); layout(w); },
    takeNoteAppends: sourceId => takeNoteAppends(sourceId),
    paneState: state => contentState(w, state),
    paneSaved: (viewId, recordId) => contentSaved(w, { viewId, recordId }),
    openSearch: text => emitTo(w, "search-open", text ?? ""),
    searchPreview: preview => previewResult(w, preview),
    readerFocus: target => readerFocus(target),
    runCommand: (viewId, commandId) => runViewCommand(w, viewId, commandId),
    verb: (verb, payload) => { if (!shellVerb) throw Error("The shell is not ready"); return shellVerb(w, verb, payload); },
    openDialog: (request, decision) => openDialog(w, request, decision),
    saveDialog: (request, decision) => saveDialog(w, request, decision),
    openPath: path => openPath(path),
    revealPath: path => revealPath(path),
    openWith: async (path, app) => openWith(path, app),
    zoteroPlugin: async op => {
      // org.key.zotero's main half provides it while the plugin is on.
      const zotero = appPlugins.service<{ plugin(op: unknown): Promise<unknown> }>("org.key.zotero.plugin");
      if (!zotero) throw Error("Zotero is turned off in Settings › Plugins");
      return zotero.plugin(op);
    },
    osService: (action, request, decision) => osService(w, action, request, decision),
  };
  uiHosts.set(w, host);
  return host;
}
/** Library readers open on a file their source no longer reads (a linked pair's shared file
 * replaced in the library or the review): each becomes a reader of the new file, from the top,
 * saying so. Which files moved is the review's answer (the typed action `review.reader.follow`). */
async function followSharedFiles(workspaceId: string) {
  const open = [...views.values()].filter((v) => v.kind === "pdf" && !v.temp && v.workspaceId === workspaceId);
  if (!open.length) return;
  const hashes = open.map((v) => v.source?.hash ?? v.id.split(":").at(-1)).filter((h): h is string => !!h);
  const moved = await actionCatalogue.run<Record<string, { sourceId: string; hash: string }>>("review.reader.follow", { workspaceId, hashes }).catch(() => ({}) as Record<string, { sourceId: string; hash: string }>);
  for (const v of open) {
    const old = v.source?.hash ?? v.id.split(":").at(-1) ?? "";
    const to = moved[old];
    const w = shellOfView(v.id);
    if (!to || !w) continue;
    const id = `pdf:${workspaceId}:${to.hash}`;
    if (views.has(id) && shellOfView(id)) continue;
    const info: any = await registry.invoke("library_source_info", { hash: to.hash }, workspaceId).catch(() => undefined);
    if (!info) continue;
    const record: OwnedView = { id, kind: "pdf", title: info.title || v.title, workspaceId, source: info, libraryNotice: "replaced", lastUsed: Date.now() };
    views.set(id, record);
    w.state = replaceWorkspaceView(w.state, v.id, id);
    disposePdf(v);
    views.delete(v.id);
    layout(w);
    tabsChanged(w);
  }
}
/** The files open library readers show, watched while they are open (R16). */
/** PDF's watch on the files open readers show (`org.key.pdf.readerFiles`), while PDF is on. */
const readerFiles = () => appPlugins.service<ReaderFilesService>("org.key.pdf.readerFiles");
/** R16: an open reader's file changed on disk. The source takes the new file (its new content
 * hash), its highlights are anchored again in it (`annotation.reanchor`), and the reader opens
 * it where it was, saying so. Bytes saved unchanged (a file touched) change nothing. */
async function readerFileChanged(id: string) {
  const v = views.get(id);
  if (v?.kind !== "pdf" || v.temp || !v.workspaceId) return;
  const workspaceId = v.workspaceId;
  const old = v.source?.hash ?? v.id.split(":").at(-1) ?? "";
  const refreshed = await registry
    .invoke<{ changed: boolean; hash: string; sourceId: string }>("library_source_refresh", { hash: old }, workspaceId)
    .catch(() => undefined);
  if (!refreshed?.changed) return;
  await actionCatalogue.run("annotation.reanchor", { workspaceId, sourceId: refreshed.sourceId }).catch(() => undefined);
  const current = views.get(id);
  const w = current && shellOfView(current.id);
  const next = `pdf:${workspaceId}:${refreshed.hash}`;
  if (!current || !w || (views.has(next) && shellOfView(next))) return;
  const info: any = await registry.invoke("library_source_info", { hash: refreshed.hash }, workspaceId).catch(() => undefined);
  if (!info || views.get(id) !== current) return;
  const record: OwnedView = { id: next, kind: "pdf", title: info.title || current.title, workspaceId, source: info, viewState: current.viewState, libraryNotice: "reloaded", lastUsed: Date.now() };
  views.set(next, record);
  w.state = replaceWorkspaceView(w.state, current.id, next);
  disposePdf(current);
  views.delete(current.id);
  layout(w);
  tabsChanged(w);
}
/** Library-wide events reach every window: a live event on the bus (app plugins hear it when
 *  it names a workspace). */
function emit(event: string, value?: unknown) {
  bus.emit(event, value);
}
function emitTo(w: ShellWindow, event: string, value?: unknown) {
  if (!w.window.isDestroyed()) w.window.webContents.send(event, value);
}
/** Library readers of a workspace whose source changed elsewhere (a title edited in the
 * library) take its new title and details. */
async function refreshReaderTitles(workspaceId: string) {
  for (const v of views.values()) {
    if (v.kind !== "pdf" || v.temp || v.workspaceId !== workspaceId) continue;
    const hash = v.source?.hash ?? v.id.split(":").at(-1);
    const info: any = await registry.invoke("library_source_info", { hash }, workspaceId).catch(() => undefined);
    if (!info || (info.title === v.title && info.title === v.source?.title)) continue;
    v.source = info;
    if (info.title) v.title = info.title;
    const w = shellOfView(v.id);
    if (w) tabsChanged(w);
  }
}
function tabsChanged(w: ShellWindow) {
  emitTo(w, "tabs-changed", snapshot(w));
  saveWindows();
}
function homeView(): OwnedView {
  const record: OwnedView = {
    id: randomUUID(),
    title: "Home",
    content: { section: "home" },
    kind: "home",
    lastUsed: Date.now(),
  };
  views.set(record.id, record);
  return record;
}
/** A Home tab in a group (the focused one by default). */
function home(w: ShellWindow = focusedShell(), groupId?: string) {
  w.state = addWorkspaceTab(w.state, singleWorkspaceTab(homeView().id), { groupId });
  layout(w);
}
/** Split Right: the tab moves into a new group to the right of its own. A group's only tab
 * stays, and the new group opens on a Home launcher instead (what it opens takes its place). */
const shellGroupLayout = groupLayoutActions<ShellWindow>({ layout, place: placeViews, changed: tabsChanged, focusShown });
const shellTabLayout = tabLayoutActions<ShellWindow>({
  layout, focusShown, changed: tabsChanged, home,
  launcher: () => { const record = homeView(); record.launcher = true; return record.id; },
});
function splitRight(w: ShellWindow, tabId = activeWorkspaceTab(w.state)?.id) {
  shellTabLayout.splitRight(w, tabId);
}
/** Moves the focused tab into the group on `side`; past the last group, into a new one. */
function moveToGroup(w: ShellWindow, side: GroupSide) {
  const tab = activeWorkspaceTab(w.state);
  const found = tab && findTab(w.state, tab.id);
  if (!found) return;
  const next = neighbourGroup(w.state, found.group.id, side);
  w.state = next ? moveWorkspaceTab(w.state, found.tab.id, next.id) : splitWorkspaceTab(w.state, found.tab.id, found.group.id, side);
  layout(w);
  focusShown(w);
}
/** Focus moves to the group on `side` of the focused one. */
function focusGroupBeside(w: ShellWindow, side: GroupSide) {
  const next = neighbourGroup(w.state, activeGroup(w.state).id, side);
  if (!next) return;
  w.state = focusGroup(w.state, next.id);
  layout(w);
  focusShown(w);
}
/** Keyboard focus follows the focused group: native views take it themselves, DOM views
 * are focused by the shell. */
function focusShown(w: ShellWindow) {
  const id = activeViewId(w);
  if (!id) return;
  const view = views.get(id)?.view;
  if (view) view.webContents.focus();
  else {
    w.window.webContents.focus();
    emitTo(w, "focus-pane", id);
  }
}
/** How a native tab kind makes its WebContentsView and lets it go. Kinds not listed ("home")
 * are drawn by the shell's renderer. A new kind adds itself to `OwnedView["kind"]`, registers
 * here, and opens as a tab of the focused group with `add(record, w)`. */
interface NativeKind {
  /** False while the kind's code is still loading: the view is created on the next layout. */
  ready?(): boolean;
  create(record: OwnedView): WebContentsView;
  /** Asked before the tab closes; false keeps it open. */
  canClose?(record: OwnedView): Promise<boolean>;
  /** Releases the view (and what stands behind it) for good; false keeps the tab. */
  dispose(record: OwnedView): Promise<boolean> | boolean;
}
const nativeKinds: Record<string, NativeKind> = {};
function registerNativeKind(kind: string, impl: NativeKind) {
  nativeKinds[kind] = impl;
}
registerNativeKind("pdf", {
  create(record) {
    const view = new WebContentsView({
      webPreferences: { preload, contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    const load = async () => {
      await readerReleases.get(record.id);
      if (record.view !== view || view.webContents.isDestroyed()) return;
      // While PDF is off the tab's page shows "PDF is turned off" from its first paint (org.key.pdf).
      const query: Record<string, string> = nativePlugins && !nativePlugins.isOn("org.key.pdf") ? { pdf: "off" } : {};
      if (process.env.ELECTRON_RENDERER_URL) await view.webContents.loadURL(`${process.env.ELECTRON_RENDERER_URL}/pdf.html${query.pdf ? "?pdf=off" : ""}`);
      else await view.webContents.loadFile(join(renderer, "pdf.html"), { query });
    };
    // `load` awaits first, so `record.view` is set by the time it checks it.
    void load().catch((error) => emit("operation-error", String(error)));
    return view;
  },
  dispose(record) {
    disposePdf(record);
    return true;
  },
});
// ── In-app browser: browser tabs, every web link in the app, PDFs found on the web ──
registerNativeKind("web", {
  create(record) {
    const web = record.web!;
    const tab = createWebTab(web.url, {
      changed(patch) {
        Object.assign(web, patch);
        if ((patch.title !== undefined || patch.url !== undefined) && !record.link) record.title = (web.title || hostLabel(web.url) || "New tab").slice(0, 200);
        const w = shellOfView(record.id);
        if (w) tabsChanged(w);
      },
      open(url, background) {
        const w = shellOfView(record.id) ?? focusedShell();
        const found = w && findViewTab(w.state, record.id);
        const from = { background, referrer: record.title, referrerUrl: webUrl(web.url), pdfFor: record.pdfFor };
        openLink(url, w, found ? { ...from, groupId: found.group.id, index: found.index + 1 } : from);
      },
      external: (url) => void systemShell.openExternal(url),
      window: () => record.host?.window,
      scanned: (scan) => {
        browserPages.scanned(record, scan);
        if (record.pdfFor && !scan.embeddedPdf) void findPdfLanded(record, scan.challenge);
      },
      inlinePdf: (url) => browserPages.inlinePdf(record, url),
    });
    // Library proxies apply to browser tabs (and only to them).
    proxyService?.attach(tab.webContents, () => {
      const w = shellOfView(record.id);
      if (w) tabsChanged(w);
    });
    signInService?.attach(tab.webContents, {
      changed: () => {
        const w = shellOfView(record.id);
        if (w) tabsChanged(w);
      },
      linked: !!record.link,
      initialUrl: web.url,
      openerUrl: record.referrerUrl,
      window: () => record.host?.window,
    });
    return tab;
  },
  dispose(record) {
    const view = record.view;
    if (view) {
      if (record.host && !record.host.window.isDestroyed()) record.host.window.contentView.removeChildView(view);
      if (!view.webContents.isDestroyed()) view.webContents.close();
    }
    record.host = undefined;
    record.view = undefined;
    return true;
  },
});
function webView(url: string, title?: string): OwnedView {
  return {
    id: randomUUID(),
    kind: "web",
    title: (title || hostLabel(url) || "New tab").slice(0, 200),
    lastUsed: Date.now(),
    web: { url, title: title ?? "", canGoBack: false, canGoForward: false, loading: true, committed: false },
  };
}
/** Search's main half (plugins/org.key.search/main) while it is on: reading a source again, the
 *  analysis options, a source's analysis and Re-run. Off, none of it happens. */
const searchMain = () => appPlugins.service<SearchMain>("org.key.search.main");
// ── Find PDF on a publisher's page: the banner over its tab (renderer FindPdfBanner) ──
/** Find PDF's pages (plugins/org.key.pdf/main) while PDF is on: what a publisher's page offers
 *  and its snapshot kept for the attempt. Off, a tab on such a page reads nothing in it. */
const findPdfPages = () => appPlugins.service<FindPdfPagesService>("org.key.pdf.findPages");
const PDF_OFF = "PDF is turned off in Settings › Plugins.";
function needFindPdfPages(): FindPdfPagesService {
  const pages = findPdfPages();
  if (!pages) throw Error(PDF_OFF);
  return pages;
}
/** A banner's title: the source's, short. */
function shortTitle(title: string | undefined) {
  const t = (title || "this source").replace(/\s+/g, " ").trim();
  return t.length > 60 ? `${t.slice(0, 57).replace(/\s+\S*$/, "")}…` : t;
}
function findPdfBanner(pdfFor: NonNullable<OwnedView["pdfFor"]>): FindPdfBanner {
  return { title: shortTitle(pdfFor.title), stage: "looking", links: [], wall: false, abstractOnly: false, snapshot: false };
}
/** Every tab of this source's attempt. */
function findPdfTabs(pdfFor: { workspaceId: string; sourceId: string }) {
  return [...views.values()].filter((v) => v.kind === "web" && v.pdfFor?.sourceId === pdfFor.sourceId && v.pdfFor.workspaceId === pdfFor.workspaceId && v.findPdf);
}
function findPdfChanged(record: OwnedView) {
  const w = shellOfView(record.id);
  if (w) tabsChanged(w);
}
function findPdfStage(pdfFor: { workspaceId: string; sourceId: string }, stage: FindPdfBanner["stage"]) {
  for (const v of findPdfTabs(pdfFor)) {
    v.findPdf = { ...v.findPdf!, stage, busy: undefined, error: undefined, snapshot: false };
    findPdfChanged(v);
  }
}
/** A page of the attempt loaded: what it offers, and its snapshot (once). */
async function findPdfLanded(record: OwnedView, challenge?: boolean) {
  const contents = record.view?.webContents;
  if (!record.pdfFor || !record.findPdf || !contents || !findPdfPages() || challenge) return;
  if (record.findPdf.stage === "attached" || record.findPdf.stage === "saved" || record.findPdf.stage === "saving") return;
  const pdfFor = record.pdfFor;
  // The page did not open (the tab shows its error page): say so, nothing to read there.
  if (contents.getURL().startsWith("data:")) {
    record.findPdf = { ...record.findPdf, error: "The publisher’s page didn’t open. Reload it, or try it through your library." };
    return findPdfChanged(record);
  }
  const landing = await findPdfPages()?.landed(pdfFor, contents).catch(() => undefined);
  if (!landing || !record.findPdf) return;
  record.findPdf = {
    ...record.findPdf,
    stage: "landed",
    error: undefined,
    links: landing.links.slice(0, 3).map((l) => ({ url: l.url, label: l.label })),
    wall: landing.wall,
    signIn: landing.signIn,
    abstractOnly: landing.abstractOnly && !landing.fullText,
  };
  // The page's own PDF link (or a viewer's Download button), pointed at for the person to click.
  const pointer = await pointAtPdf(contents, { urls: landing.links.map((l) => l.url), labels: landing.controls ?? [] }, { scroll: true, accent: pointerAccent() });
  if (!record.findPdf || record.findPdf.stage !== "landed") return;
  // Somewhere else than the publisher's site, with nothing to point at: still watching, quietly.
  const site = siteOf(contents.getURL());
  const home = record.findPdf.home ?? site;
  record.findPdf = { ...record.findPdf, home, away: !!site && site !== home && !pointer.found && !landing.wall, pointer: pointer.found ? { label: pointer.label } : undefined };
  findPdfChanged(record);
  // The snapshot is taken in the background; the banner says so once it is there.
  void findPdfLandedSnapshot(record);
}
async function findPdfLandedSnapshot(v: OwnedView) {
  if (!v.pdfFor) return;
  const kept = await findPdfPages()?.kept(v.pdfFor.workspaceId, v.pdfFor.sourceId).catch(() => undefined);
  if (v.findPdf?.stage === "landed" && !!kept !== v.findPdf.snapshot) {
    v.findPdf = { ...v.findPdf, snapshot: !!kept };
    findPdfChanged(v);
  }
}
/** A site by its last two labels (journal.example, not www.journal.example). */
function siteOf(url: string) {
  try {
    return new URL(properUrlOf(url)).hostname.split(".").slice(-2).join(".");
  } catch {
    return "";
  }
}
/** The pointer's colour: the accent of the theme Key shows (white halo around it on the page). */
const pointerAccent = () => themes.accent(nativeTheme.shouldUseDarkColors);
/** A PDF download started in a Find PDF tab: the banner says it is being saved. */
function findPdfSaving(contents: Electron.WebContents | undefined) {
  const record = contents && [...views.values()].find((v) => v.kind === "web" && v.view?.webContents === contents);
  if (!record?.pdfFor || !record.findPdf || record.findPdf.stage === "attached" || record.findPdf.stage === "saved") return;
  for (const v of findPdfTabs(record.pdfFor)) {
    v.findPdf = { ...v.findPdf!, stage: "saving", error: undefined };
    findPdfChanged(v);
  }
}
/** The PDF did not come after all: back to looking, with why. */
function findPdfFailed(pdfFor: { workspaceId: string; sourceId: string }, error: string) {
  for (const v of findPdfTabs(pdfFor))
    if (v.findPdf?.stage === "saving") {
      v.findPdf = { ...v.findPdf, stage: "landed", error };
      findPdfChanged(v);
    }
}
/** The banner's buttons. */
async function findPdfOp(w: ShellWindow, record: OwnedView, op: string, url?: string, at?: { x: number; y: number }) {
  const contents = record.view?.webContents;
  const pdfFor = record.pdfFor;
  // A tab that only says Key is finding a PDF (an article read from the reader, in no library).
  if (!pdfFor && record.findPdf && op === "dismiss") {
    record.findPdf = undefined;
    findPdfChanged(record);
    return void layout(w);
  }
  if (!pdfFor || !record.findPdf || !contents) throw Error("This tab is not looking for a PDF");
  // "Show me": the pointed-at link, scrolled to and pulsing again (pointed at anew if it went).
  if (op === "show") {
    if (!(await showPdfPointer(contents))) {
      const links = record.findPdf.links.map((l) => l.url);
      const again = await pointAtPdf(contents, { urls: links, labels: [] }, { scroll: true, accent: pointerAccent() });
      if (again.found) await showPdfPointer(contents);
    }
    return;
  }
  // The quieter ways on, in a menu of their own.
  if (op === "more") {
    const banner = record.findPdf;
    const run = (next: string, link?: string) => () => void findPdfOp(w, record, next, link).catch((error) => emit("operation-error", couldNot("do that", error)));
    const items: Electron.MenuItemConstructorOptions[] = [];
    if (banner.links[0]) items.push({ label: "Open the PDF link directly", click: run("open", banner.links[0].url) });
    if (banner.proxy) items.push({ label: `Try through ${banner.proxy}`, click: run("proxy") });
    if (banner.wall) items.push({ label: "Sign in on this site", click: run("sign-in") });
    if (items.length) items.push({ type: "separator" });
    items.push({ label: "Save this page instead", click: run("save") }, { label: "The PDF isn’t available", click: run("unavailable") }, { type: "separator" }, { label: "Hide this banner", click: run("dismiss") });
    Menu.buildFromTemplate(items).popup({ window: w.window, x: Math.round(at?.x ?? 0), y: Math.round(at?.y ?? 0) });
    return;
  }
  if (op === "open" && url && webUrl(url)) await contents.loadURL(String(webUrl(url))).catch(() => undefined);
  else if (op === "proxy") await proxyService?.op(contents, record.web?.url ?? "", "proxy-use");
  // A sign-in goes to the person's own browser (the extension), never into Key's.
  else if (op === "sign-in") await signInService?.op(contents, "signin-capture");
  else if (op === "save") {
    record.findPdf = { ...record.findPdf, busy: "saving", error: undefined };
    findPdfChanged(record);
    try {
      const saved = await needFindPdfPages().saveAsFullText(pdfFor, contents);
      emit("library-changed");
      for (const v of findPdfTabs(pdfFor)) {
        v.findPdf = { ...v.findPdf!, stage: "saved", busy: undefined, snapshot: false, abstractOnly: saved.abstractOnly };
        findPdfChanged(v);
      }
    } catch (error) {
      record.findPdf = { ...record.findPdf, busy: undefined, error: couldNot("save the page", error) };
      findPdfChanged(record);
    }
  } else if (op === "unavailable" || op === "dismiss") {
    if (op === "unavailable") await findPdfPages()?.discard(pdfFor.workspaceId, pdfFor.sourceId);
    for (const v of op === "unavailable" ? findPdfTabs(pdfFor) : [record]) {
      v.findPdf = undefined;
      findPdfChanged(v);
      const shell = shellOfView(v.id);
      if (shell) layout(shell);
    }
  } else if (op === "source") await openSourcePage(w, { workspaceId: pdfFor.workspaceId, sourceId: pdfFor.sourceId });
}
/** Find PDF's scratch pages, as commands the shell calls (SourcePage, the bulk results, the review tool). */
const FIND_PDF_PAGE_COMMANDS = new Set(["find_pdf_page", "find_pdf_page_save", "find_pdf_page_discard", "saved_page_capture"]);
async function findPdfPageCommand(command: string, args: any, workspaceId: string) {
  if (!browserService) throw Error("The browser is not ready yet");
  const sourceId = args?.sourceId ? String(args.sourceId) : "";
  // While PDF is off no attempt's page is kept (the library's source page shows none).
  if (command === "find_pdf_page") {
    const kept = sourceId ? await findPdfPages()?.kept(workspaceId, sourceId) : undefined;
    return kept ? { kept: true, title: kept.title, url: kept.url, capturedAt: kept.capturedAt, abstractOnly: kept.abstractOnly, fullText: kept.fullText } : { kept: false };
  }
  if (command === "find_pdf_page_save") {
    const saved = await needFindPdfPages().saveAsFullText({ workspaceId, sourceId });
    emit("library-changed");
    findPdfStage({ workspaceId, sourceId }, "saved");
    return saved;
  }
  if (command === "find_pdf_page_discard") return void (await needFindPdfPages().discard(workspaceId, sourceId));
  // saved_page_capture: a snapshot for the review tool, no library source. From the attempt's
  // kept page (PDF's), an open tab, or a page loaded off screen with the browser's profile.
  if (sourceId) {
    const out = await needFindPdfPages().copyOut(workspaceId, sourceId);
    if (!out) throw Error("No copy of that page is kept");
    return { path: out.path, title: out.kept.title, url: out.kept.url, capturedAt: out.kept.capturedAt, meta: out.kept.meta, abstractOnly: out.kept.abstractOnly, fullText: out.kept.fullText };
  }
  const view = args?.viewId ? views.get(String(args.viewId)) : undefined;
  if (view?.kind === "web" && view.view && !view.view.webContents.isDestroyed()) return browserService.captureToFile(view.view.webContents);
  const url = webUrl(args?.url);
  if (!url || !browserService) throw Error("Give a web address to save");
  return withLibraryAccess(url, (target) =>
    browserService.withLoadedPage(target, async (contents) => {
      const html = String(await contents.executeJavaScript("document.documentElement.outerHTML", false));
      const landing: any = await registry.invoke("web_landing_page", { html, url: contents.getURL() }, workspaceId).catch(() => undefined);
      return { value: await browserService.captureToFile(contents, landing), access: { access: "unknown" as const, reason: "", telling: false } };
    }),
  );
}
/** Every web link in the app comes here: http(s) opens as a browser tab in the focused group
 * (or at `options`), mail and phone links go to the system, anything else is ignored. */
function openLink(url: unknown, w: ShellWindow | undefined = focusedShell(), options: { groupId?: string; index?: number; background?: boolean; referrer?: string; referrerUrl?: string; pdfFor?: OwnedView["pdfFor"]; link?: OwnedView["link"]; title?: string } = {}) {
  const web = webUrl(url);
  if (!web) {
    const external = systemUrl(url);
    if (external) void systemShell.openExternal(external);
    return;
  }
  if (!w) return void systemShell.openExternal(web);
  const previous = options.background ? activeWorkspaceTab(w.state)?.id : undefined;
  const record = webView(web, options.link ? options.title : undefined);
  record.link = options.link;
  record.referrer = options.referrer;
  record.referrerUrl = options.referrerUrl;
  record.pdfFor = options.pdfFor;
  if (record.pdfFor) record.findPdf = findPdfBanner(record.pdfFor);
  add(record, w, { groupId: options.groupId, index: options.index });
  if (previous && findTab(w.state, previous)) {
    w.state = activateWorkspaceTab(w.state, previous);
    layout(w);
  }
  return record;
}
/** Where the browser keeps what it downloads for the reader, and the hidden library that analyses it. */
const browserCache = () => join(app.getPath("userData"), "browser-cache");
let scratchLibrary: Promise<WorkspaceInfo> | undefined;
const scratchWorkspace = () =>
  (scratchLibrary ??= registry.addHidden(join(browserCache(), "library"), "Web PDFs", { KEY_INDEX_EMBEDDINGS: "0" }).catch((error) => {
    scratchLibrary = undefined;
    throw error;
  }));
let tempPdfs: TempPdfs;
let browserService: BrowserService;
let proxyService: ProxyService | undefined;
const hostOfUrl = (url: string) => {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return "";
  }
};
/** Plugins' page windows (MainPluginContext.openPage), by their contents' id. */
const pageWindows = new Map<number, BrowserWindow>();
// PDFs through the person's own browser (org.key.browser-bridge, access-route).
const bridgeConnection = () => appPlugins.service<BridgeConnection>("org.key.browser-bridge.connection");
/** A fetch waits for the person in their browser: the system's notification says so (they may
 * be in another app, or in that browser), and a click brings the waiting tab forward. Key's
 * own notice stays in its windows until it is over (renderer: App.tsx). */
const accessNotifications = new Map<string, Promise<string | undefined>>();
function accessNotification(need: (PersonNeeded & { title: string }) | { jobId: string; over: true }) {
  if ("over" in need) {
    withdrawAccessNotification(need.jobId);
    return;
  }
  if (testMode) return;
  const article = need.title ? `“${need.title.length > 60 ? `${need.title.slice(0, 58)}…` : need.title}”` : "an article";
  const what = need.what === "check" ? `${need.host || "The site"} wants to check that you are human` : need.what === "page" ? `${need.host || "The page"} does not show the PDF by itself` : `Sign in${need.host ? ` at ${need.host}` : ""}`;
  withdrawAccessNotification(need.jobId);
  const posted = nativeServices()
    .notify({ title: `${need.browser.name} needs you to get a PDF`, body: `${what} to get ${article}. Click to go to the tab.` }, () => {
      void bridgeConnection()?.bringForward(need.jobId);
    })
    .catch(() => undefined);
  accessNotifications.set(need.jobId, posted);
}
/** A page that needs a sign-in, from a tab of Key's browser: it opens in the person's own
 * browser (the extension), where they are signed in, and waits for them there; the PDF it gets
 * opens in the reader, else the page as their browser showed it. Answers a problem to show, or
 * nothing when it is open in Key. Without the extension the page opens in their browser. */
async function captureInBrowser(contents: Electron.WebContents, url: string, title: string): Promise<string | undefined> {
  const bridge = bridgeConnection();
  const paired = bridge?.connected();
  if (!bridge || !paired) {
    void systemShell.openExternal(url);
    return "Opened in your browser. Connect the Key extension (Settings › Library access) and Key shows what you get there.";
  }
  const jobs = new Set<string>();
  const result = await bridge.fetchPdf(url, {
    stay: true,
    waitForPersonMs: 10 * 60_000,
    timeoutMs: 11 * 60_000,
    title,
    onNeedsYou: (need) => {
      jobs.add(need.jobId);
      const shown = { ...need, title };
      emit("access-needs-you", shown);
      accessNotification(shown);
    },
  });
  for (const jobId of jobs) {
    emit("access-needs-you", { jobId, over: true });
    accessNotification({ jobId, over: true });
  }
  if (result.ok) {
    await openDownloadedPdf(contents, { path: result.path, url: result.from || url, filename: basename(result.path) });
    return undefined;
  }
  if (result.page) {
    const shown = await showCapturedPage(contents, result.page).catch(() => false);
    if (shown) return undefined;
  }
  return result.reason === "not-connected" ? `${paired.name} isn’t connected to Key right now.` : result.detail || `Nothing came back from ${paired.name}.`;
}
/** The page as the person's browser showed it (signed in there), shown in the tab it was asked
 * from: its HTML without scripts (they would only ask for the sign-in again), with the page's
 * own address as the base for its pictures and styles. The capture's folder goes afterwards. */
async function showCapturedPage(contents: Electron.WebContents, page: { path: string; url: string }) {
  try {
    if (contents.isDestroyed() || !/^https:\/\//i.test(page.url)) return false;
    const html = (await readFile(page.path, "utf8")).replace(/<script\b[\s\S]*?<\/script\s*>/gi, "").replace(/<meta[^>]+http-equiv=["']?refresh[^>]*>/gi, "");
    if (!html.trim()) return false;
    await contents.loadURL(`data:text/html;charset=utf-8;base64,${Buffer.from(html).toString("base64")}`, { baseURLForDataURL: page.url });
    return true;
  } finally {
    await rm(dirname(page.path), { recursive: true, force: true }).catch(() => undefined);
  }
}
function withdrawAccessNotification(jobId: string) {
  const posted = accessNotifications.get(jobId);
  accessNotifications.delete(jobId);
  void posted?.then((id) => { if (id) void nativeServices().withdraw(id); });
}
/** The banner's "finding" line is over for these tabs (the PDF came some other way, or none did). */
function fetchingOver(tabs: OwnedView[]) {
  for (const tab of tabs)
    if (tab.findPdf?.fetching) {
      // A tab that had nothing else to say (no source of its own) loses its banner.
      tab.findPdf = tab.pdfFor ? { ...tab.findPdf, fetching: false } : undefined;
      findPdfChanged(tab);
      const shell = shellOfView(tab.id);
      if (shell) layout(shell);
    }
}
/** A source read from the reader (just added there, or opened): its page opens in a Key tab
 * to read meanwhile, saying that the PDF is being found; Find PDF runs in the background (open
 * access, Key's own browser, then the person's), and the tab gives way to the PDF's reader
 * when it comes. Without one the tab stays on the page, where a PDF opened is the source's. */
async function readSource(w: ShellWindow | undefined, workspaceId: string, source: any) {
  const title = String(source.title || "").slice(0, 200);
  const doi = String(source.doi || "").replace(/^https?:\/\/(dx\.)?doi\.org\//i, "");
  const landing = webUrl(doi ? `https://doi.org/${doi}` : source.url);
  if (!w || !landing || !webSearchService) return;
  const pdfFor = { workspaceId, sourceId: String(source.id), title };
  const tab = openLink(landing, w, { pdfFor });
  if (tab?.findPdf) {
    tab.findPdf = { ...tab.findPdf, fetching: true };
    findPdfChanged(tab);
  }
  const result: any = await webSearchService.handle("web_find_pdf", { id: source.id, title, through: "one" }, workspaceId).catch(() => undefined);
  const tabs = findPdfTabs(pdfFor);
  const now: any = await registry.invoke("store_source", { id: source.id }, workspaceId).catch(() => undefined);
  if ((result?.status === "attached" || result?.status === "hasFile") && now?.fileHash && now.kind !== "web") {
    // The tab the person is on becomes the reader; one they left says the PDF is saved.
    const front = tabs.find((t) => {
      const shell = shellOfView(t.id);
      return shell && activeViewId(shell) === t.id;
    });
    for (const t of tabs) if (t !== front) t.findPdf = { ...t.findPdf!, fetching: false };
    findPdfStage(pdfFor, "attached");
    if (front) {
      const home = shellOfView(front.id)!;
      await openSourcePage(home, { workspaceId, sourceId: source.id, title, read: true, pdf: { documentHash: now.fileHash, documentId: now.fileHash, title, workspaceId } });
      await closeView(home, front.id);
    }
    return;
  }
  fetchingOver(tabs);
}
/** An article opened from a reader by its DOI, in no library: its page opens in a Key tab that
 * says the PDF is being found; when it comes the tab becomes the PDF's reader (kept like any
 * PDF from the web, with Add to library there). */
function readArticle(w: ShellWindow | undefined, workspaceId: string, doi: string) {
  const tab = openLink(`https://doi.org/${doi}`, w);
  if (!tab || !webSearchService) return;
  tab.findPdf = { title: "", stage: "looking", links: [], wall: false, abstractOnly: false, snapshot: false, fetching: true };
  findPdfChanged(tab);
  const home = shellOfView(tab.id);
  if (home) layout(home);
  void webSearchService
    .handle("web_find_pdf_for", { doi, title: "", through: "one" }, workspaceId)
    .then(async (result: any) => {
      const still = views.get(tab.id);
      const contents = still?.view?.webContents;
      if (result?.status === "downloaded" && typeof result.path === "string" && contents && !contents.isDestroyed()) {
        still.findPdf = undefined;
        return openDownloadedPdf(contents, { path: result.path, url: String(result.url || `https://doi.org/${doi}`), filename: basename(result.path) }, true);
      }
      if (still) fetchingOver([still]);
    })
    .catch(() => {
      const still = views.get(tab.id);
      if (still) fetchingOver([still]);
    });
}
/** Sources whose PDF is being looked for because the reader asked to open them (workspace:source). */
const readerFinds = new Set<string>();
/** No PDF came through the person's browser and the publisher's page was saved with the
 * source: the system says so, and a click brings Key forward, where the page is open for
 * them to choose the PDF themselves. */
function pageSavedNotification(title: string) {
  if (testMode) return;
  const article = title ? `“${title.length > 60 ? `${title.slice(0, 58)}…` : title}”` : "an article";
  void nativeServices()
    .notify({ title: "No PDF found, page saved", body: `Key saved the publisher’s page of ${article}. If you can see the PDF there, open it yourself. Click to go to Key.` }, () => {
      const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.isVisible());
      if (window?.isMinimized()) window.restore();
      window?.show();
      window?.focus();
    })
    .catch(() => undefined);
}
let signInService: SignInService | undefined;
let webSearchService: WebSearch | undefined;
let keyedServices: KeyedServices | undefined;
/** Embedded PDFs and article pages in browser tabs (see browser/page-actions.ts). */
const browserPages = new PageActions({
  service: () => browserService,
  incomingPath: (id) => tempPdfs.incomingPath(id),
  openPdf: (contents, file, replace) => openDownloadedPdf(contents, file, replace),
  workspaceOf: (record) => (shellOfView(record.id) ?? focusedShell())?.workspaceId,
  invoke: (command, args, workspaceId) => registry.invoke(command, args, workspaceId),
  addWork: async (workspaceId, work) => {
    if (!webSearchService) throw Error("The library is still starting");
    return webSearchService.add(workspaceId, work, true);
  },
  changed: (record) => {
    const w = shellOfView(record.id);
    if (w) tabsChanged(w);
  },
  emit,
});
/** A reader for a PDF kept from the browser, analysed in the scratch library. */
async function tempPdfView(entry: TempPdf): Promise<OwnedView> {
  const workspaceId = await tempPdfs.analyse(entry.hash);
  const info: any = await registry.invoke("library_source_info", { hash: entry.hash }, workspaceId);
  return {
    id: `pdf:${workspaceId}:${entry.hash}`,
    kind: "pdf",
    title: entry.title || info.title,
    workspaceId,
    source: info,
    temp: { url: entry.url, hash: entry.hash, referrer: entry.referrer },
    lastUsed: Date.now(),
  };
}
/** A PDF a page downloaded opens in the reader as a tab of its own; a tab that opened
 * straight onto the PDF (it never showed a page) becomes that reader. */
async function openDownloadedPdf(contents: Electron.WebContents | undefined, file: { path: string; url: string; filename: string }, replace = false) {
  const from = contents && [...views.values()].find((v) => v.kind === "web" && v.view?.webContents === contents);
  const w = (from && shellOfView(from.id)) ?? focusedShell();
  // The tab in front while the PDF is analysed: when the person moves to another tab
  // meanwhile, the reader opens behind it instead of taking it away.
  const frontBefore = w && activeWorkspaceTab(w.state)?.id;
  try {
    const page = from && (from.web?.committed ? from.web.title : from.referrer);
    // The landing page that led to the PDF (the tab's page, or the page that opened the tab).
    // Both by their own addresses when they came through a library proxy.
    const referrer = from && webUrl(properUrlOf(from.web?.committed ? from.web.url : from.referrerUrl));
    const url = properUrlOf(file.url);
    const entry = await tempPdfs.add(file.path, url, pdfTitle(file.filename, url, page), referrer !== url ? referrer : undefined);
    const record = await tempPdfView(entry);
    record.pdfFor = from?.pdfFor;
    if (!w || w.closed) return;
    // Find PDF's page gave the PDF: it is that source's now (the reader then shows the library's copy).
    if (record.pdfFor) {
      const pdfFor = record.pdfFor;
      setTimeout(() => {
        void addTempToLibrary(record).then(
          () => findPdfStage(pdfFor, "attached"),
          (error) => {
            findPdfFailed(pdfFor, couldNot("attach the PDF to the source", error));
            emit("browser-notice", { message: couldNot("attach the PDF to the source", error) });
          },
        );
      }, 0);
    }
    if (views.has(record.id) && shellOfView(record.id)) return focus(record.id);
    const found = from && findViewTab(w.state, from.id);
    if (from && found && (!from.web?.committed || replace)) {
      views.set(record.id, record);
      w.state = replaceWorkspaceView(w.state, from.id, record.id);
      nativeKinds.web.dispose(from);
      views.delete(from.id);
      layout(w);
      focusShown(w);
      return;
    }
    const front = activeWorkspaceTab(w.state)?.id;
    add(record, w, found ? { groupId: found.group.id, index: found.index + 1 } : {});
    if (front && front !== frontBefore && findTab(w.state, front)) {
      w.state = activateWorkspaceTab(w.state, front);
      layout(w);
    }
    focusShown(w);
  } catch (error) {
    await rm(file.path, { force: true }).catch(() => undefined);
    if (from?.pdfFor) findPdfFailed(from.pdfFor, "What came was not a PDF. Try the link again.");
    emit("browser-notice", { message: couldNot("open the PDF", error) });
  }
}
/** Swaps a temporary PDF's tab for the library's own reader of it, at the same place. */
async function swapToLibrary(temp: OwnedView, workspaceId: string, hash: string, notice: "added" | "exists") {
  const id = `pdf:${workspaceId}:${hash}`;
  const w = shellOfView(temp.id) ?? focusedShell();
  if (views.has(id) && shellOfView(id)) return focus(id);
  const info: any = await registry.invoke("library_source_info", { hash }, workspaceId);
  const record: OwnedView = { id, kind: "pdf", title: info.title, workspaceId, source: info, viewState: temp.viewState, libraryNotice: notice, lastUsed: Date.now() };
  views.set(id, record);
  w.state = replaceWorkspaceView(w.state, temp.id, id);
  disposePdf(temp);
  views.delete(temp.id);
  layout(w);
  focusShown(w);
}
/** What the person did on a temporary PDF goes with it into the library: its annotations
 * (highlights, comments, ink) and the notes written on it. The reading position travels
 * with the tab (see swapToLibrary). */
async function carryTempWork(entry: TempPdf, workspaceId: string, sourceId: string) {
  const scratch = await scratchWorkspace();
  const annotations = await registry.invoke<any[]>("library_annotations", { hash: entry.hash }, scratch.id).catch(() => []);
  if (annotations?.length) await registry.invoke("library_apply_annotations", { hash: entry.hash, upserts: annotations, deleted: [] }, workspaceId);
  if (!entry.sourceId) return;
  const notes = await registry.invoke<any[]>("store_notes", { sourceId: entry.sourceId }, scratch.id).catch(() => []);
  for (const note of notes ?? [])
    if (note?.body?.trim()) await registry.invoke("store_note_save", { id: null, sourceId, title: note.title ?? "", body: note.body }, workspaceId);
}
/** Adds a temporary PDF to the window's library through the usual import (identification,
 * metadata, analysis and indexing follow), with the page it came from as its URL. */
async function addTempToLibrary(temp: OwnedView) {
  const w = shellOfView(temp.id) ?? focusedShell();
  const workspaceId = w.workspaceId;
  const entry = temp.temp && (await tempPdfs.get(temp.temp.hash));
  if (!entry || !existsSync(entry.file)) throw Error("This PDF is no longer kept; open it from the page again");
  // Find PDF opened the page this came from: the PDF becomes that source's file.
  if (temp.pdfFor && temp.pdfFor.workspaceId === workspaceId) {
    const directory = await mkdtemp(join(tmpdir(), "key-web-pdf-"));
    try {
      const path = join(directory, `${safeFileName(temp.pdfFor.title || temp.title || entry.title).replace(/\.pdf$/i, "")}.pdf`);
      await copyFile(entry.file, path);
      // The scratch library's analysis comes along; a saved page the source had stays beside it.
      const scratch = await scratchWorkspace().catch(() => undefined);
      await registry.invoke("store_attach_file", { id: temp.pdfFor.sourceId, path, keepPrevious: true, carryFrom: scratch ? join(scratch.root, ".key") : null }, workspaceId);
      await carryTempWork(entry, workspaceId, temp.pdfFor.sourceId);
      // The page Find PDF landed on labels the PDF's structure, and its snapshot goes.
      await findPdfPages()?.fold(temp.pdfFor).catch((error) => console.warn("Key: the page could not be folded into the PDF", error));
      emit("library-changed");
      await swapToLibrary(temp, workspaceId, entry.hash, "added");
      return { status: "attached" };
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
  const known = await registry.invoke<{ items: any[] }>("store_sources", { ids: [entry.hash], limit: 1, scope: "all" }, workspaceId);
  if (known.items[0]) {
    await carryTempWork(entry, workspaceId, known.items[0].id);
    await swapToLibrary(temp, workspaceId, entry.hash, "exists");
    return { status: "exists" };
  }
  // A copy in the system's temporary folder: the library keeps a file of its own.
  const directory = await mkdtemp(join(tmpdir(), "key-web-pdf-"));
  try {
    const path = join(directory, `${safeFileName(temp.title || entry.title).replace(/\.pdf$/i, "")}.pdf`);
    await copyFile(entry.file, path);
    // The scratch library analysed this PDF already: the library takes that analysis over.
    const scratch = await scratchWorkspace().catch(() => undefined);
    const imported: any = await registry.invoke("library_import_file", { path, carryFrom: scratch ? join(scratch.root, ".key") : null }, workspaceId);
    if (imported.hash !== entry.hash) throw Error("The PDF changed while it was added");
    if (!imported.existing) await registry.invoke("store_update", { id: imported.id, patch: { url: entry.url } }, workspaceId).catch(() => undefined);
    await carryTempWork(entry, workspaceId, imported.id);
    void registry
      .invoke("library_processing_control", { hash: imported.hash, action: "resume" }, workspaceId)
      .then(() => emit("library-changed"))
      .catch((e) => emit("operation-error", String(e)));
    emit("library-changed");
    await swapToLibrary(temp, workspaceId, entry.hash, imported.existing ? "exists" : "added");
    return { status: imported.existing ? "exists" : "added" };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
/** When a plain download of a PDF URL fails (a login wall, a page instead of the PDF), the
 * browser's profile tries: its cookies and logins apply, and an article page's PDF is followed. */
async function libraryDownloadWithBrowser(workspaceId: string, url: string, sourceId: string | undefined, first: unknown) {
  if (!webUrl(url) || !browserService) throw first;
  const file = await withLibraryAccess(url, async (target) => ({ value: await browserService.downloadPdf(target, { timeoutMs: 60_000 }), access: { access: "granted", reason: "sent the PDF", telling: true } })).catch(() =>
    Promise.reject(first),
  );
  try {
    if (sourceId) return await registry.invoke("store_attach_file", { id: sourceId, path: file.path }, workspaceId);
    const result: any = await registry.invoke("library_import_file", { path: file.path }, workspaceId);
    await registry.invoke("library_processing_control", { hash: result.hash, action: "resume" }, workspaceId);
    return result;
  } finally {
    await rm(file.directory, { recursive: true, force: true });
  }
}
/** Removes temporary PDFs not opened for a while (never one open in a tab). */
function cleanTempPdfs() {
  const keep = new Set([...views.values()].flatMap((v) => (v.temp ? [v.temp.hash] : [])));
  return tempPdfs.cleanup({
    ttlMs: Number(process.env.KEY_BROWSER_TEMP_TTL_MS) || DEFAULT_TTL,
    maxBytes: Number(process.env.KEY_BROWSER_TEMP_MAX_BYTES) || DEFAULT_MAX_BYTES,
    keep,
  });
}
/** Creates the native view on first show, or moves it to the window that now shows it. */
function attach(record: OwnedView, w: ShellWindow) {
  const kind = nativeKinds[record.kind];
  if (!kind) return;
  if (record.view) {
    if (record.host !== w) {
      if (record.host && !record.host.window.isDestroyed()) record.host.window.contentView.removeChildView(record.view);
      w.window.contentView.addChildView(record.view);
      record.host = w;
    }
    return;
  }
  if (kind.ready && !kind.ready()) return;
  const view = kind.create(record);
  record.view = view;
  relayDismiss(view.webContents, () => record.host?.window);
  tabSwitcher.attach(view.webContents, () => record.host);
  w.window.contentView.addChildView(view);
  record.host = w;
  view.webContents.on("focus", () => {
    const owner = shellOfView(record.id);
    const found = owner && findViewTab(owner.state, record.id);
    if (owner && found) {
      owner.state = activateWorkspaceTab(owner.state, found.tab.id);
      if (record.panel) record.panel.focused = false;
      tabsChanged(owner);
    }
  });
  // Links a reader or an editor opens come back as browser tabs (a browser tab handles its own).
  if (record.kind !== "web")
    view.webContents.setWindowOpenHandler(({ url }) => {
      // An article opened from a reader by its DOI: its page, and its PDF fetched meanwhile.
      const doi = record.kind === "pdf" ? /^https?:\/\/(?:dx\.)?doi\.org\/(10\.[^?#\s]+)/i.exec(url)?.[1] : undefined;
      if (doi && record.workspaceId && !record.temp) readArticle(shellOfView(record.id), record.workspaceId, decodeURIComponent(doi));
      else openLink(url, shellOfView(record.id));
      return { action: "deny" };
    });
}
/** The content area's groups, in window pixels; the renderer lays out strips, DOM views and
 * sashes with the same function and numbers. */
function laidOutGroups(w: ShellWindow) {
  const [width, height] = w.window.getContentSize();
  const frame = w.contentFrame;
  if (frame) return layoutGroups(w.state.groups, { x: frame.x, y: frame.y, width: Math.min(frame.width, width), height: Math.min(frame.height, height) }).groups;
  return layoutGroups(w.state.groups, {
    x: w.sidebarWidth,
    y: 0,
    width: Math.max(0, width - w.sidebarWidth - (w.inspectorWidth ?? 0)),
    // The status bar runs along the window's bottom, below every group.
    height: Math.max(0, height - STATUS_BAR_HEIGHT),
  }).groups;
}
function placeViews(w: ShellWindow) {
  if (w.window.isDestroyed()) return;
  for (const rect of laidOutGroups(w)) {
    const group = w.state.groups.find((g) => g.id === rect.id);
    const tab = group?.tabs.find((t) => t.id === group.activeTabId);
    const record = tab && views.get(tab.viewId);
    if (!record?.view) continue;
    const body = groupBody(rect, w.contentFrame);
    // On a card the native view takes the card's corners; a reader beside its panel stays square.
    (record.view as { setBorderRadius?(radius: number): void }).setBorderRadius?.(record.panel ? 0 : (w.contentFrame?.radius ?? 0));
    // A reader with its panel open keeps the left part; the panel is the renderer's.
    record.view.setBounds(record.panel ? layoutPanel(body, record.panel.ratio).main : record.kind === "web" ? webPageRect(body, record.findPdf ? FIND_PDF_BANNER_HEIGHT : 0) : body);
  }
}
/** Which native views show where: when it changes, still frames are captured again. */
const overlayKey = (w: ShellWindow) => JSON.stringify(shownTabs(w.state).map((t) => [t.viewId, views.get(t.viewId)?.view?.getBounds()]));
async function captureOverlayFrames(w: ShellWindow) {
  const ids = shownTabs(w.state).map((t) => t.viewId);
  return Promise.all(
    ids.flatMap((id) => {
      const view = views.get(id)?.view;
      if (!view || view.webContents.isDestroyed()) return [];
      const bounds = view.getBounds();
      return [
        (async () => {
          try {
            const capture = await view.webContents.capturePage(undefined, {
              stayHidden: true,
            });
            return {
              id,
              ...bounds,
              image: capture
                .resize({ width: Math.max(1, bounds.width) })
                .toDataURL(),
            };
          } catch {
            return null;
          }
        })(),
      ];
    }),
  ).then((frames) => frames.filter(Boolean));
}
function refreshOverlayFrames(w: ShellWindow) {
  if (!w.globalOverlay) return;
  const key = overlayKey(w);
  if (key === w.overlayCaptureKey) return;
  w.overlayCaptureKey = key;
  const id = w.globalOverlay,
    sequence = ++w.overlayCaptureSequence;
  emitTo(w, "global-overlay-frames", { id, frames: [] });
  void captureOverlayFrames(w).then((frames) => {
    if (w.globalOverlay === id && sequence === w.overlayCaptureSequence)
      emitTo(w, "global-overlay-frames", { id, frames });
  });
}
function layout(w: ShellWindow = focusedShell()) {
  if (!w || w.window.isDestroyed()) return;
  w.state = normalizeTabs(w.state);
  if (w === focusedShell()) tabGroupsMenuChanged(w);
  const shown = new Set(shownViewIds(w));
  for (const id of shown) {
    const record = views.get(id);
    if (!record) continue;
    record.lastUsed = Date.now();
    attach(record, w);
  }
  // Views hosted here that this window no longer shows are hidden (they may now be in another window).
  const showing = (record: OwnedView) => shown.has(record.id);
  for (const record of views.values())
    if (record.view && record.host === w) record.view.setVisible(!w.globalOverlay && showing(record));
  placeViews(w);
  refreshOverlayFrames(w);
  const shownTab = activeWorkspaceTab(w.state)?.id;
  if (shownTab && w.mru?.[0] !== shownTab) w.mru = touchMru(w.mru ?? [], shownTab, new Set(allTabs(w.state).map((t) => t.id)));
  // PDF readers and document tabs share the warm slots, across all windows (viewer-residency.ts):
  // beyond them a reader's renderer is released and a document's tiles are put away.
  const visible = new Set(liveShells().flatMap((s) => shownViewIds(s)));
  const viewers = residentViewers();
  databaseResidency.update(databaseResidencies(viewers, visible));
  viewerResidency.update(viewers, visible);
  const cold = new Set(coldViewers(viewers, visible).map((v) => v.id));
  const elsewhere = new Set<ShellWindow>();
  for (const viewer of viewers) {
    const record = views.get(viewer.id);
    if (!record) continue;
    if (record.kind === "pdf") {
      if (cold.has(record.id) && record.view) disposePdf(record);
      continue;
    }
    if (record.content?.section !== "document") continue;
    const suspended = cold.has(record.id);
    if (!!record.suspended === suspended) continue;
    record.suspended = suspended || undefined;
    const host = shellOfView(record.id);
    if (host && host !== w) elsewhere.add(host);
  }
  tabsChanged(w);
  for (const other of elsewhere) tabsChanged(other);
}
/** Shows a view wherever it is open (in its group, which takes focus), bringing its window forward. */
function focus(id: string) {
  const w = shellOfView(id);
  const host = panelHost(id);
  const found = w && findViewTab(w.state, host?.id ?? id);
  if (w && found) {
    w.state = activateWorkspaceTab(w.state, found.tab.id);
    if (host?.panel) host.panel.focused = true;
    else {
      const panel = views.get(id)?.panel;
      if (panel) panel.focused = false;
    }
    layout(w);
    if (!w.window.isFocused()) w.window.focus();
  }
}
/** Where the next `add` puts its view: beside a pane, or in a pane's place (with history). */
let placement: { mode: "split" | "here"; viewId: string } | undefined;
async function withPlacement(p: any, open: () => Promise<unknown>) {
  placement = p.placement === "split" || p.placement === "here" ? { mode: p.placement, viewId: String(p.fromViewId ?? "") } : undefined;
  try {
    await open();
  } finally {
    placement = undefined;
  }
}
/** Follows a link inside a DOM pane: it shows `record`'s content and remembers what it showed. */
function navigateInPlace(w: ShellWindow, pane: OwnedView, record: OwnedView) {
  views.delete(record.id);
  pane.back = [...(pane.back ?? []), paneEntry(pane)].slice(-50);
  pane.forward = [];
  Object.assign(pane, { title: record.title, contentKey: record.contentKey, content: record.content, workspaceId: record.workspaceId, dirty: false, nav: (pane.nav ?? 0) + 1 });
  focus(pane.id);
  tabsChanged(w);
}
/** S2: follows a link in place across kinds (a note's link to a PDF, a reader's to a web page):
 *  `record` takes `target`'s place in its tab, which keeps `target`'s recipe in its history, and
 *  `target` closes. False when `target` cannot give its place (unsaved, a plugin's tab that
 *  closes itself, a reader with its panel open, nothing to reopen it from). */
function swapInPlace(w: ShellWindow, target: OwnedView, record: OwnedView): boolean {
  if (target.dirty || target.panel || target.temp || appPlugins.contentHandler(target.content?.section)) return false;
  const ref = savedView(target.id);
  if (!ref || !findViewTab(w.state, target.id) || findViewTab(w.state, record.id)) return false;
  views.set(record.id, record);
  record.back = [...carriedHistory(target.back, record.kind), { title: target.title, ref }].slice(-50);
  record.forward = [];
  w.state = replaceWorkspaceView(w.state, target.id, record.id);
  void retireView(target);
  layout(w);
  tabsChanged(w);
  return true;
}
/** Closes a view that gave its place in its tab (it has no unsaved changes, and its tab stays). */
async function retireView(record: OwnedView) {
  const kind = nativeKinds[record.kind];
  if (kind) await kind.dispose(record);
  views.delete(record.id);
  documents.closed(record.id);
  const session = searchPreviews.get(record.id);
  if (session) {
    session.dismissed = true;
    ++session.sequence;
    searchPreviews.delete(record.id);
  }
  syncDatabaseResidency();
}
/** Back (-1) or forward (1) to an entry kept as a recipe: what it names opens in the tab's place
 *  (or, open elsewhere, is focused there), and the view it replaces is kept as a recipe too. */
async function stepToRecipe(w: ShellWindow, view: OwnedView, step: number): Promise<void> {
  const list = step < 0 ? view.back : view.forward;
  const entry = list?.at(-1);
  const ref = entry && entryRef(entry);
  if (!entry || !ref || view.dirty || view.panel || appPlugins.contentHandler(view.content?.section)) return;
  const here = savedView(view.id);
  if (!here) return;
  const key = tabRefKey(ref);
  const elsewhere = [...views.values()].find((v) => v !== view && shellOfView(v.id) && savedView(v.id) && tabRefKey(savedView(v.id)!) === key);
  if (elsewhere) return focus(elsewhere.id);
  const next = await restoredView(ref);
  if (views.get(view.id) !== view || !findViewTab(w.state, view.id)) {
    if (next) void retireView(next);
    return;
  }
  list!.pop();
  if (!next) return tabsChanged(w);
  const mine: PaneEntry = { title: view.title, ref: here };
  const [back, forward] = step < 0 ? [view.back, [...(view.forward ?? []), mine]] : [[...(view.back ?? []), mine], view.forward];
  next.back = carriedHistory(back, next.kind);
  next.forward = carriedHistory(forward, next.kind);
  w.state = replaceWorkspaceView(w.state, view.id, next.id);
  void retireView(view);
  layout(w);
  tabsChanged(w);
}
/** S2: what Back and Forward would show in a view, nearest first (ui.pane.history.get). */
function paneHistory(viewId: string) {
  const v = views.get(viewId);
  const place = (e: PaneEntry) => {
    const ref = e.ref;
    const kind = ref ? (ref.type === "content" ? ref.section : ref.type === "office" ? "document" : ref.type) : (e.content?.section ?? "home");
    return { title: e.title || (ref && "title" in ref ? String(ref.title) : "") || "Untitled", kind };
  };
  const back = [...(v?.back ?? [])].reverse().map(place);
  const forward = [...(v?.forward ?? [])].reverse().map(place);
  // A browser tab's own pages come first.
  const web = v?.kind === "web" ? v.view?.webContents.navigationHistory : undefined;
  if (web) {
    const pages = web.getAllEntries();
    const at = web.getActiveIndex();
    const page = (p: { title: string; url: string }) => ({ title: p.title || p.url, kind: "web" });
    back.unshift(...pages.slice(0, Math.max(0, at)).reverse().map(page));
    forward.unshift(...pages.slice(at + 1).map(page));
  }
  return { back, forward };
}
/** Back (-1) or forward (1) in a pane's history; an entry open elsewhere is focused there. */
function stepHistory(w: ShellWindow, viewId: string, step: number) {
  const view = views.get(viewId);
  // A browser tab steps through its own pages first, then through the tab's history.
  const web = view?.kind === "web" ? view.view?.webContents.navigationHistory : undefined;
  const native = !!web && (step < 0 ? web.canGoBack() : web.canGoForward());
  const entry = view && !native ? (step < 0 ? view.back : view.forward)?.at(-1) : undefined;
  // A recipe, or a DOM pane's content stepped to from a native view.
  if (view && entry && (entry.ref || view.kind !== "home")) return void stepToRecipe(w, view, step);
  stepPaneHistory<OwnedView["content"], OwnedView>(views.get(viewId), step, {
    views: () => views.values(), open: view => Boolean(shellOfView(view.id)), focus,
    webHistory: view => view.view?.webContents.navigationHistory,
    syncResidency: syncDatabaseResidency, changed: () => tabsChanged(w),
  });
}
/** Opens `record` as a new tab: in the focused group of `w` by default, in `options.groupId`
 * when given, or beside / in place of a view while a `placement` is pending. This is how
 * every kind of view opens. */
function add(record: OwnedView, w: ShellWindow = focusedShell(), options: { groupId?: string; index?: number; explicit?: boolean } = {}) {
  const target = !options.explicit && placement ? views.get(placement.viewId) : undefined;
  const mode = options.explicit ? undefined : placement?.mode;
  if (!options.explicit) placement = undefined;
  // A docked panel keeps showing its source: links followed from it open as tabs.
  const docked = target && panelHost(target.id);
  // A pinned tab stays what it is: what its links open goes in a new tab beside it.
  const pinned = target && findViewTab(w.state, target.id)?.tab.pinned;
  if (mode === "here" && !docked && !pinned && target?.kind === "home" && target.content && !target.dirty && record.kind === "home" && shellOfView(target.id) === w) {
    navigateInPlace(w, target, record);
    return undefined;
  }
  // S2: in place across kinds, with the tab's history.
  if (mode === "here" && !docked && !pinned && target && shellOfView(target.id) === w && swapInPlace(w, target, record)) return record.view;
  views.set(record.id, record);
  const tab = singleWorkspaceTab(record.id);
  // Beside: in the group right of the one showing `target`, or a new group there.
  const from = mode === "split" && target ? findViewTab(w.state, tabViewId(target.id)) : undefined;
  if (from) {
    const right = neighbourGroup(w.state, from.group.id, "right");
    w.state = right ? addWorkspaceTab(w.state, tab, { groupId: right.id }) : addGroupWithTab(w.state, tab, from.group.id, "right");
    layout(w);
    return record.view;
  }
  // A launcher (the Home tab Split Right opened) is replaced by what it opens.
  const current = !options.groupId ? activeWorkspaceTab(w.state) : undefined;
  const launcher = current ? views.get(current.viewId) : undefined;
  if (launcher?.launcher && launcher.content?.section === "home" && !launcher.back?.length) {
    w.state = replaceWorkspaceView(w.state, launcher.id, record.id);
    views.delete(launcher.id);
    layout(w);
    return record.view;
  }
  // S1: next to the active tab (Settings › General › New tabs open), unless told where.
  const index = options.index ?? newTabIndex(w.state, appSettings?.get().newTabPosition ?? "next", options.groupId);
  w.state = addWorkspaceTab(w.state, tab, { ...options, index });
  layout(w);
  return record.view;
}
/** Closes a tab (and a reader's panel with it) after unsaved-change checks. Returns false if
 * the user kept it. `windowClosing` leaves an emptied window empty instead of opening Home. */
async function closeTab(w: ShellWindow, id: string, windowClosing = false): Promise<boolean> {
  const found = findTab(w.state, id);
  if (!found) return true;
  if (!(await closeViews(w, withPanel(found.tab.viewId)))) return false;
  if (windowClosing) return true;
  afterClose(w);
  return true;
}
/** Closes the tab showing `viewId`, or the panel when it is a docked panel. */
async function closeView(w: ShellWindow, viewId: string): Promise<boolean> {
  const host = panelHost(viewId);
  if (host) {
    closePanel(host);
    layout(w);
    return true;
  }
  const found = findViewTab(w.state, viewId);
  return found ? closeTab(w, found.tab.id) : true;
}
/** Closes several tabs in turn; stops at the first one the user keeps. */
async function closeTabs(w: ShellWindow, ids: string[]) {
  for (const id of ids) if (!(await closeTab(w, id))) return;
}
function pinTab(w: ShellWindow, tabId: string, pinned: boolean) {
  shellTabLayout.pin(w, tabId, pinned);
}
/** S7: Window › Tab Groups lists the window in front's groups; the bar is rebuilt when they change. */
let tabGroupsMenuKey = "";
function tabGroupsMenuChanged(w: ShellWindow) {
  const key = JSON.stringify([w.id, activeWorkspaceTab(w.state)?.pinned ?? null, (w.state.tagGroups ?? []).map((g) => [g.id, g.name, g.color, !!g.collapsed, tagGroupTabs(w.state, g.id).length])]);
  if (key === tabGroupsMenuKey) return;
  tabGroupsMenuKey = key;
  refreshMenu();
}
/** S7: puts tabs in a tab group (null: out of theirs; undefined: a new one); the new group's id. */
function tagTabs(w: ShellWindow, tabIds: string[], groupTag: string | null | undefined, group: { name?: string; color?: string } = {}): string | null {
  let made: string | null = groupTag ?? null;
  if (groupTag === undefined) {
    const added = addTagGroup(w.state, tabIds, { name: group.name, color: TAG_COLORS.find((c) => c === group.color) });
    w.state = added.state;
    made = added.id ?? null;
  } else for (const id of tabIds) w.state = tagWorkspaceTab(w.state, id, groupTag);
  layout(w);
  return made;
}
function tagGroupUpdate(w: ShellWindow, groupTag: string, patch: { name?: string; color?: string; collapsed?: boolean }) {
  w.state = updateTagGroup(w.state, groupTag, { ...patch, color: TAG_COLORS.find((c) => c === patch.color) });
  // A folded group whose tab was in front shows the tab in front still; the strip hides the rest.
  layout(w);
}
async function tagGroupRemove(w: ShellWindow, groupTag: string, close: boolean) {
  if (close) {
    await closeTabs(w, tagGroupTabs(w.state, groupTag));
    // Tabs the person kept stay, out of the group.
  }
  w.state = ungroupTagGroup(w.state, groupTag);
  layout(w);
}
/** S7: a Home tab after a tab group's last tab, in that group. */
function newTabInTag(w: ShellWindow, tagId: string) {
  const ids = tagGroupTabs(w.state, tagId);
  const last = ids.length ? findTab(w.state, ids[ids.length - 1]) : undefined;
  if (!last) return;
  const tab = singleWorkspaceTab(homeView().id);
  w.state = addWorkspaceTab(w.state, tab, { groupId: last.group.id, index: last.index + 1 });
  w.state = tagWorkspaceTab(w.state, tab.id, tagId);
  layout(w);
}
/** S7: the `tab/context` entries a renderer offered (renderer/tab-menu.ts), checked. */
function tabMenuOffered(value: unknown): { id: string; label: string; enabled: boolean; group: string }[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 24).flatMap((e) =>
    e && typeof e.id === "string" && e.id.length <= 200 && typeof e.label === "string" && e.label.trim()
      ? [{ id: e.id, label: e.label.slice(0, 120), enabled: e.enabled !== false, group: typeof e.group === "string" ? e.group.slice(0, 80) : "" }]
      : [],
  );
}
// An emptied extra window closes; the last window keeps a Home tab.
function afterClose(w: ShellWindow) {
  const empty = !allTabs(w.state).length;
  if (empty && liveShells().length > 1) w.window.close();
  else if (empty) home(w);
  else layout(w);
}
/** Docks a source's page in its reader's tab, as the reader's details-and-notes panel. The
 * page leaves any tab it had (from any window). */
function dockPanel(pdf: OwnedView, page: OwnedView) {
  if (pdf.panel?.viewId !== page.id) {
    if (pdf.panel) closePanel(pdf);
    const owner = shellOfView(page.id);
    const found = owner && findViewTab(owner.state, page.id);
    if (owner && found) {
      owner.state = closeWorkspaceTab(owner.state, found.tab.id);
      if (owner !== shellOfView(pdf.id)) afterClose(owner);
    }
    pdf.panel = { viewId: page.id, ratio: pdf.panelRatio ?? PANEL_RATIO };
  }
  pdf.panel.tab = "details";
  pdf.view?.webContents.send("reader-notes", "details");
  focus(pdf.id);
}
/** A saved web page's reader: its source's details (or its highlights, its references)
 * docked beside it in the same tab, as a PDF's are. Shows `wanted`, or hides the panel when
 * it shows that already. Answers what the panel shows then, or false. */
/** A PDF reader's panel: shows the source's page beside the PDF on `tab` (details,
 *  references, the agent), switches to it, or hides the panel when it shows that already.
 *  Resolves to what the panel shows then, or false. */
async function togglePdfPanel(w: ShellWindow, v: OwnedView, tab?: PanelTab): Promise<PanelTab | false> {
  if (v.kind !== "pdf" || !v.workspaceId) throw Error("Not a PDF reader");
  if (v.temp) throw Error("Add this PDF to your library first");
  if (v.panel && tab && (v.panel.tab ?? "details") !== tab) {
    v.panel.tab = tab;
    v.view?.webContents.send("reader-notes", tab);
    tabsChanged(w);
    return tab;
  }
  if (v.panel) {
    closePanel(v);
    layout(w);
    return false;
  }
  const hash = v.source?.hash ?? v.id.split(":").at(-1);
  const page = await registry.invoke<{ items: any[] }>("store_sources", { ids: [hash], limit: 1, scope: "all" }, v.workspaceId);
  const source = page.items[0];
  if (!source) throw Error("This PDF is not in the library");
  await openSourcePage(w, {
    workspaceId: v.workspaceId,
    sourceId: source.id,
    title: source.title,
    read: true,
    pdf: { documentHash: hash, documentId: hash, title: v.title, workspaceId: v.workspaceId },
  });
  // Docking the page (just now) set it on the details.
  const docked = (v as OwnedView).panel;
  if (docked && tab && tab !== "details") {
    docked.tab = tab;
    v.view?.webContents.send("reader-notes", tab);
    tabsChanged(w);
  }
  return docked?.tab ?? false;
}
function toggleWebPanel(w: ShellWindow, reader: OwnedView, wanted?: PanelTab) {
  const sourceId = reader.content?.sourceId;
  const workspaceId = reader.content?.workspaceId ?? reader.workspaceId;
  if (reader.content?.section !== "webpage" || !sourceId || !workspaceId) throw Error("Not a web page reader");
  if (reader.panel && wanted && (reader.panel.tab ?? "details") !== wanted) {
    reader.panel.tab = wanted;
    tabsChanged(w);
    return wanted;
  }
  if (reader.panel) {
    closePanel(reader);
    layout(w);
    return false;
  }
  const key = JSON.stringify(["source", workspaceId, null, sourceId]);
  let page = [...views.values()].find((v) => v.contentKey === key);
  if (!page) {
    page = {
      id: randomUUID(),
      kind: "home",
      title: String(reader.title || "Untitled").slice(0, 200),
      workspaceId,
      lastUsed: Date.now(),
      contentKey: key,
      content: { section: "source", workspaceId, sourceId },
    };
    views.set(page.id, page);
  }
  dockPanel(reader, page);
  reader.panel!.tab = wanted ?? "details";
  layout(w);
  return reader.panel!.tab;
}
/** Hides a reader's panel; its page is let go (the note saves as it is written). */
function closePanel(pdf: OwnedView) {
  const panel = pdf.panel;
  if (!panel) return;
  pdf.panel = undefined;
  pdf.panelRatio = panel.ratio;
  views.delete(panel.viewId);
  pdf.view?.webContents.send("reader-notes", false);
}
/** The panel's page moves into a tab of its own, right after its reader's. */
function popOutPanel(w: ShellWindow, pdf: OwnedView) {
  const panel = pdf.panel;
  const found = findViewTab(w.state, pdf.id);
  if (!panel || !found || !views.has(panel.viewId)) return;
  pdf.panel = undefined;
  pdf.panelRatio = panel.ratio;
  pdf.view?.webContents.send("reader-notes", false);
  w.state = addWorkspaceTab(w.state, singleWorkspaceTab(panel.viewId), { groupId: found.group.id, index: found.index + 1 });
  layout(w);
}
/** Closed tabs, newest last, for Reopen Closed Tab. */
const closedViews: SavedView[] = [];
async function reopenClosed(w: ShellWindow) {
  while (closedViews.length) {
    const record = await restoredView(closedViews.pop()!);
    if (record) return void add(record, w);
  }
}
/** Checks every view for unsaved changes before disposing any, then disposes them all
 * (with the tabs showing them). */
async function closeViews(w: ShellWindow, ids: string[]): Promise<boolean> {
  for (const viewId of ids) {
    // A panel goes with its reader: reopening the reader is enough.
    const saved = panelHost(viewId) ? undefined : savedView(viewId);
    if (saved && saved.type !== "home") closedViews.push(saved);
  }
  closedViews.splice(0, Math.max(0, closedViews.length - 20));
  for (const viewId of ids) {
    const record = views.get(viewId);
    // A plugin's tabs (a document) say themselves whether they can close: a document saves what
    // is left and asks only when that cannot happen.
    const closer = appPlugins.contentHandler(record?.content?.section)?.canClose;
    if (record && closer) {
      if (!(await closer(w, viewId))) return false;
      continue;
    }
    if (record?.dirty) {
      const result = await dialog.showMessageBox(w.window, {
        type: "warning",
        message: `Discard unsaved changes to ${record.title}?`,
        detail: "Return to the tab and save to keep your changes.",
        buttons: ["Cancel", "Discard"],
        defaultId: 0,
        cancelId: 0,
      });
      if (result.response !== 1) {
        focus(viewId);
        return false;
      }
    }
    const kind = record && nativeKinds[record.kind];
    if (record && kind?.canClose && !(await kind.canClose(record))) {
      focus(viewId);
      return false;
    }
  }
  const dropTab = (viewId: string) => {
    const found = findViewTab(w.state, viewId);
    if (found) w.state = closeWorkspaceTab(w.state, found.tab.id);
  };
  for (const viewId of [...ids]) {
    const record = views.get(viewId);
    if (!record) {
      dropTab(viewId);
      continue;
    }
    const kind = nativeKinds[record.kind];
    if (kind && !(await kind.dispose(record))) return false;
    views.delete(viewId);
    documents.closed(viewId);
    // A document a command made whose tab never showed it: no editor closes it (it saved above).
    const unshown = record.content?.section === "document" ? record.content.hostDoc : undefined;
    if (unshown !== undefined) officeHost.closeDocument(unshown);
    if (searchPreviews.has(viewId)) {
      const session = searchPreviews.get(viewId)!;
      session.dismissed = true;
      ++session.sequence;
      searchPreviews.delete(viewId);
    }
    dropTab(viewId);
  }
  syncDatabaseResidency();
  return true;
}
/** Files Key has no editor for (Word, Excel and PowerPoint files saved by earlier versions)
 * open in their default app, with a note saying why. */
async function openInDefaultApp(path: string) {
  if (!existsSync(path)) throw Error(`This file is no longer at ${path}`);
  await openPath(path);
  notify("info", `Key can't edit ${basename(path)} yet, so it opened in its default app.`);
}
async function sourceOpen(source: any, hit?: any, results?: any[], w: ShellWindow = focusedShell()) {
  const origin = views.get(activeViewId(w) ?? "");
  const returnViewId = origin?.content ? origin.id : origin?.returnViewId;
  const workspaceId = source.workspaceId ?? hit?.workspaceId ?? w.workspaceId;
  if (!workspaceId) throw Error("Choose a workspace");
  const hash = source.documentHash ?? source.hash;
  const id = `pdf:${workspaceId}:${hash}`;
  const info = await registry.invoke(
    "library_source_info",
    { hash },
    workspaceId,
  );
  let target = hit
    ? await registry.invoke(
        "resolve_search_target",
        { id: hit.id },
        workspaceId,
      )
    : undefined;
  const searchResults =
    hit && Array.isArray(results)
      ? results.slice(0, 1000).map((h) => ({
          id: h.id,
          documentHash: h.documentHash,
          documentTitle: h.documentTitle,
          workspaceId: h.workspaceId ?? workspaceId,
        }))
      : undefined;
  const searchIndex = searchResults?.findIndex(
    (h) => h.id === hit.id && h.workspaceId === workspaceId,
  );
  const existing = views.get(id);
  if (existing) {
    existing.sharedSearchNavigation = false;
    existing.returnViewId = returnViewId ?? existing.returnViewId;
    existing.searchTarget = target;
    existing.searchResults = searchResults;
    existing.searchIndex = searchIndex;
    focus(id);
    if (target) existing.view?.webContents.send("search-target", target);
    existing.view?.webContents.send("search-navigation", {
      shared: false,
      index: searchIndex ?? -1,
      total: searchResults?.length ?? 0,
    });
    return;
  }
  add({
    id,
    title: source.title ?? source.documentTitle ?? (info as any).title,
    kind: "pdf",
    returnViewId,
    workspaceId,
    source: info,
    searchTarget: target,
    searchResults,
    searchIndex,
    lastUsed: Date.now(),
  }, w);
}
async function importSources(workspaceId?: string, w: ShellWindow = focusedShell()) {
  workspaceId ??= w.workspaceId;
  const chosen = await nativeServices().open(w.window, { multiple: true, kinds: [{ name: "PDFs", extensions: ["pdf"] }], allFiles: false });
  for (const path of chosen) {
    const info: any = await registry.invoke(
      "library_import_file",
      { path },
      workspaceId,
    );
    emit("library-changed");
    void registry
      .invoke(
        "library_processing_control",
        { hash: info.hash, action: "resume" },
        workspaceId,
      )
      .then(() => emit("library-changed"))
      .catch((e) => emit("operation-error", String(e)));
  }
  emit("library-changed");
}
let workspaceParent = "";
/** The "Zotero" workspace beside the default one, created on first use. */
const dedicatedZoteroWorkspace = () => registry.add(join(workspaceParent, "Zotero"), "Zotero");
/** The workspace Zotero imports into or syncs with: the one asked for (any workspace can),
 * else the dedicated "Zotero" workspace as before. */
async function zoteroWorkspace(workspaceId?: unknown) {
  if (typeof workspaceId === "string" && workspaceId) {
    const found = (await registry.known()).find((w) => w.id === workspaceId);
    if (found) return found;
  }
  return dedicatedZoteroWorkspace();
}
/** Every workspace that syncs with Zotero: the dedicated "Zotero" workspace (when it exists)
 * and any other whose host keeps a sync state. Only asks what is registered: looking
 * must not create the default workspace (the workspaces window shows a first run as empty). */
async function zoteroLinkedWorkspaces() {
  const dedicated = await realpath(join(workspaceParent, "Zotero")).catch(() => "");
  return (await registry.known()).filter((w) => w.root === dedicated || existsSync(join(w.root, ".key", "zotero-sync.sqlite")));
}
/** Imports the Zotero library into the chosen workspace (by default its own "Zotero" one). */
async function importZotero(options?: Record<string, unknown>) {
  const { proxies, workspaceId, ...rest } = options ?? {};
  const workspace = await zoteroWorkspace(workspaceId);
  const report = await zoteroAction("library.zotero.import", { workspaceId: workspace.id, ...rest });
  emit("library-changed");
  if (proxies) await importLibraryProxies({ dataDir: typeof rest.dataDir === "string" ? rest.dataDir : undefined, follow: true }).catch(() => undefined);
  return { workspace, report };
}
/** Zotero's library proxies (its desktop tables and its Connectors), merged into the browser's. */
let proxiesImportedAt = 0;
async function importLibraryProxies({ zotero = true, connector = true, dataDir, follow }: { zotero?: boolean; connector?: boolean; dataDir?: string; follow?: boolean } = {}) {
  if (!proxyService) throw Error("The browser is still starting");
  proxiesImportedAt = Date.now();
  const found = await importProxies({ zotero, connector, dataDir });
  const merged = await proxyService.merge(found.flatMap((f) => f.proxies));
  if (follow && !proxyService.data.prefs.followZotero) await proxyService.setPrefs({ followZotero: true });
  return { found: found.map((f) => ({ label: f.label, count: f.proxies.length })), ...merged, data: proxyService.snapshot() };
}
/** While Zotero sync is on, asks the Zotero workspace to sync; its host only reads
 *  zotero.sqlite again when the file changed. Nothing runs before a first import. When: the
 *  org.key.zotero package's `database` job (every 30 seconds, as the timer was) runs it through
 *  `org.key.zotero.database`, and turning sync on or the Zotero sheet runs it at once.
 *  Answers how many workspaces synced. */
let zoteroSyncing = false;
/** One of org.key.zotero's actions, run as the plugin: the kernel refuses it while Zotero is off. */
const zoteroAction = (name: string, params: Record<string, unknown>, background = false) =>
  actionCatalogue.replyAs({ kind: "plugin", pluginId: "org.key.zotero" }, name, params, { background }).then(unwrapActionReply);
async function syncZotero(force = false): Promise<number> {
  if (zoteroSyncing || !appSettings?.get().zoteroSync || !appPlugins.isActive("org.key.zotero")) return 0;
  zoteroSyncing = true;
  let synced = 0;
  try {
    for (const workspace of await zoteroLinkedWorkspaces()) {
      const result: any = await zoteroAction("library.zotero.sync", { workspaceId: workspace.id, force }, !force).catch((e) => console.warn("Zotero sync:", e));
      if (result?.ran) {
        synced++;
        emit("library-changed");
      }
    }
    // Proxies added in Zotero (or its Connector) follow, now and then.
    if (proxyService?.data.prefs.followZotero && Date.now() - proxiesImportedAt > 60 * 60_000) void importLibraryProxies().catch(() => undefined);
  } catch (e) {
    console.warn("Zotero sync:", e);
  } finally {
    zoteroSyncing = false;
  }
  return synced;
}
/** Quick capture (⌃⌥Space from anywhere): a small window for a thought or a link. */
let captureWindow: BrowserWindow | undefined;
function quickCapture() {
  if (captureWindow && !captureWindow.isDestroyed()) {
    captureWindow.show();
    captureWindow.focus();
    return;
  }
  const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  const width = 560,
    height = 236;
  captureWindow = new BrowserWindow({
    width,
    height,
    x: Math.round(area.x + (area.width - width) / 2),
    y: Math.round(area.y + area.height * 0.22),
    frame: false,
    resizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    show: false,
    title: "Quick capture",
    ...(process.platform === "darwin" ? { vibrancy: "hud" as const, visualEffectState: "active" as const, backgroundColor: "#00000000", roundedCorners: true } : {}),
    webPreferences: WINDOW_OPTIONS.webPreferences,
  });
  const win = captureWindow;
  win.once("ready-to-show", () => win.show());
  win.on("blur", () => !win.isDestroyed() && win.close());
  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(`${process.env.ELECTRON_RENDERER_URL}#capture`);
  else void win.loadFile(join(renderer, "index.html"), { hash: "capture" });
}
/** The .bib file chosen for each Overleaf project, by project address (Cite in Overleaf). */
const overleafBibliographiesFile = () => join(app.getPath("userData"), "overleaf-bibliographies.json");
async function overleafBibliographies(): Promise<Record<string, string>> {
  try {
    const value = JSON.parse(await readFile(overleafBibliographiesFile(), "utf8"));
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}
/** Cite in an Overleaf project open in Key's browser: Key's finder picks, the \cite command goes
 *  in at the cursor and the works into the project's .bib (browser/overleaf-cite.ts). */
async function overleafCite(w: ShellWindow, view: OwnedView) {
  if (view.overleafCiting || !view.view) return;
  const citations = appPlugins.service<BridgeCitations>("org.key.browser-bridge.citations");
  if (!citations) throw Error("Turn on Browser bridge in Settings › Plugins to cite in Overleaf");
  view.overleafCiting = true;
  tabsChanged(w);
  try {
    const outcome = await citeInOverleaf(view.view.webContents, view.web?.url ?? "", w.workspaceId, {
      scriptsFolder: () => {
        const folder = app.isPackaged ? join(process.resourcesPath, "browser-extension", "chrome") : join(resolve(app.getAppPath(), "../.."), "extensions/key-browser/dist", "chrome");
        return existsSync(join(folder, "overleaf.js")) ? folder : undefined;
      },
      pick: async (workspaceId, initial) => (await openCiteFinder({ workspaceId, options: initial ? { mode: "edit", initial } : { mode: "insert" } })) as CiteItem[] | null,
      keySources: (keys, workspaceId) => citations.keySources(keys, workspaceId),
      cite: (ids, workspaceId, items) => citations.cite(ids, workspaceId, items),
      bibliography: (existing, incoming, workspaceId) => citations.bibliography(existing, incoming, workspaceId),
      chosenBibliography: async (project) => (await overleafBibliographies())[project],
      rememberBibliography: async (project, file) => {
        const all = Object.entries(await overleafBibliographies()).filter(([key]) => key !== project).slice(-99);
        await writeFile(overleafBibliographiesFile(), JSON.stringify(Object.fromEntries([...all, [project, file]])));
      },
      chooseBibliography: async (files) => {
        const { response } = await dialog.showMessageBox(w.window, { type: "question", message: "Which .bib file should Key add the works to?", detail: "Key remembers your choice for this project.", buttons: [...files, "Cancel"], cancelId: files.length, defaultId: 0 });
        return files[response];
      },
      copy: (text) => clipboard.writeText(text),
    });
    if (outcome.notice) throw Error(outcome.notice);
  } finally {
    view.overleafCiting = false;
    tabsChanged(w);
  }
}
/** Key's citation finder in a window of its own, over another app: Key Cite in Word asks for it
 *  (office.citation.pick), as Zotero's quick format bar comes up over Word. One at a time: a new
 *  request cancels the one still open. On macOS it is a non-activating panel: the app that asked
 *  stays in front, and Key's own windows stay where they were. */
interface CiteFinderRequest { workspaceId: string; options: Record<string, unknown> }
let citeFinder: { window: BrowserWindow; request: CiteFinderRequest; settle(items: unknown[] | null): void } | undefined;
/** The citation finder's own window: it searches every workspace, as the picker does in Key. */
const isCiteFinder = (sender: number) => !!citeFinder && !citeFinder.window.isDestroyed() && citeFinder.window.webContents.id === sender;
function openCiteFinder(request: CiteFinderRequest): Promise<unknown[] | null> {
  citeFinder?.settle(null);
  const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  const width = Math.min(820, area.width - 40),
    height = Math.min(600, area.height - 40);
  const win = new BrowserWindow({
    width,
    height,
    minWidth: 560,
    minHeight: 380,
    x: Math.round(area.x + (area.width - width) / 2),
    y: Math.round(area.y + Math.max(20, area.height * 0.14)),
    frame: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    show: false,
    title: request.options.mode === "edit" ? "Edit citation" : "Insert citation",
    // A panel (NSPanel, non-activating) on macOS: it comes up over Word or the browser and takes
    // the keyboard without bringing Key's own windows forward with it.
    ...(process.platform === "darwin" ? { type: "panel" as const, vibrancy: "hud" as const, visualEffectState: "active" as const, backgroundColor: "#00000000", roundedCorners: true } : {}),
    webPreferences: WINDOW_OPTIONS.webPreferences,
  });
  return new Promise((resolve) => {
    let done = false;
    const settle = (items: unknown[] | null) => {
      if (done) return;
      done = true;
      if (citeFinder?.window === win) citeFinder = undefined;
      resolve(items);
      if (!win.isDestroyed()) win.close();
    };
    citeFinder = { window: win, request, settle };
    win.once("ready-to-show", () => {
      win.show();
      win.focus();
    });
    win.on("closed", () => settle(null));
    if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(`${process.env.ELECTRON_RENDERER_URL}#cite-finder`);
    else void win.loadFile(join(renderer, "index.html"), { hash: "cite-finder" });
  });
}
/** Saves a capture to the focused window's workspace: a link joins the Inbox, text becomes a note. */
async function saveCapture(text: string, target?: string) {
  const workspaceId = target || focusedShell()?.workspaceId || knownWorkspaces[0]?.id;
  if (!workspaceId || !text.trim()) return;
  const value = text.trim();
  if (/^https?:\/\/\S+$/i.test(value)) {
    const collections = await registry.invoke<{ id: string; name: string; parentId: string | null }[]>("store_collections", {}, workspaceId);
    const inbox =
      collections.find((c) => !c.parentId && c.name === "Inbox")?.id ??
      (await registry.invoke<{ id: string }>("store_collection_create", { name: "Inbox", parentId: null }, workspaceId)).id;
    // The source move (source_ingest): a link the library has is that source, filed in the Inbox.
    await registry.invoke(
      "source_ingest",
      { candidate: { kind: "web", itemType: "webpage", title: value, url: value }, origin: { kind: "capture", label: "Quick capture", url: value }, target: { to: "library", collectionId: inbox } },
      workspaceId,
    );
  } else {
    const [first, ...rest] = value.split("\n");
    // Text becomes a note (org.key.notes): while it is off the capture keeps the text and says so.
    if (nativePlugins && !nativePlugins.isOn("org.key.notes")) throw Error("Notes is turned off in Settings › Plugins. Turn it on to keep this as a note.");
    await registry.invoke("store_note_save", { id: null, sourceId: null, title: first.slice(0, 200), body: rest.join("\n").trim() }, workspaceId);
  }
  emit("library-changed");
}

const WINDOW_OPTIONS = {
  width: 1440,
  height: 960,
  minWidth: 850,
  minHeight: 600,
  title: "Key",
  titleBarStyle: "hiddenInset" as const,
  trafficLightPosition: { x: 16, y: 14 },
  // The renderer leaves the sidebar translucent; the content column stays opaque.
  ...(process.platform === "darwin"
    ? {
        vibrancy: "sidebar" as const,
        visualEffectState: "followWindow" as const,
        backgroundColor: "#00000000",
      }
    : {}),
  webPreferences: {
    preload,
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
  },
};
/** Opens a window on a workspace. With `tabs`, it starts with those (moved) tabs in one group;
 * with `saved`, it takes that window's frame and restores its tabs; otherwise it shows Home. */
function createShell(
  options: { workspaceId?: string; tabs?: WorkspaceTab[]; saved?: SavedWindow; load?: boolean } = {},
): ShellWindow {
  const previous = focusedShell();
  const frame = options.saved?.bounds && visibleBounds(options.saved.bounds);
  const window = new BrowserWindow({
    ...WINDOW_OPTIONS,
    ...testWindowOptions,
    ...(frame
      ? frame
      : // New windows cascade from the one they came from.
        previous
        ? (() => {
            const [x, y] = previous.window.getPosition();
            const [width, height] = previous.window.getSize();
            return { x: x + 28, y: y + 28, width, height };
          })()
        : {}),
  });
  // Test mode: created hidden, shown (virtually) as a person's window would be.
  if (testMode) window.show();
  if (options.saved?.maximized) window.maximize();
  if (options.saved?.fullScreen) window.setFullScreen(true);
  const w: ShellWindow = {
    id: randomUUID(),
    window,
    workspaceId: options.saved?.workspaceId ?? options.workspaceId ?? previous?.workspaceId ?? knownWorkspaces[0]?.id ?? "",
    state: options.tabs?.length ? tabsState(options.tabs) : emptyTabsState(),
    sidebarWidth: options.saved?.sidebarWidth ?? previous?.sidebarWidth ?? 240,
    overlayCaptureSequence: 0,
    overlayCaptureKey: "",
  };
  shells.set(w.id, w);
  focusOrder.unshift(w.id);
  titleWindow(w);
  touchRecent(w.workspaceId);
  // The window's title names its workspace, not the page.
  window.on("page-title-updated", (event) => event.preventDefault());
  relayDismiss(window.webContents, () => window);
  tabSwitcher.attach(window.webContents, () => w, true);
  // Ctrl let go while another app had focus: no switch. (Smokes: other apps take the foreground.)
  if (process.env.KEY_SKIP_ONBOARDING !== "1") window.on("blur", () => tabSwitcher.cancel(w));
  dismissOnBlur(window);
  dismissOnMove(window);
  // Text fields, notes and canvas text: Chromium's spelling corrections, Ignore All, Add to
  // Dictionary and the edit items (the office editors and the page's own menus take theirs first).
  window.webContents.on("context-menu", (_event, params) => void spelling?.contextMenu(window.webContents, params, window));
  window.webContents.on("did-start-loading", () => {
    if (w.globalOverlay) {
      w.globalOverlay = undefined;
      w.overlayCaptureKey = "";
      ++w.overlayCaptureSequence;
      layout(w);
    }
  });
  window.on("resize", () => layout(w));
  // In native full screen the traffic lights are gone, so the chrome drops their inset.
  window.on("enter-full-screen", () => emitTo(w, "full-screen", true));
  window.on("leave-full-screen", () => emitTo(w, "full-screen", false));
  window.on("move", () => saveWindows());
  window.on("focus", () => {
    lastFocusedShell = w;
    focusOrder.splice(focusOrder.indexOf(w.id) >>> 0, 1);
    focusOrder.unshift(w.id);
    refreshMenu();
  });
  // S6: with Key in the notification area, a minimised window waits there (Windows, Linux).
  window.on("minimize", () => {
    if (keyTray?.shown && process.platform !== "darwin") window.hide();
  });
  window.on("close", (event) => {
    if (w.closed) return;
    event.preventDefault();
    // Quitting, or closing the last window, keeps every window for the next launch;
    // closing one of several keeps its arrangement for the next visit to its workspace.
    const ending = quitRequested || liveShells().length === 1;
    // The workspaces window keeps the app open: the workspace's arrangement waits for its next visit.
    const staying = (launcherMode || !!keyTray?.shown) && !quitRequested;
    void launcher?.cacheSummary(w.workspaceId);
    if (ending && staying) windowState.layouts[w.workspaceId] = savedTabs(w);
    if (ending) freezeWindows();
    else windowState.layouts[w.workspaceId] = savedTabs(w);
    void (async () => {
      for (const tab of allTabs(w.state)) {
        if (!(await closeTab(w, tab.id, true))) {
          quitRequested = false;
          frozen = false;
          layout(w);
          return;
        }
      }
      w.closed = true;
      shells.delete(w.id);
      focusOrder.splice(focusOrder.indexOf(w.id) >>> 0, 1);
      if (lastFocusedShell === w) lastFocusedShell = undefined;
      for (const other of liveShells()) tabsChanged(other);
      if (!liveShells().length && staying && !quitRequested) {
        window.destroy();
        frozen = false;
        launcher?.show();
        refreshMenu();
        // No document is open any more: the engine goes (the next document starts it again).
        void office()?.host.shutdown().catch(() => office()?.host.close());
        return;
      }
      if (!liveShells().length) {
        await registry.close();
        window.destroy();
        // The document engine ends in will-quit, the clean way.
        app.quit();
        return;
      }
      window.destroy();
      if (quitRequested) app.quit();
      else saveWindows();
    })();
  });
  if (options.load !== false) {
    void (async () => {
      if (options.saved) await restoreTabs(w, options.saved.tabs);
      if (!allTabs(w.state).length) home(w);
      await loadShell(w);
      layout(w);
      for (const other of liveShells()) if (other !== w) tabsChanged(other);
    })().catch((error) => emit("operation-error", String(error)));
  }
  return w;
}
async function loadShell(w: ShellWindow) {
  if (process.env.ELECTRON_RENDERER_URL) await w.window.loadURL(process.env.ELECTRON_RENDERER_URL);
  else await w.window.loadFile(join(renderer, "index.html"));
}
/** A saved frame, if it still shows enough of itself on a connected display. */
function visibleBounds(bounds: { x: number; y: number; width: number; height: number }) {
  if (![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite)) return undefined;
  const width = Math.max(WINDOW_OPTIONS.minWidth, Math.round(bounds.width)),
    height = Math.max(WINDOW_OPTIONS.minHeight, Math.round(bounds.height));
  const fits = screen.getAllDisplays().some(({ workArea: a }) => {
    const across = Math.min(bounds.x + width, a.x + a.width) - Math.max(bounds.x, a.x);
    const down = Math.min(bounds.y + height, a.y + a.height) - Math.max(bounds.y, a.y);
    return across >= 120 && down >= 80 && bounds.y >= a.y - 4;
  });
  return fits ? { x: Math.round(bounds.x), y: Math.round(bounds.y), width, height } : { width, height };
}

// Workspaces, as last listed by the registry, for titles and menus.
let knownWorkspaces: WorkspaceInfo[] = [];
/** The first workspace of a fresh profile while it is being created (its host starting); the
 *  first window shows it once it is there. Undefined otherwise. */
let firstWorkspace: Promise<void> | undefined;
async function refreshWorkspaces() {
  // The workspaces window can show an empty list; workspace windows always have one.
  const before = JSON.stringify(knownWorkspaces);
  knownWorkspaces = launcherMode && !liveShells().length ? await registry.known() : await registry.list();
  await launcher?.refreshKnown();
  // One list for every window: the switcher, Workspace Settings' picker and the workspaces window.
  if (JSON.stringify(knownWorkspaces) !== before) {
    emit("workspaces-changed");
    launcher?.changed();
  }
  for (const w of liveShells()) titleWindow(w);
  refreshMenu();
  return knownWorkspaces;
}
function titleWindow(w: ShellWindow) {
  if (w.window.isDestroyed()) return;
  const workspace = knownWorkspaces.find((k) => k.id === w.workspaceId);
  w.window.setTitle(workspace?.name ?? "Key");
  // macOS shows the folder in the Window menu and Mission Control.
  if (process.platform === "darwin" && workspace) w.window.setRepresentedFilename(workspace.root);
}
function touchRecent(workspaceId: string) {
  if (!workspaceId) return;
  windowState.recent = [workspaceId, ...windowState.recent.filter((id) => id !== workspaceId)].slice(0, 32);
  launcher?.touched(workspaceId);
}

/** Opens `workspaceId`: in place in `w`, or in a window of its own. A window already
 * showing it comes forward instead, so switching never opens one library twice. */
async function switchWorkspace(w: ShellWindow, workspaceId: string, newWindow = false) {
  if (!knownWorkspaces.some((k) => k.id === workspaceId)) await refreshWorkspaces();
  if (!knownWorkspaces.some((k) => k.id === workspaceId)) throw Error("This workspace is no longer available");
  if (w.workspaceId === workspaceId && !newWindow) return;
  const showing = liveShells().find((s) => s.workspaceId === workspaceId);
  if (showing) {
    if (showing.window.isMinimized()) showing.window.restore();
    showing.window.focus();
    return;
  }
  const remembered = windowState.layouts[workspaceId];
  if (newWindow) {
    createShell({ workspaceId, saved: remembered ? { workspaceId, tabs: remembered } : undefined });
    touchRecent(workspaceId);
    return;
  }
  // Leaving: check for unsaved work first, then remember the arrangement and close it.
  const leaving = savedTabs(w);
  if (!(await closeViews(w, windowViewIds(w)))) {
    layout(w);
    return;
  }
  windowState.layouts[w.workspaceId] = leaving;
  w.workspaceId = workspaceId;
  touchRecent(workspaceId);
  titleWindow(w);
  w.state = emptyTabsState();
  if (remembered) await restoreTabs(w, remembered);
  if (!allTabs(w.state).length) {
    // A workspace seen for the first time opens on its library.
    await openContent(w, { section: "sources", workspaceId });
  }
  refreshMenu();
  layout(w);
}

/** A `key://` link from another app: shown by the front workspace window, or, with none open,
 * by the most recent workspace, opened for it (the link waits until that window listens). */
function sendItemLink(url: string) {
  const preferred = citationTarget(url, knownWorkspaces.map(k => k.id));
  const w = preferred ? liveShells().find(s => s.workspaceId === preferred) : focusedShell();
  if (!w || w.window.isDestroyed()) {
    const id = preferred ?? windowState.recent.find((r) => knownWorkspaces.some((k) => k.id === r)) ?? knownWorkspaces[0]?.id;
    if ((launcherMode || preferred) && id) void openFromLauncher(id, {}).then(() => launcher?.close(), () => launcher?.show());
    else launcher?.show();
    return false;
  }
  if (w.window.webContents.isLoading()) return false;
  w.window.show();
  w.window.focus();
  emitTo(w, "open-item-link", url);
  return true;
}
/** The window to open `workspaceId` in: last time's frame, with its latest arrangement. */
function lastWindow(workspaceId: string): SavedWindow {
  const saved = windowState.windows.find((s) => s.workspaceId === workspaceId);
  const tabs = windowState.layouts[workspaceId] ?? saved?.tabs ?? { groups: [], active: 0 };
  return { ...saved, workspaceId, tabs };
}
/** Opens a workspace from the workspaces window (or a link): brings its window forward, or
 * opens one, then runs what was asked for there (the Zotero sheet, adding files …). */
async function openFromLauncher(workspaceId: string, options: { newWindow?: boolean; command?: string; files?: string[]; open?: (w: ShellWindow) => Promise<void> }) {
  if (!knownWorkspaces.some((k) => k.id === workspaceId)) await refreshWorkspaces();
  if (!knownWorkspaces.some((k) => k.id === workspaceId)) throw Error("This workspace is no longer available");
  let w = liveShells().find((s) => s.workspaceId === workspaceId);
  if (w) {
    if (w.window.isMinimized()) w.window.restore();
    w.window.show();
    w.window.focus();
  } else {
    // Only the first window takes last time's frame; others cascade from the front one.
    const saved = lastWindow(workspaceId);
    w = createShell({ workspaceId, saved: liveShells().length ? { workspaceId, tabs: saved.tabs } : saved.tabs.groups.length || saved.bounds ? saved : undefined });
  }
  const target = w;
  const then = async () => {
    deliverDeepLinks(sendItemLink);
    if (options.files?.length) {
      await registry.invoke("store_import_files", { paths: options.files, collectionId: null }, workspaceId);
      emit("library-changed");
      await openContent(target, { section: "sources", workspaceId });
      layout(target);
    }
    if (options.command === "add-files") {
      const picked = await nativeServices().open(target.window, { title: "Add sources", multiple: true });
      if (picked.length) {
        await registry.invoke("store_import_files", { paths: picked, collectionId: null }, workspaceId);
        emit("library-changed");
      }
      await openContent(target, { section: "sources", workspaceId });
      layout(target);
    } else if (options.command) emitTo(target, "command", options.command);
    if (options.open) await options.open(target);
  };
  const run = () => void then().catch((e) => emitTo(target, "operation-error", String(e)));
  if (target.window.webContents.isLoading() || !target.window.webContents.getURL()) target.window.webContents.once("did-finish-load", () => setTimeout(run, 1200));
  else run();
}

// Persistence: every window's workspace, frame and tabs, saved as view descriptors.
let windowState: WindowState = { version: 2, windows: [], layouts: {}, recent: [] };
let windowStore: WindowStateStore;
/** Window ids, front-most first. */
const focusOrder: string[] = [];
/** Set while windows close for quitting, so their emptying tabs are not saved. */
let frozen = false;
/** A library PDF's place, kept by the host a moment after the reader stops moving. */
const viewStateSaves = new Map<string, ReturnType<typeof setTimeout>>();
function keepViewState(workspaceId: string, hash: string, state: unknown) {
  const key = `${workspaceId}:${hash}`;
  clearTimeout(viewStateSaves.get(key));
  viewStateSaves.set(key, setTimeout(() => {
    viewStateSaves.delete(key);
    void registry.invoke("library_save_view_state", { hash, state }, workspaceId).catch(() => {});
  }, 800));
}
function savedView(id: string): SavedView | undefined {
  const v = views.get(id);
  if (!v) return undefined;
  if (v.temp) return { type: "web-pdf", url: v.temp.url, hash: v.temp.hash, title: v.title };
  if (v.kind === "web") return v.web ? { type: "web", url: v.web.url, title: v.title, ...(v.link ? { link: v.link } : {}) } : undefined;
  if (v.kind === "pdf")
    return v.workspaceId ? { type: "pdf", workspaceId: v.workspaceId, hash: v.source?.hash ?? v.id.split(":").at(-1)!, title: v.title, ...(v.viewState ? { viewState: v.viewState } : {}) } : undefined;
  return contentRef(v.content, v.title);
}
/** A DOM pane's content as its reopen recipe; none for what cannot be reopened. */
function contentRef(c: OwnedView["content"], title: string): SavedView | undefined {
  if (!c || c.section === "home") return { type: "home" };
  // A document reopens from its file (an untitled one has none).
  if (c.section === "document") return c.path ? { type: "office", kind: "document", path: c.path, workspaceId: c.workspaceId } : undefined;
  // A record that was never saved has nothing to reopen.
  if (c.section === "record" && !c.record?.id) return undefined;
  // A plugin's view in a tab reopens on what it showed (its key: an agent thread's id).
  if (c.section === "view") return c.view ? { type: "view", view: c.view, ...(c.key ? { key: c.key } : {}), title, ...(c.workspaceId ? { workspaceId: c.workspaceId } : {}) } : undefined;
  if (!["sources", "records", "record", "note", "source", "webpage", "canvas", "search", "inbox", "databases", "file", ...ENTITY_SECTIONS].includes(c.section)) return undefined;
  return {
    type: "content",
    section: c.section as "sources",
    workspaceId: c.workspaceId,
    projectId: c.projectId,
    noteId: c.noteId,
    sourceId: c.sourceId,
    canvasId: c.canvasId,
    fileId: c.fileId,
    entityId: c.entityId,
    recordId: c.record?.id,
    title,
  };
}
/** A history entry's recipe, whichever form it was kept in. */
const entryRef = (e: PaneEntry): SavedView | undefined => e.ref ?? (e.content ? contentRef(e.content, e.title) : undefined);
/** A tab's history as a view of `kind` keeps it: a native view only steps through recipes. */
const carriedHistory = (entries: PaneEntry[] | undefined, kind: OwnedView["kind"]): PaneEntry[] =>
  (entries ?? []).flatMap((e) => {
    if (kind === "home" || e.ref) return [e];
    const ref = entryRef(e);
    return ref ? [{ title: e.title, ref }] : [];
  });
/** A tab's back or forward list as recipes, the nearest kept. */
function savedHistory(entries: PaneEntry[] | undefined): TabHistoryEntry[] {
  return (entries ?? []).slice(-SAVED_HISTORY).flatMap((e) => {
    const ref = entryRef(e);
    return ref ? [{ title: e.title, ref }] : [];
  });
}
function savedTabs(w: ShellWindow): SavedTabs {
  const groups: SavedGroup[] = [];
  let active = 0;
  for (const group of w.state.groups) {
    const tabs: SavedTab[] = [];
    let shown = 0;
    for (const tab of group.tabs) {
      const view = savedView(tab.viewId);
      if (!view) continue;
      if (tab.id === group.activeTabId) shown = tabs.length;
      const panel = views.get(tab.viewId)?.panel;
      const panelView = panel && savedView(panel.viewId);
      const record = views.get(tab.viewId);
      const back = savedHistory(record?.back), forward = savedHistory(record?.forward);
      tabs.push({ view, ...(tab.pinned ? { pinned: true } : {}), ...(tab.groupTag ? { groupTag: tab.groupTag } : {}), ...(panel && panelView ? { panel: { view: panelView, ratio: panel.ratio } } : {}), ...(back.length ? { back } : {}), ...(forward.length ? { forward } : {}) });
    }
    if (!tabs.length) continue;
    if (group.id === w.state.activeGroupId) active = groups.length;
    groups.push({ tabs, active: shown, size: group.size });
  }
  const tagGroups = w.state.tagGroups?.filter((g) => groups.some((s) => s.tabs.some((t) => t.groupTag === g.id)));
  return { groups, active, ...(tagGroups?.length ? { tagGroups } : {}) };
}
function windowStateNow(): WindowState {
  const ordered = focusOrder.map((id) => shells.get(id)).filter((w): w is ShellWindow => !!w && !w.closed && !w.window.isDestroyed());
  return {
    ...windowState,
    // With no workspace window open (only the workspaces window), last time's windows stay.
    windows: !ordered.length ? windowState.windows : ordered.map((w) => ({
      workspaceId: w.workspaceId,
      bounds: w.window.getNormalBounds(),
      maximized: w.window.isMaximized(),
      fullScreen: w.window.isFullScreen(),
      sidebarWidth: w.sidebarWidth,
      tabs: savedTabs(w),
    })),
  };
}
function saveWindows() {
  if (!frozen && windowStore) windowStore.schedule(windowStateNow);
}
function freezeWindows() {
  if (frozen || !windowStore) return;
  windowState = windowStateNow();
  windowStore.writeNow(windowState);
  frozen = true;
}

/** People, journals and topics open as pages of their own; the host command that reads each. */
const ENTITY_SECTIONS = ["person", "venue", "topic", "tag", "review"];
const contentKey = (section: string, workspaceId?: string, projectId?: string, id?: string | null) =>
  section === "record" && id
    ? JSON.stringify(["record", workspaceId, id])
    : JSON.stringify([section, workspaceId || null, projectId || null, id ?? null]);
// ── Documents and presentations: org.key.office's tabs (plugins/org.key.office/main/document-tabs.ts),
// reached through its main seam; the File menu, tab actions, Save and closing come from it through
// the main-plugin points. The shell keeps a document tab's identity for its kind and restoring it.
/** One tab per file, whichever window or workspace opened it. */
const documentKey = (path: string) => JSON.stringify(["document", null, null, path]);
/** The editor a tab's document is in: its file's, else what the tab was made as. */
function formatOf(content: { path?: string; format?: OfficeKind } | undefined): OfficeKind {
  return (content?.path ? officeKind(content.path) : undefined) ?? content?.format ?? "docx";
}
/** Documents' tabs while Office is on. */
const officeTabs = () => office()?.tabs;
/** The strings of a renderer's list argument. */
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : []);
// ── Share (renderer/share, main/share.ts, docs/share.md) ──
/** What a tab's Share needs that only main knows: a PDF's file and source, a document's file
 *  and the formats File › Export has for it (the same list), the decks' print layouts, and the
 *  office actions that export (Export for Zotero / Word / Plain) when that list has no entry
 *  for them. */
async function shareInfo(view: OwnedView) {
  return { title: view.title.replace(/ •$/, ""), ...(await shareInfoOf(view)) };
}
async function shareInfoOf(view: OwnedView) {
  const content = view.content;
  if (view.kind === "pdf" && view.workspaceId) {
    const hash = view.source?.hash ?? view.id.split(":").at(-1);
    const found = await registry.invoke<{ items: { id: string; filePath?: string | null; title?: string }[] }>("store_sources", { ids: [hash], limit: 1, scope: "all" }, view.workspaceId).catch(() => ({ items: [] }));
    const source = found.items[0];
    return { kind: "pdf", documentHash: hash, sourceId: view.temp ? undefined : source?.id, path: source?.filePath ?? undefined, temp: !!view.temp, url: view.temp?.url };
  }
  // A document's file, its formats and prints: Office's, while it is on.
  const tabs = officeTabs();
  if (content?.section === "document" && tabs) return tabs.shareInfo(view);
  if (view.kind === "web" && view.web?.url) return { kind: "web", url: properUrlOf(view.web.url) };
  return { kind: content?.section ?? view.kind };
}
/** The share sheet (os.share.show) with files (as they are), a document's copy in a format, a
 *  text file made for it (a note's Markdown), links or text. The kernel decides it, writes and
 *  later removes the copies, and picks what the sheet offers; main exports a document's copy
 *  into the path the kernel gives and draws the sheet. `$decision`: the action's approval. */
async function shareSheet(w: ShellWindow, p: Record<string, any>) {
  const services = nativeServices();
  const { $decision, document, x, y, ...rest } = p;
  let decision = typeof $decision === "number" ? $decision : undefined;
  let own: number | undefined;
  const request: Record<string, unknown> = { ...rest, ...(Number.isFinite(x) && Number.isFinite(y) ? { x, y } : {}) };
  if (!decision) {
    const decided = await kernel().decide({ caller: { kind: "main" }, action: "os.share.show", params: request });
    if (decided.verdict !== "allow") throw Error(decided.verdict === "refuse" ? decided.message : "Sharing was not approved");
    decision = own = decided.id;
  }
  let outcome: "ok" | "error" = "error";
  try {
    if (document) {
      // A document's file as it is, or a copy in a format, written where the kernel says.
      const tabs = officeTabs();
      if (!tabs) throw Error(OFFICE_OFF);
      const decided = decision;
      request.paths = await tabs.shareFiles(String(document.viewId), document.format, (base, format) => kernel().os.copyPath(decided, base, format));
    }
    const result = await services.present<{ shared: boolean; filePaths: string[] }>(decision, request, { window: w.window });
    outcome = "ok";
    return result;
  } finally {
    if (own) void kernel().complete(own, outcome).catch(() => undefined);
  }
}
/** Opens (or focuses) a library list, record, note or source page in `w`. */
async function openContent(w: ShellWindow, p: any, explicit?: { groupId: string }) {
  const guard = (existing?: OwnedView) => {
    if (!explicit) return;
    const owner = existing && shellOfView(existing.id);
    const found = owner && existing && findViewTab(owner.state, existing.id);
    requireUiOpenTarget(liveShells().includes(w) ? uiHost(w).snapshot() : undefined, p.workspaceId, explicit.groupId,
      existing ? { windowId: owner?.window.id ?? -1, groupId: found?.group.id ?? "" } : undefined);
  };
  guard();
  if (!["sources", "records", "record", "note", "canvas", "highlights", "search", "inbox", "databases", "file", "terminal", "webpage", "view", ...ENTITY_SECTIONS].includes(p.section))
    throw Error("Invalid content view");
  if (p.section === "view" && (typeof p.view !== "string" || !p.view || (p.key !== undefined && typeof p.key !== "string")))
    throw Error("Choose a view");
  if (p.section === "webpage" && (typeof p.sourceId !== "string" || !p.sourceId))
    throw Error("Choose a saved page");
  if (ENTITY_SECTIONS.includes(p.section) && (typeof p.entityId !== "string" || !p.entityId))
    throw Error("Choose a person, journal or topic");
  if (p.section === "note" && (typeof p.noteId !== "string" || !p.noteId))
    throw Error("Choose a note");
  if (p.section === "canvas" && (typeof p.canvasId !== "string" || !p.canvasId))
    throw Error("Choose a canvas");
  if (p.section === "terminal" && (typeof p.folderId !== "string" || !p.folderId || (p.dir !== undefined && typeof p.dir !== "string"))) throw Error("Choose a connected folder");
  if (p.section === "file" && (typeof p.fileId !== "string" || !p.fileId))
    throw Error("Choose a file");
  if (p.section !== "sources" && !p.workspaceId)
    throw Error("Choose a workspace");
  // A library without a workspace is this window's library.
  if (p.section === "sources" && !p.workspaceId) p.workspaceId = w.workspaceId;
  // Records have one global owner even when opened through another project.
  const recordKey = contentKey(
    p.section,
    p.workspaceId,
    p.projectId,
    p.section === "record" ? p.record?.id || randomUUID() : p.section === "note" ? p.noteId : p.section === "canvas" ? p.canvasId : p.section === "file" ? p.fileId : p.section === "terminal" ? `${p.folderId}:${p.dir ?? ""}` : p.section === "view" ? `${p.view}:${p.key || randomUUID()}` : p.section === "webpage" ? p.sourceId : ENTITY_SECTIONS.includes(p.section) ? p.entityId : null,
  );
  const revealRow = (view: OwnedView) => {
    const reveal = databaseRowReveal(view.content?.record, p.reveal, randomUUID);
    if (view.content?.section === "record" && reveal) view.content.rowReveal = reveal;
  };
  const existing = [...views.values()].find((v) => v.contentKey === recordKey);
  if (existing) {
    guard(existing);
    revealRow(existing);
    focus(existing.id);
    return existing.id;
  }
  if (p.section === "record" && p.record?.id) {
    p.record = await registry.invoke("workspace_record", { id: p.record.id }, p.workspaceId);
    if (!p.record) throw Error("This item no longer exists");
  }
  const workspace = (await registry.list()).find((k) => k.id === p.workspaceId);
  const scope = p.projectId
    ? (await registry.invoke<any[]>("workspace_projects", {}, p.workspaceId)).find((project) => project.id === p.projectId)?.name
    : workspace?.name;
  const owner = [...views.values()].find((v) => v.contentKey === recordKey);
  if (owner) {
    guard(owner);
    revealRow(owner);
    focus(owner.id);
    return owner.id;
  }
  guard();
  const opened: OwnedView = {
    id: randomUUID(),
    kind: "home",
    title:
      p.section === "record"
        ? p.record?.title || `Untitled ${p.record?.kind || "page"}`
        : p.section === "note"
          ? String(p.title || "Untitled note").slice(0, 200)
          : p.section === "canvas" || p.section === "file" || p.section === "terminal" || p.section === "webpage" || p.section === "view" || ENTITY_SECTIONS.includes(p.section)
            ? String(p.title || (p.section === "view" ? "Untitled" : p.section === "terminal" ? "Terminal" : p.section === "file" ? "File" : p.section === "canvas" ? "Untitled canvas" : p.section === "person" ? "Person" : p.section === "venue" ? "Journal" : p.section === "tag" ? "Tag" : p.section === "review" ? "Systematic review" : "Topic")).slice(0, 200)
            : p.section === "highlights"
              ? "Highlights"
              : p.section === "inbox"
                ? "Inbox"
              : p.section === "databases"
                ? "Database search"
              : p.section === "search"
                ? "Search"
                : `${p.section === "records" ? "All items" : "Sources"}${scope ? ` · ${scope}` : ""}`,
    workspaceId: p.workspaceId,
    lastUsed: Date.now(),
    contentKey: recordKey,
    content: {
      section: p.section,
      workspaceId: p.workspaceId,
      projectId: p.projectId,
      record: p.record,
      rowReveal: p.section === "record" ? databaseRowReveal(p.record, p.reveal, randomUUID) : undefined,
      noteId: p.section === "note" ? p.noteId : undefined,
      canvasId: p.section === "canvas" ? p.canvasId : undefined,
      fileId: p.section === "file" ? p.fileId : undefined,
      folderId: p.section === "terminal" ? p.folderId : undefined,
      dir: p.section === "terminal" ? p.dir ?? "" : undefined,
      view: p.section === "view" ? p.view : undefined,
      key: p.section === "view" ? p.key : undefined,
      sourceId: p.section === "webpage" ? p.sourceId : undefined,
      entityId: ENTITY_SECTIONS.includes(p.section) ? p.entityId : undefined,
    },
  };
  add(opened, w, explicit ? { groupId: explicit.groupId, explicit: true } : undefined);
  return opened.id;
}
/** A view for a saved descriptor, registered but not yet placed; undefined when it cannot
 * be opened any more or is already open elsewhere (one owner per document). */
async function restoredView(saved: SavedView): Promise<OwnedView | undefined> {
  try {
    if (saved.type === "home") return homeView();
    // A document tab (an Office tab saved by an earlier version too, when it is a document).
    if (saved.type === "office") {
      if (!isDocumentPath(saved.path) || !existsSync(saved.path) || !officeHost.available()) return undefined;
      const key = documentKey(saved.path);
      if ([...views.values()].some((v) => v.contentKey === key)) return undefined;
      const view: OwnedView = { id: randomUUID(), kind: "home", title: basename(saved.path), workspaceId: saved.workspaceId, lastUsed: Date.now(), contentKey: key, content: { section: "document", workspaceId: saved.workspaceId, path: saved.path, format: officeKind(saved.path) } };
      views.set(view.id, view);
      return view;
    }
    if (saved.type === "web") {
      const url = webUrl(saved.url);
      if (!url) return undefined;
      const record = webView(url, saved.title);
      const link = saved.link;
      if (link && typeof link.workspaceId === "string" && typeof link.recordId === "string") record.link = { workspaceId: link.workspaceId, recordId: link.recordId };
      views.set(record.id, record);
      return record;
    }
    // A kept PDF reopens in the reader; one cleaned up since opens its page again, which
    // downloads it afresh.
    if (saved.type === "web-pdf") {
      const entry = await tempPdfs.get(String(saved.hash));
      const record = entry && existsSync(entry.file) ? await tempPdfView(entry).catch(() => undefined) : undefined;
      if (record && views.has(record.id)) return undefined;
      const url = webUrl(saved.url);
      const view = record ?? (url ? webView(url, saved.title) : undefined);
      if (view) views.set(view.id, view);
      return view;
    }
    if (saved.type === "pdf") {
      const id = `pdf:${saved.workspaceId}:${saved.hash}`;
      if (views.has(id)) return undefined;
      const info: any = await registry.invoke("library_source_info", { hash: saved.hash }, saved.workspaceId);
      const record: OwnedView = { id, kind: "pdf", title: saved.title || info.title, workspaceId: saved.workspaceId, source: info, viewState: saved.viewState, lastUsed: Date.now() };
      views.set(id, record);
      return record;
    }
    if (saved.type === "view") {
      if (typeof saved.view !== "string" || !saved.view) return undefined;
      const viewKey = typeof saved.key === "string" && saved.key ? saved.key : undefined;
      const key = contentKey("view", saved.workspaceId, undefined, `${saved.view}:${viewKey || randomUUID()}`);
      if ([...views.values()].some((v) => v.contentKey === key)) return undefined;
      const view: OwnedView = {
        id: randomUUID(),
        kind: "home",
        title: String(saved.title || "Untitled").slice(0, 200),
        workspaceId: saved.workspaceId,
        lastUsed: Date.now(),
        contentKey: key,
        content: { section: "view", workspaceId: saved.workspaceId, view: saved.view, key: viewKey },
      };
      views.set(view.id, view);
      return view;
    }
    const { section, workspaceId, projectId } = saved;
    let record: any;
    if (section === "record") {
      record = await registry.invoke("workspace_record", { id: saved.recordId }, workspaceId);
      if (!record) return undefined;
    }
    // Whether the item is still there, through its typed read (its TabRef kind's, F9: people,
    // venues, topics, tags and reviews too). A tab of a plugin that is turned off (its read is
    // refused with plugin_disabled) comes back as it was saved; the window draws it as "turned
    // off" with a way to turn the plugin on, and its content returns with it.
    if ((await savedTabItem((name, params) => actionCatalogue.run(name, params), saved)) === "gone") return undefined;
    const key =
      section === "source"
        ? JSON.stringify(["source", workspaceId, null, saved.sourceId])
        : contentKey(section, workspaceId, projectId, section === "record" ? saved.recordId : section === "note" ? saved.noteId : section === "canvas" ? saved.canvasId : section === "file" ? saved.fileId : section === "webpage" ? saved.sourceId : ENTITY_SECTIONS.includes(section) ? saved.entityId : null);
    if ([...views.values()].some((v) => v.contentKey === key)) return undefined;
    const view: OwnedView = {
      id: randomUUID(),
      kind: "home",
      title: (record?.title ?? saved.title ?? "Untitled").slice(0, 200),
      workspaceId,
      lastUsed: Date.now(),
      contentKey: key,
      content: { section, workspaceId, projectId, record, noteId: saved.noteId, sourceId: saved.sourceId, canvasId: saved.canvasId, fileId: saved.fileId, entityId: saved.entityId },
    };
    views.set(view.id, view);
    return view;
  } catch {
    return undefined;
  }
}
/** The workspace a tab recipe belongs to; none for the browser's pages and Home. */
function refWorkspace(ref: TabRef): string | undefined {
  return ref.type === "content" || ref.type === "pdf" || ref.type === "view" || ref.type === "office" ? ref.workspaceId : undefined;
}
/** S8 (`ui.tab.openRef`): a tab recipe opened in its workspace's window, as a search hit from
 *  another workspace opens: that window comes forward, or one opens for the workspace (its
 *  saved tabs restored first); content already open anywhere is focused where it is. A recipe of
 *  `from`'s own workspace, or of none, opens in `from`. */
async function openRef(from: ShellWindow, ref: unknown): Promise<void> {
  if (!isTabRef(ref)) throw Error("Key can't open this tab recipe");
  const show = async (w: ShellWindow) => {
    const key = tabRefKey(ref);
    const open = [...views.values()].find((v) => shellOfView(v.id) && savedView(v.id) && tabRefKey(savedView(v.id)!) === key);
    if (open) {
      focus(open.id);
      const owner = shellOfView(open.id);
      if (owner) focusShown(owner);
      return;
    }
    const record = await restoredView(ref);
    if (!record) throw Error("It is no longer there");
    add(record, w);
    layout(w);
    focusShown(w);
  };
  const workspaceId = refWorkspace(ref);
  if (!workspaceId || workspaceId === from.workspaceId) return show(from);
  if (registry.isHidden(workspaceId)) throw Error("Workspace is not registered");
  await openFromLauncher(workspaceId, { open: show });
}
/** A tab recipe opened from outside any workspace window (the launcher, the menu bar): in its
 *  workspace's window, which opens (its saved tabs first) when it is not open. */
async function openTabRef(ref: unknown): Promise<void> {
  if (!isTabRef(ref)) throw Error("Key can't open this tab recipe");
  const workspaceId = refWorkspace(ref);
  const open = liveShells().find((s) => s.workspaceId === workspaceId) ?? (workspaceId ? undefined : focusedShell());
  if (open) {
    open.window.show();
    return openRef(open, ref);
  }
  if (!workspaceId) throw Error("Open a workspace first");
  await openFromLauncher(workspaceId, { open: (w) => openRef(w, ref) });
}
/** The tabs a workspace's window had, as recipes, the shown tab of each group first. */
function savedTabRefs(tabs: SavedTabs | undefined): TabRef[] {
  if (!tabs) return [];
  return tabs.groups.flatMap((g) => [g.tabs[g.active], ...g.tabs.filter((_, i) => i !== g.active)]).filter((t): t is SavedTab => !!t).map((t) => t.view as TabRef);
}
/** The launcher's and the menu bar's Add (main/add-identifier.ts). */
const addIdentifierDeps: AddDeps = {
  invoke: (command, args, workspaceId) => registry.invoke(command, args, workspaceId),
  action: (name, params) => actionCatalogue.run(name, params),
  findPdf: () => appSettings.get().findPdfOnAdd === true,
};
/** A saved tab's view, with its reader's panel when it had one open. */
async function restoredTab(saved: SavedTab): Promise<WorkspaceTab | undefined> {
  const view = await restoredView(saved.view);
  if (!view) return undefined;
  // S2: Back and Forward pick up where they were (as recipes: each opens again when stepped to).
  const back = tabHistory(saved.back), forward = tabHistory(saved.forward);
  if (back.length) view.back = back;
  if (forward.length) view.forward = forward;
  if (saved.panel && (view.kind === "pdf" || view.content?.section === "webpage")) {
    const panel = await restoredView(saved.panel.view);
    if (panel) view.panel = { viewId: panel.id, ratio: Math.min(0.8, Math.max(0.2, saved.panel.ratio)) };
  }
  return { ...singleWorkspaceTab(view.id), ...(saved.pinned === true ? { pinned: true } : saved.groupTag ? { groupTag: saved.groupTag } : {}) };
}
/** Adds a saved arrangement's groups to `w` (after any it has), skipping what can no longer be opened. */
async function restoreTabs(w: ShellWindow, saved: SavedTabs) {
  const restored = await Promise.all(saved.groups.map((g) => Promise.all(g.tabs.map(restoredTab))));
  if (w.closed) return;
  const groups: TabGroup[] = [];
  let focused: string | undefined;
  // S7: the saved tab groups come back under fresh ids, so they never merge with this window's.
  const tagIds = new Map((saved.tagGroups ?? []).map((g) => [g.id, randomUUID()]));
  const tagGroups = (saved.tagGroups ?? []).map((g) => ({ ...g, id: tagIds.get(g.id)! }));
  restored.forEach((tabs, index) => {
    const kept = tabs.filter((t): t is WorkspaceTab => !!t).map((t) => (t.groupTag ? (tagIds.has(t.groupTag) ? { ...t, groupTag: tagIds.get(t.groupTag)! } : withoutTag(t)) : t));
    if (!kept.length) return;
    const group = newTabGroup(kept, saved.groups[index].size);
    group.activeTabId = (tabs[saved.groups[index].active] ?? kept[0]).id;
    groups.push(group);
    if (index === saved.active || !focused) focused = group.id;
  });
  if (!groups.length) return;
  const existing = w.state.groups.filter((g) => g.tabs.length);
  // Groups already here keep their share; the restored ones share what is left.
  const scale = existing.length ? 0.5 : 1;
  w.state = normalizeTabs({
    groups: [...existing.map((g) => ({ ...g, size: g.size * (1 - scale) })), ...groups.map((g) => ({ ...g, size: g.size * scale }))],
    activeGroupId: focused!,
    tagGroups: [...(w.state.tagGroups ?? []), ...tagGroups],
  });
}
/** Moves a tab, with its live views, to another window (a new one by default). */
function moveTab(from: ShellWindow, tabId: string, to?: ShellWindow, at?: { x: number; y: number }) {
  const found = findTab(from.state, tabId);
  if (!found) return;
  if (!to && allTabs(from.state).length === 1 && liveShells().length === 1) return;
  from.state = closeWorkspaceTab(from.state, tabId);
  // Tab groups belong to a window: a tab that leaves its window leaves its group.
  const tab = withoutTag({ ...found.tab });
  if (to) {
    to.state = addWorkspaceTab(to.state, tab);
    layout(to);
    to.window.focus();
  } else {
    const opened = createShell({ tabs: [tab], workspaceId: from.workspaceId });
    if (at) opened.window.setPosition(Math.round(at.x), Math.round(at.y));
  }
  if (!allTabs(from.state).length) from.window.close();
  else layout(from);
}
/** Saved web pages (plugins/org.key.web/main) while web is on. */
const webPages = () => appPlugins.service<WebPages>("org.key.web.pages");
const WEB_OFF = "Web is turned off in Settings › Plugins.";
/** Saves the focused browser tab's page to the window's library, offline (web's web-sources.ts). */
async function savePageToLibrary() {
  const w = focusedShell();
  const v = w && views.get(activeViewId(w) ?? "");
  if (v?.kind !== "web" || !v.view || !w.workspaceId) return;
  try {
    const pages = webPages();
    if (!pages) throw Error(WEB_OFF);
    const saved = await pages.save(v.view.webContents, w.workspaceId);
    emitTo(w, "browser-notice", { message: saved.existing ? "Saved again to your library" : "Saved to your library" });
  } catch (error) {
    emitTo(w, "browser-notice", { message: couldNot("save the page", error) });
  }
}
/** Passages sent from a PDF selection to a source's note, until its page takes them. */
const pendingAppends = new Map<string, { text: string; page: number; color?: string }[]>();
async function openSourcePage(
  w: ShellWindow,
  p: { workspaceId: string; sourceId: string; title?: string; read?: boolean; pdf?: any },
) {
  const key = JSON.stringify(["source", p.workspaceId, null, p.sourceId]);
  let page = [...views.values()].find((v) => v.contentKey === key);
  if (!page) {
    page = {
      id: randomUUID(),
      kind: "home",
      title: String(p.title || "Untitled").slice(0, 200),
      workspaceId: p.workspaceId,
      lastUsed: Date.now(),
      contentKey: key,
      content: { section: "source", workspaceId: p.workspaceId, sourceId: p.sourceId },
    };
    views.set(page.id, page);
  }
  if (!p.read || !p.pdf?.documentHash) {
    if (shellOfView(page.id)) focus(page.id);
    else add(page, w);
    return;
  }
  await sourceOpen({ ...p.pdf, workspaceId: p.workspaceId }, undefined, undefined, w);
  const pdf = views.get(`pdf:${p.workspaceId}:${p.pdf.documentHash}`);
  // The page joins the reader's tab as its panel, leaving any tab it had.
  if (pdf && shellOfView(pdf.id)) dockPanel(pdf, page);
}
function windowLabel(w: ShellWindow) {
  const name = knownWorkspaces.find((k) => k.id === w.workspaceId)?.name ?? "Key";
  const titles = allTabs(w.state).map((t) => views.get(t.viewId)?.title ?? "Key");
  return `${name}: ${titles.slice(0, 3).join(", ")}${titles.length > 3 ? "…" : ""}`;
}
/** Runs a tab command on the focused window's focused group's active tab. */
function onActiveTab(run: (w: ShellWindow, tabId: string, viewId: string) => void) {
  return () => {
    const w = focusedShell();
    const tab = w && activeWorkspaceTab(w.state);
    if (tab) run(w, tab.id, activeViewId(w) ?? tab.viewId);
  };
}
/** Cmd-1…9: a tab of the focused group (negative: its last). */
function selectTab(index: number) {
  const w = focusedShell();
  const tabs = w ? activeGroup(w.state).tabs : [];
  const tab = index < 0 ? tabs.at(-1) : tabs[index];
  if (!w || !tab) return;
  w.state = activateWorkspaceTab(w.state, tab.id);
  layout(w);
  // Keys follow the tab; left on a view now hidden, focus could land in another group's view.
  focusShown(w);
}
/** Ctrl-Tab: the window's tabs in most-recently-used order (main/tab-switcher.ts). */
const tabSwitcher = new TabSwitcher<ShellWindow>({
  order: (w) => switcherOrder(w.mru ?? [], allTabs(w.state).map((t) => t.id)),
  activate: (w, tabId) => {
    if (!findTab(w.state, tabId)) return;
    w.state = activateWorkspaceTab(w.state, tabId);
    layout(w);
    focusShown(w);
  },
  close: (w, tabId) => closeTab(w, tabId),
  restoreFocus: (w) => focusShown(w),
  focusShell: (w) => w.window.webContents.focus(),
  send: (w, event) => emitTo(w, "tab-switcher", event),
  capture: (w) => (w.globalOverlay ? Promise.resolve([]) : captureOverlayFrames(w)),
  cover: (w, covered) => {
    if (covered ? w.globalOverlay : w.globalOverlay !== "tab-switcher") return;
    w.globalOverlay = covered ? "tab-switcher" : undefined;
    w.overlayCaptureKey = covered ? overlayKey(w) : "";
    if (!covered) ++w.overlayCaptureSequence;
    layout(w);
  },
});
/** Previous / next tab of the focused group. */
function stepTab(delta: number) {
  const w = focusedShell();
  const group = w && activeGroup(w.state);
  if (!group?.tabs.length) return;
  const at = group.tabs.findIndex((t) => t.id === group.activeTabId);
  selectTab((at + delta + group.tabs.length) % group.tabs.length);
}
const rendererCommands = new Map<number, MenuCommand[]>();
/** S9: each shell renderer's plugin and editor menu-bar entries (renderer/contributions/menubar.ts). */
const rendererMenubar = new Map<number, MenubarEntry[]>();
/** The menu bar as last built, for ui.menubar.get. */
let currentMenubar: MenuItemConstructorOptions[] = [];
function refreshMenu() {
  baseMenu();
  keyTray?.refresh();
}
/** S6: Key's icon in the menu bar or notification area (Settings › General), while it is on. */
let keyTray: KeyTray | undefined;
/** The icon: the logo's mark, a template image on a Mac (tinted by the system), the logo's teal elsewhere. */
function trayIcon(frame?: TrayFrame) {
  const image = nativeImage.createEmpty();
  const mac = process.platform === "darwin";
  const size = 16;
  const rgb = mac ? ([0, 0, 0] as const) : ([0x17, 0x78, 0x78] as const);
  for (const scale of [1, 2]) image.addRepresentation({ scaleFactor: scale, width: size * scale, height: size * scale, buffer: trayBitmap(size * scale, rgb, frame) });
  if (mac) image.setTemplateImage(true);
  return image;
}
function startTray() {
  keyTray = new KeyTray(
    {
      platform: process.platform,
      quickCapture: () => quickCapture(),
      search: () => {
        const front = liveShells().length ? focusedShell() : undefined;
        if (!front) return void launcher?.show();
        if (front.window.isMinimized() || !front.window.isVisible()) front.window.show();
        front.window.focus();
        emitTo(front, "command", "search");
      },
      recent: () => launcher?.recentItems(8) ?? [],
      showWorkspaces: () => launcher?.show(),
      show: showKey,
      settings: () => openKeySettings(),
      // macOS: a click opens the menu bar panel (main/tray-panel.ts), a right-click this menu.
      ...(process.platform === "darwin" ? { panel: (bounds: Electron.Rectangle) => (trayPanel ??= startTrayPanel()).toggle(bounds) } : {}),
      quit: () => app.quit(),
    },
    { createTray: (image) => new Tray(image as Electron.NativeImage), image: trayIcon, menu: (template) => Menu.buildFromTemplate(template) },
  );
  keyTray.sync(appSettings.get().menuBarExtra === true);
  if (process.platform === "darwin") trayPanel ??= startTrayPanel();
}
/** Brings Key forward: its front window (shown again if minimised there), else the workspaces window. */
function showKey() {
  const front = liveShells().length ? focusedShell() : undefined;
  if (!front) return void launcher?.show();
  front.window.show();
  front.window.focus();
}
/** Settings, from the menu bar: in the front window, else in the workspaces window. */
function openKeySettings() {
  app.focus({ steal: true });
  const front = liveShells().length ? focusedShell() : undefined;
  if (!front) return void launcher?.request("settings");
  front.window.show();
  front.window.focus();
  emitTo(front, "open-settings");
}
/** The menu bar panel and the icon's states (main/tray-panel.ts). */
let trayPanel: TrayPanel | undefined;
function startTrayPanel() {
  return new TrayPanel({
    run: (name, params) => actionCatalogue.run(name, params),
    workspaces: async () => (await registry.list()).map((w) => ({ id: w.id, name: w.name })),
    lastWorkspace: () => (liveShells().length ? focusedShell()?.workspaceId : undefined) ?? windowState.recent.find((r) => knownWorkspaces.some((k) => k.id === r)) ?? knownWorkspaces[0]?.id,
    isRunning: (id) => registry.isRunning(id),
    openSource: async (workspaceId, sourceId, title) => {
      await openTabRef({ type: "content", section: "source", workspaceId, sourceId, title });
      app.focus({ steal: true });
    },
    add: async (workspaceId, text, options) => {
      const outcome = await addIdentifier(addIdentifierDeps, workspaceId, text, options);
      emit("library-changed");
      return outcome;
    },
    invoke: async (command, args, workspaceId) => {
      const out = await registry.invoke<any>(command, args, workspaceId);
      if (command === "web_find_pdf" && (out?.status === "attached" || out?.savedPage)) emit("library-changed");
      return out;
    },
    saveNote: (workspaceId, text) => saveCapture(text, workspaceId),
    openKey: () => {
      app.focus({ steal: true });
      showKey();
    },
    settings: () => openKeySettings(),
    quit: () => app.quit(),
    zotero: () => ({ on: appSettings.get().zoteroSync === true && appPlugins.isActive("org.key.zotero"), syncing: zoteroSyncing }),
    active: () => !!keyTray?.shown,
    onState: (state) => keyTray?.setState(state),
    load: (win) => (process.env.ELECTRON_RENDERER_URL ? void win.loadURL(`${process.env.ELECTRON_RENDERER_URL}#tray`) : void win.loadFile(join(renderer, "index.html"), { hash: "tray" })),
    webPreferences: WINDOW_OPTIONS.webPreferences,
  });
}
function baseMenu() {
  // The workspaces window, in front or alone, has a menu of its own: nothing here acts on a
  // workspace window behind it.
  if (launcher && (launcher.isFocused() || !liveShells().length)) {
    Menu.setApplicationMenu(Menu.buildFromTemplate(launcher.menu({ editMenu: { role: "editMenu" }, openSettings: () => launcher?.request("settings") })));
    launcher.updateDock();
    return;
  }
  launcher?.updateDock();
  const recent = [
    ...windowState.recent.map((id) => knownWorkspaces.find((k) => k.id === id)).filter((k): k is WorkspaceInfo => !!k),
    ...knownWorkspaces.filter((k) => !windowState.recent.includes(k.id)),
  ];
  const current = focusedShell()?.workspaceId;
  const workspaceItems = (newWindow: boolean): MenuItemConstructorOptions[] =>
    recent.length
      ? recent.map((k) => ({
          label: k.name,
          type: newWindow ? ("normal" as const) : ("radio" as const),
          checked: !newWindow && k.id === current,
          click: () => {
            const w = focusedShell();
            if (w) void switchWorkspace(w, k.id, newWindow).catch((e) => emit("operation-error", String(e)));
          },
        }))
      : [{ label: "No workspaces", enabled: false }];
  const commands = rendererCommands.get(focusedShell()?.window.webContents.id) ?? [];
  const tab = onActiveTab;
  // S9: the menus are main/menubar's, one file each; this is what they ask of the shell.
  const host: MenubarHost = {
    platform: process.platform,
    command: (id) => emitTo(focusedShell(), "command", id),
    emit: (channel, payload) => emitTo(focusedShell(), channel, payload),
    workspaceItems,
    ...(launcher
      ? { launcher: { newWorkspace: () => launcher?.request("new"), openWorkspaceMenu: () => launcher!.openWorkspaceMenu(), showAll: () => launcher?.show(), windowMenu: () => launcher!.windowMenu() } }
      : {}),
    pluginItems: (slot) => appPlugins.menuItems(slot),
    file: {
      newTab: () => home(),
      newWindow: () => void createShell(),
      open: () => void importSources(),
      save: (asNew) => {
        const w = focusedShell();
        const id = activeViewId(w);
        const view = views.get(id ?? "");
        if (!asNew && view?.content?.section === "record") emitTo(w, "save-content", id);
        else if (view) void saveTabContent(w, view, asNew);
      },
      savePage: () => {
        const w = focusedShell();
        if (w && !w.window.isDestroyed() && w.window.webContents.isFocused()) return emitTo(w, "command", "duplicate");
        void savePageToLibrary();
      },
      moveTabToNewWindow: () => {
        const w = focusedShell();
        const t = activeWorkspaceTab(w.state);
        if (t) moveTab(w, t.id);
      },
      closeTab: tab((w, tabId) => void closeTab(w, tabId)),
      closeOtherTabs: tab((w, tabId) => void closeTabs(w, tabsToClose(w.state, tabId, "others"))),
      closeGroup: () => {
        const w = focusedShell();
        if (w) void closeTabs(w, activeGroup(w.state).tabs.map((t) => t.id));
      },
      closeWindow: () => focusedShell()?.window.close(),
    },
    edit: {
      history: (undo) => {
        const w = focusedShell();
        const focused = webContents.getFocusedWebContents() ?? (w && views.get(activeViewId(w) ?? "")?.view?.webContents) ?? w?.window.webContents;
        routeDatabaseHistory(w && views.get(activeViewId(w) ?? "")?.content, undo,
          (value) => w.window.webContents.send("database-history", value),
          (value) => value ? focused?.undo() : focused?.redo());
      },
    },
    view: {
      splitRight: tab((w, tabId) => splitRight(w, tabId)),
      focusGroup: (s) => focusedShell() && focusGroupBeside(focusedShell(), s),
      moveToGroup: (s) => tab((w) => moveToGroup(w, s))(),
      equalizeGroups: () => {
        const w = focusedShell();
        if (!w) return;
        w.state = equalizeGroups(w.state);
        layout(w);
      },
      history: (step) => tab((w, _tab, viewId) => stepHistory(w, viewId, step))(),
      stepTab: (step) => stepTab(step),
      allTabs: () => focusedShell() && tabSwitcher.open(focusedShell()),
      pinTab: tab((w, tabId) => pinTab(w, tabId, !findTab(w.state, tabId)?.tab.pinned)),
      selectTab: (index) => selectTab(index),
      reload: () => {
        const w = focusedShell();
        const active = w && views.get(activeViewId(w) ?? "");
        if (active?.kind === "web" && active.view) active.view.webContents.reload();
        else (BrowserWindow.getFocusedWindow() ?? w?.window)?.webContents.reload();
      },
    },
    go: { reopenClosed: () => void reopenClosed(focusedShell()) },
    window: {
      tabGroups: () => {
        const w = focusedShell();
        return (w?.state.tagGroups ?? []).map((g) => ({ id: g.id, name: g.name, color: g.color, collapsed: !!g.collapsed, tabs: tagGroupTabs(w.state, g.id).length }));
      },
      canGroupActiveTab: () => {
        const t = focusedShell() && activeWorkspaceTab(focusedShell().state);
        return !!t && !t.pinned;
      },
      groupActiveTab: () => {
        const w = focusedShell();
        const t = w && activeWorkspaceTab(w.state);
        if (!t || t.pinned) return;
        const made = tagTabs(w, [t.id], undefined);
        if (made) emitTo(w, "tab-group-edit", { groupTag: made });
      },
      showGroup: (id) => {
        const w = focusedShell();
        const first = w && tagGroupTabs(w.state, id)[0];
        if (!first) return;
        if (w.state.tagGroups?.find((g) => g.id === id)?.collapsed) w.state = updateTagGroup(w.state, id, { collapsed: false });
        w.state = activateWorkspaceTab(w.state, first);
        layout(w);
        focusShown(w);
      },
      foldGroup: (id, collapsed) => focusedShell() && tagGroupUpdate(focusedShell(), id, { collapsed }),
      renameGroup: (id) => emitTo(focusedShell(), "tab-group-edit", { groupTag: id }),
      newTabInGroup: (id) => focusedShell() && newTabInTag(focusedShell(), id),
      removeGroup: (id, close) => void (focusedShell() && tagGroupRemove(focusedShell(), id, close)),
    },
  };
  const entries = rendererMenubar.get(focusedShell()?.window.webContents.id) ?? [];
  const template = projectCommandMenus<MenuItemConstructorOptions>(menubarTemplate(host, entries, helpMenu<MenuItemConstructorOptions>(commands)), commands, appSettings?.get().keyboard?.keymap ?? {}, process.platform === "darwin" ? "mac" : process.platform === "win32" ? "windows" : "linux", (id) => emitTo(focusedShell(), "command", id), TITLED);
  currentMenubar = template;
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}
// Files given to Key (Finder's Open With, a double-click when Key is the default app, the Dock
// icon): a document opens where it is, in a tab of the front workspace (docs/office/decisions.md:
// Key doesn't copy or import it; inside a linked folder or as a library source's file it is that
// file). Anything else joins the front workspace's library; with no workspace open, the
// workspaces window asks which one. On a cold start macOS sends these before the app is ready:
// they wait until the first window has loaded (main/finder-files.ts's OpenFileQueue).
const givenFiles = new OpenFileQueue((path) => {
  const w = focusedShell();
  // A document opens in the editor; anything else joins the library.
  const tabs = officeTabs();
  if (w && isDocumentPath(path) && tabs?.available()) {
    try {
      tabs.open(w, { path });
    } catch (e) {
      emit("operation-error", String(e));
    }
    return;
  }
  if (w?.workspaceId)
    void registry
      .invoke("store_import_files", { paths: [path], collectionId: null }, w.workspaceId)
      .then(() => {
        emit("library-changed");
        void openContent(w, { section: "sources", workspaceId: w.workspaceId }).then(() => layout(w));
      })
      .catch((e) => emit("operation-error", String(e)));
  else launcher?.takeFiles([path]);
});
/** The shell's early part, at module evaluation (main/kernel-services.ts): what must listen
 *  before the app is ready, in the order main's entry always had it. */
function early(lent: KernelEarly): ShellHooks {
  ({ bus, appPlugins } = lent);
  // Background lookups filled sources in: library readers take their new titles.
  bus.on((event) => void refreshReaderTitles(event.workspaceId!), (event) => event.name === "library.sources.changed" && !!event.workspaceId);
  listenForDeepLinks();
  app.on("second-instance", () => {
    const w = focusedShell();
    if (!w && launcher) launcher.show();
    else if (w) {
      if (w.window.isMinimized()) w.window.restore();
      w.window.show();
      w.window.focus();
    }
  });
  app.on("before-quit", () => {
    quitRequested = true;
    // Ignore All words leave Chromium's (and macOS's) dictionary with the session.
    void spelling?.stop();
    // Before any window starts closing its tabs.
    freezeWindows();
  });
  // On a Mac, Key stays open with the workspaces window closed too (the Dock icon brings it back).
  app.on("window-all-closed", () => {
    // S6: with Key in the menu bar or notification area it keeps running there.
    if (keyTray?.shown) return;
    if (!launcherMode || process.platform !== "darwin") app.quit();
  });
  app.on("activate", () => {
    if (launcherMode && launcher && !liveShells().length && !launcher.isOpen()) launcher.show();
  });
  app.on("open-file", (event, path) => {
    event.preventDefault();
    givenFiles.add(path);
  });
  return {
    windows: () => liveShells().map((w) => w.window),
    frontContents: () => (liveShells().length ? focusedShell() : undefined)?.window.webContents,
    focusedWorkspace: () => focusedShell()?.workspaceId,
    openWorkspaces: () => liveShells().map((w) => w.workspaceId).filter((id): id is string => !!id),
    ownsAppSurface: (sender) => Boolean(shellBySender(sender) || [...views.values()].some((v) => v.kind !== "web" && v.view?.webContents.id === sender)),
    /** The frontmost workspace window, brought forward (one is opened when none is): where a
     *  client's call of a `shellOnly` action runs. */
    frontWindow: (): number => {
      const w = liveShells().length ? focusedShell() : createShell({ workspaceId: knownWorkspaces[0]?.id });
      if (w.window.isMinimized()) w.window.restore();
      w.window.show();
      return w.window.id;
    },
    knownWorkspaces: () => knownWorkspaces,
    refreshWorkspaces,
    launcherChanged: () => launcher?.changed(),
    followSharedFiles,
    ui: new UiActions({
      windows: () => liveShells().map(uiHost),
      menubar: () => menubarTree(currentMenubar),
      renderer: (name, params) => rendererActionRouter.run(name, params),
      // ui.tab.open reports an id that names nothing; each read answers null when absent.
      exists: async (workspaceId, kind, id) => {
        const read = { source: "library.source.get", note: "note.get", canvas: "library.canvas.get" }[kind];
        return actionCatalogue.run(read, { workspaceId, id }).then((item) => item != null, () => undefined);
      },
      // A sandboxed plugin's file handles: the item's file, as the workspace's host knows it.
      resolveFiles: (handles) => Promise.all(handles.map(async (h) => {
        const found = await registry.invoke<{ items: { id: string; filePath?: string | null }[] }>("store_sources", { ids: [h.itemId], limit: 1, scope: "all" }, h.workspaceId);
        const path = found.items[0]?.filePath;
        if (!path) throw new ActionRunError({ action: "os", code: "not_found", message: `Item ${h.itemId} has no file` });
        return path;
      })),
    }),
  };
}
/** The shell's start, once the kernel's services run (main/index.ts): its own services, the
 *  windows, menus and IPC, in the order main's entry always started them. */
async function start(services: KernelServices): Promise<unknown> {
  ({ themes, kernelClient, nativePlugins, registry, workspaceParent, actionCatalogue, officeActions, pluginHost, appSettings } = services);
  const { notifyCommand, workspaceActions, runtimeGate, wasmManifests } = services;
  ipcMain.on("key:native-edit-history", (event, undo: unknown) => {
    if (undo === true) event.sender.undo();
    else if (undo === false) event.sender.redo();
  });
  watchPowerState((command, args) => void registry.broadcast(command, args).catch(() => undefined));
  serveNoteMedia(registry, (id) => themes.font(id));
  tempPdfs = new TempPdfs(browserCache(), { workspace: scratchWorkspace, invoke: (c, a, id) => registry.invoke(c, a, id) });
  // What PDF's main half (plugins/org.key.pdf/main/plugin.ts) is lent for Find PDF's pages.
  appPlugins.provideHost("org.key.shell.findPdf", {
    directory: join(browserCache(), "find-pdf-pages"),
    invoke: (c, a, id) => registry.invoke(c, a, id),
    changed: () => {
      for (const v of views.values()) if (v.findPdf && v.pdfFor) void findPdfLandedSnapshot(v);
    },
    readAloudCommand: () => appSettings.get().reader.readAloud.command,
  } satisfies FindPdfAppServices);
  void tempPdfs.list().catch(() => undefined);
  browserService = new BrowserService((id) => tempPdfs.incomingPath(id), {
    pdf: (contents, file) => void openDownloadedPdf(contents, file),
    started: (contents) => findPdfSaving(contents),
    file: (_contents, path, ok) => emit("browser-notice", { message: ok ? `Downloaded “${basename(path)}” to Downloads` : `The download of “${basename(path)}” did not finish`, path: ok ? path : undefined }),
  });
  // Library proxies (the person's own, from Zotero and its browser connector): kept and
  // imported for the addresses Find PDF opens in the person's browser (access-route.ts).
  // Key's own browser does not go through them any more: it is used where a page or PDF
  // opens as it is (on campus, open access). Hence the store without its routing.
  proxyService = await new ProxyService(join(app.getPath("userData"), "library-proxies.json"), false).load();
  proxyService.onChange(() => emit("proxies-changed"));
  // Zotero's proxies are looked for by themselves, shortly after the start (read only).
  if (!isTestRun()) setTimeout(() => void importLibraryProxies({ follow: true }).catch(() => undefined), 8000);
  // The browser extension's way into Key, lent to the browser bridge (org.key.browser-bridge,
  // which owns the local connection and starts it). Not in test runs: they must not listen
  // on the extension's fixed local address.
  const extensionFolder = (kind: "chrome" | "firefox") => app.isPackaged ? join(process.resourcesPath, "browser-extension", kind) : join(resolve(app.getAppPath(), "../.."), "extensions/key-browser/dist", kind);
  appPlugins.provideHost(BROWSER_EXTENSION_SEAM, {
    listen: !isTestRun(),
    file: join(app.getPath("userData"), "browser-bridge.json"),
    incoming: join(browserCache(), "from-browser"),
    developmentReload: !app.isPackaged || process.env.KEY_BROWSER_EXTENSION_RELOAD === "1",
    extensionFolder,
    reveal: (path) => systemShell.showItemInFolder(path),
    workspaces: () => knownWorkspaces.map(({ id, name }) => ({ id, name })),
    invoke: (c, a, w) => registry.invoke(c, a, w),
    action: (name, params) => actionCatalogue.run(name, params),
    workspace: (requested) => {
      const id = requested || focusedShell()?.workspaceId || windowState.recent.find(id => knownWorkspaces.some(w => w.id === id)) || knownWorkspaces[0]?.id;
      const workspace = knownWorkspaces.find(w => w.id === id);
      if (!workspace) throw Error("Open a workspace in Key first");
      return workspace;
    },
    changed: () => emit("library-changed"),
    theme: () => themes.extensionTheme(),
    ...contributionsApi(new BrowserContributions({
      // The add-on's plugin contributions (K8): data only, run in Key, granted per site.
      manifests: async () => {
        const on = new Set((await kernelClient!.plugins()).plugins.filter((p) => p.state !== "disabled" && p.state !== "declared").map((p) => p.id));
        const workers = pluginHost ? pluginHost.runtime.runningIds().map((id) => pluginHost!.runtime.manifest(id) as unknown as BrowserManifest | undefined).filter((m): m is BrowserManifest => !!m) : [];
        return [...wasmManifests(), ...workers].filter((m) => on.has(m.id));
      },
      kernel: kernelClient!, gate: runtimeGate,
      confirm: async (plugin, origin, capabilities) => (await dialog.showMessageBox({
        type: "question", buttons: ["Allow", "Don’t Allow"], defaultId: 0, cancelId: 1,
        message: `Allow “${plugin}” on ${new URL(origin).host}?`,
        detail: `It can ${capabilityPhrase(capabilities)} on this site. Key remembers your answer for this site.`,
      })).response === 0,
    })) as Pick<BrowserExtensionHost, "contributions" | "contribute">,
  } satisfies BrowserExtensionHost);
  // Institutional access (org.key.access's main half) fetches PDFs through the browser bridge
  // (org.key.browser-bridge's own seam), Key's own browser and the person's proxies; the
  // browser shell lends the last two, the settings and the notices as a seam.
  const running = () => {
    if (!proxyService) throw Error("The browser is still starting");
    return proxyService;
  };
  appPlugins.provideHost("org.key.browser.access", {
    routing: !isTestRun(),
    settings: () => appSettings.get().access,
    // Said in every window of Key, until it is over (the plugin's notice), and by the system.
    needsYou: (need) => {
      emit("access-needs-you", need);
      accessNotification(need);
    },
    // The person's own library proxy (from Zotero) for the site, when they have one.
    savedProxy: (url) => {
      const proxy = proxyService && proxyForHost(proxyService.data.proxies, hostOfUrl(url));
      const through = proxy && toProxy(proxy, url);
      return through ? { url: through, name: proxy.name } : undefined;
    },
    // Key's own browser, off screen: the PDF where the page gives it as it is.
    direct: async (url) => {
      const file = await browserService.downloadPdf(url, { timeoutMs: 25_000 }).catch(() => undefined);
      return file?.path;
    },
    proxies: async () => running().snapshot(),
    importProxies: (options) => importLibraryProxies(options),
    // The person's own proxies and how Key's browser uses them (Settings, smokes).
    setProxyPrefs: async (prefs) => running().setPrefs(prefs),
    saveProxy: async (proxy) => running().saveProxy(proxy),
    removeProxy: async (id) => running().removeProxy(id),
    proxyNetwork: async (op) => running().networkOp(op),
  } satisfies BrowserAccessSeam);
  // Sign-ins in browser tabs (browser/sign-in.ts): a linked project's comes over from the
  // person's browser; any other page that needs one goes to that browser and comes back.
  signInService = new SignInService(() => ({ browser: appSettings.get().signInBrowser }), {
    browser: () => bridgeConnection()?.connected()?.name,
    run: (contents, url, title) => captureInBrowser(contents, url, title),
  });
  signInService.install();
  // Smokes drive the headless API directly.
  if (process.env.KEY_BROWSER_SMOKE)
    Object.assign(globalThis, {
      keyBrowser: { service: browserService, temp: tempPdfs, clean: cleanTempPdfs, network: (name: string | null) => (simulateNetwork(name), proxyService?.refreshNetwork()) },
    });
  // Harden Key's defaultSession: deny device/display/media prompts, allow clipboard only for app pages,
  // and set a baseline CSP on Key's own renderer documents.
  const isAppOrigin = (url: string) => {
    if (url.startsWith("file://")) return true;
    const devUrl = process.env.ELECTRON_RENDERER_URL;
    if (!devUrl) return false;
    try {
      return new URL(url).origin === new URL(devUrl).origin;
    } catch {
      return false;
    }
  };
  const DEFAULT_ALLOWED_PERMISSIONS = new Set(["clipboard-read", "clipboard-sanitized-write"]);
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback) => {
    callback(DEFAULT_ALLOWED_PERMISSIONS.has(permission) && isAppOrigin(contents.getURL()));
  });
  session.defaultSession.setPermissionCheckHandler((_contents, permission, requestingOrigin) => {
    return DEFAULT_ALLOWED_PERMISSIONS.has(permission) && isAppOrigin(requestingOrigin);
  });
  session.defaultSession.setDevicePermissionHandler(() => false);
  session.defaultSession.setDisplayMediaRequestHandler((_request, callback) => callback({}));
  const devMode = !app.isPackaged && !!process.env.ELECTRON_RENDERER_URL;
  const appCsp = [
    "default-src 'self' key-media: data: blob:",
    `script-src 'self' 'wasm-unsafe-eval'${devMode ? " 'unsafe-inline'" : ""}`,
    "style-src 'self' 'unsafe-inline' key-media:",
    "img-src 'self' key-media: data: blob: https: http:",
    "media-src 'self' key-media: data: blob: https: http:",
    "font-src 'self' key-media: data:",
    "worker-src 'self' blob:",
    "frame-src 'self' https://www.youtube-nocookie.com https://player.vimeo.com blob: data:",
    `connect-src 'self' key-media: data: blob: https://www.youtube.com https://vimeo.com${devMode ? " ws://localhost:* http://localhost:* ws://127.0.0.1:* http://127.0.0.1:*" : ""}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join("; ");
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    if (details.resourceType !== "mainFrame" || !isAppOrigin(details.url)) return callback({});
    const headers = { ...(details.responseHeaders ?? {}) };
    if (!Object.keys(headers).some((k) => k.toLowerCase() === "content-security-policy")) {
      headers["Content-Security-Policy"] = [appCsp];
    }
    callback({ responseHeaders: headers });
  });
  // Pages of the app itself (the shell, readers, editors) never become browsers: a link
  // they open, or follow away from the app, opens as a browser tab.
  app.on("web-contents-created", (_event, contents) => {
    contents.on("will-attach-webview", (event) => event.preventDefault());
    if (creatingPage() || contents.session === browserSession() || isLockedDownSession(contents.session)) return;
    contents.setWindowOpenHandler(({ url }) => {
      openLink(url);
      return { action: "deny" };
    });
    contents.on("will-navigate", (event) => {
      const current = contents.getURL();
      if (!current || current === "about:blank") return;
      if (webUrl(event.url)) {
        try {
          if (new URL(current).origin === new URL(event.url).origin) return;
        } catch {
          /* no page yet */
        }
        event.preventDefault();
        openLink(event.url);
        return;
      }
      // Allow in-page hash navigation on the same loaded local file.
      if (event.url.startsWith("file://") && current.startsWith("file://") && event.url.split("#")[0] === current.split("#")[0]) return;
      event.preventDefault();
    });
  });
  const cleanupEvery = Math.max(1000, Math.min(60 * 60_000, (Number(process.env.KEY_BROWSER_TEMP_TTL_MS) || DEFAULT_TTL) / 2));
  setTimeout(() => void cleanTempPdfs().catch(() => undefined), Math.min(15_000, cleanupEvery));
  setInterval(() => void cleanTempPdfs().catch(() => undefined), cleanupEvery).unref();
  // An attempt open in a tab never times out; closed ones go after a while.
  const openAttempts = () => [...views.values()].flatMap((v) => (v.pdfFor && v.findPdf ? [v.pdfFor] : []));
  setInterval(() => void findPdfPages()?.cleanup(undefined, openAttempts()).catch(() => undefined), 60 * 60_000).unref();
  setTimeout(() => void findPdfPages()?.cleanup(undefined, openAttempts()).catch(() => undefined), 20_000);
  // What web's main half (plugins/org.key.web/main/plugin.ts) is lent for saved web pages.
  appPlugins.provideHost("org.key.shell.web", {
    invoke: (c, a, w) => registry.invoke(c, a, w),
    page: (id) => {
      const v = views.get(id);
      return v?.kind === "web" && v.view && !v.view.webContents.isDestroyed() ? v.view.webContents : undefined;
    },
    changed: () => emit("library-changed"),
    load: (url, work) => browserService.withLoadedPage(url, work),
  } satisfies WebAppServices);
  const webSearch = (webSearchService = new WebSearch({
    invoke: (c, a, w, o) => registry.invoke(c, a, w, o),
    emit,
    anyWorkspace: () => focusedShell()?.workspaceId,
    accessRoute: () => appPlugins.service<AccessRouteSeam>("org.key.access.route"),
    savesPdfs: async (name) => (await bridgeConnection()?.savesPdfs(name)) === true,
    openExternal: (url) => void systemShell.openExternal(url),
    keepPage: async (workspaceId, sourceId, page, title) => {
      try {
        const pages = findPdfPages();
        if (!pages || !browserService) return false;
        const html = await readFile(page.path, "utf8");
        const pdfFor = { workspaceId, sourceId, title };
        const snapshot = await browserService.snapshotOf(html, page.url);
        const landing: any = await registry.invoke("web_landing_page", { html, url: page.url }, workspaceId).catch(() => undefined);
        await pages.keep(pdfFor, snapshot, landing);
        await pages.saveAsFullText(pdfFor);
        pageSavedNotification(title);
        return true;
      } catch (error) {
        console.warn("Key: the page from the browser could not be kept", error);
        return false;
      } finally {
        await rm(dirname(page.path), { recursive: true, force: true }).catch(() => undefined);
      }
    },
    attachPdf: async (workspaceId, sourceId, path, title) => {
      // The person got the PDF themselves meanwhile (on the page open in a Key tab): one is enough.
      const has: any = await registry.invoke("store_source", { id: sourceId }, workspaceId).catch(() => undefined);
      if (has?.filePath && has.kind !== "web") return void (await rm(dirname(path), { recursive: true, force: true }).catch(() => undefined));
      // Under the source's title, from a folder of its own: the library keeps its own copy.
      const directory = await mkdtemp(join(tmpdir(), "key-browser-pdf-"));
      try {
        const named = join(directory, `${safeFileName(title || "Article").replace(/\.pdf$/i, "").slice(0, 120) || "Article"}.pdf`);
        await copyFile(path, named);
        await registry.invoke("store_attach_file", { id: sourceId, path: named, keepPrevious: true }, workspaceId);
      } finally {
        await rm(directory, { recursive: true, force: true });
        // The fetched file had a folder of its own.
        await rm(dirname(path), { recursive: true, force: true });
      }
    },
  }));
  routeEmbeddedMedia();
  spelling = new SpellingService({
    office: () => office()?.host,
    setting: () => appSettings.get().spelling,
    save: async (next) => (await appSettings.update({ spelling: next })).spelling,
    broadcast: (value) => emit("spelling-changed", value),
    dictionaryFile: join(app.getPath("userData"), "custom-dictionary.txt"),
  });
  void spelling.start().catch((e) => console.warn("[spelling]", e));
  startupMark("settings-loaded");
  keyedServices = await startKeyedServices({ registry: () => registry, appSettings });
  onWebProvidersChanged(() => emit("web-providers-changed"));
  startupMark("keys-loaded");
  windowStore = new WindowStateStore(join(app.getPath("userData"), "window-state.json"));
  windowState = await windowStore.load();
  launcher = new Launcher(join(app.getPath("userData"), "launcher.json"), {
    registry: () => registry,
    settings: () => appSettings,
    preload,
    renderer,
    workspaceParent: () => workspaceParent,
    openWorkspaces: () => liveShells().map((w) => w.workspaceId),
    recent: () => windowState.recent,
    openWorkspace: openFromLauncher,
    workspacesChanged: refreshWorkspaces,
    zoteroWorkspace,
    info: () => appInfo(workspaceParent),
    menuChanged: () => refreshMenu(),
    find: (text, first) => actionCatalogue.run<FindAllResult>("library.find.all", { text, first: first ?? null, kinds: ["source", "note"], titlesOnly: true, limit: 8 }),
    addIdentifier: (workspaceId, text) => addIdentifier(addIdentifierDeps, workspaceId, text),
    openTab: openTabRef,
    quickCapture: () => quickCapture(),
    recentTabs: (workspaceId) => {
      const live = liveShells().find((s) => s.workspaceId === workspaceId);
      const tabs = live ? live.state.groups.flatMap((g) => g.tabs).map((t) => savedView(t.id)).filter((v): v is TabRef => !!v) : savedTabRefs(windowState.windows.find((s) => s.workspaceId === workspaceId)?.tabs ?? windowState.layouts[workspaceId]);
      return tabs.filter((t) => t.type !== "home" && "title" in t && !!t.title);
    },
  });
  launcher.serve();
  startTray();
  // The workspaces as listed. On a fresh profile (none registered yet) listing creates the
  // first one, which starts its host: the window and the shell's page come up meanwhile, and
  // the page's first asks (its tabs, the list) wait for it (`firstWorkspace`).
  const listing = refreshWorkspaces();
  if (!launcherMode && !(await registry.known()).length) firstWorkspace = listing.then(() => undefined, () => undefined);
  else await listing;
  // Windows reopen where they were, on workspaces that still exist. With the workspaces
  // window on, that is one of three choices (Settings › When Key opens).
  const launchWith = launcherMode ? appSettings.get().openAtLaunch : "restore";
  const lastWorkspace = windowState.recent.find((id) => knownWorkspaces.some((k) => k.id === id));
  const restoring =
    process.env.KEY_NO_WINDOW_RESTORE || launchWith === "workspaces"
      ? []
      : launchWith === "last"
        ? lastWorkspace
          ? [lastWindow(lastWorkspace)]
          : []
        : windowState.windows.filter((saved) => knownWorkspaces.some((k) => k.id === saved.workspaceId));
  startupMark("state-loaded");
  const first = launcherMode && !restoring.length ? undefined : createShell({ load: false, workspaceId: knownWorkspaces[0]?.id, saved: restoring[0] });
  if (!first) launcher.show();
  startupMark("window-created");
  // The fresh profile's first workspace, once created, is the first window's.
  if (first && firstWorkspace)
    firstWorkspace = firstWorkspace.then(() => {
      if (first.workspaceId || first.closed) return;
      first.workspaceId = knownWorkspaces[0]?.id ?? "";
      titleWindow(first);
      touchRecent(first.workspaceId);
      tabsChanged(first);
    });
  // key:// links from other apps, once the shell has had a moment to listen.
  if (first) first.window.webContents.once("did-finish-load", () => setTimeout(() => void (firstWorkspace ?? Promise.resolve()).then(() => deliverDeepLinks(sendItemLink)), 1200));
  else deliverDeepLinks(sendItemLink);
  const bound = (sender: number) =>
    [...views.values()].find((v) => v.view?.webContents.id === sender);
  serveNotices(() => liveShells().map((s) => s.window.webContents));
  serveStatusItems({
    viewOf: (sender) => bound(sender.id)?.id,
    contentsOf: (viewId) => views.get(viewId)?.view?.webContents,
    shells: () => liveShells().map((s) => s.window.webContents),
  });
  const shell = (sender: number) => {
    const w = shellBySender(sender);
    if (!w) throw Error("Only the workspace shell can perform this operation");
    return w;
  };
  registerActionIpc(ipcMain, actionCatalogue, (sender, workspaceId, action) => {
    // A plugin's page window (MainPluginContext.openPage, e.g. the agent window) acts in the
    // workspace its address names (`#view/<view>/<workspace>/…`), and only there.
    const page = pageWindows.get(sender);
    if (page && !page.isDestroyed()) {
      const [, , named = ""] = new URL(page.webContents.getURL()).hash.slice(1).split("/").map(decodeURIComponent);
      if (!named || registry.isHidden(named)) throw Error("Workspace is not registered");
      if (workspaceId && workspaceId !== named) throw Error("Action workspace differs from the window's");
      requireWorkspaceActionOwner(action, false);
      return page.id;
    }
    // The citation finder's own window (Key Cite in Word) searches every workspace, as in Key.
    if (isCiteFinder(sender)) {
      if (registry.isHidden(workspaceId ?? citeFinder!.request.workspaceId)) throw Error("Workspace is not registered");
      requireWorkspaceActionOwner(action, false);
      return citeFinder!.window.id;
    }
    const record = bound(sender);
    const window = shellBySender(sender) ?? (record ? shellOfView(record.id) : undefined);
    if (!record && !shellBySender(sender)) throw Error("Unknown view");
    if (!window) throw Error("The view's window is unavailable");
    if (record && workspaceId && workspaceId !== record.workspaceId) throw Error("Action workspace differs from the owning view");
    if (!record && workspaceId && registry.isHidden(workspaceId)) throw Error("Workspace is not registered");
    requireWorkspaceActionOwner(action, !!shellBySender(sender));
    return window.window.id;
    // Where in the window: its workspace shell (Settings live there), or anything else (a
    // view, a plugin's page window). The kernel runs `shellOnly` actions for the shell only.
  }, (sender) => (shellBySender(sender) && !pageWindows.get(sender) ? "shell" : "view"));
  registerKernelIpc(ipcMain, kernel, (sender) => void shell(sender));
  registerThemeIpc(ipcMain, themes, (sender) => void shell(sender));
  // What the AI service (org.key.ai's main part) borrows from main: its settings file where it
  // always was, Key's sealed secret store limited to its own `ai:` names, the browser and the
  // status bar. Its keys never leave the store.
  const aiSecret = (name: string) => {
    if (!name.startsWith("ai:")) throw Error("The AI service keeps only its own keys");
    return name;
  };
  appPlugins.provideHost("org.key.shell.ai", {
    settingsPath: join(app.getPath("userData"), "ai-settings.json"),
    secrets: () => {
      const store = secretStore();
      return store && {
        status: () => store.status(),
        get: (name: string) => store.get(aiSecret(name)),
        info: (name: string) => store.info(aiSecret(name)),
        set: (name: string, value: string) => store.set(aiSecret(name), value),
        delete: (name: string) => store.delete(aiSecret(name)),
      };
    },
    openExternal: (url) => void systemShell.openExternal(url),
    notify: (message) => notify("error", message),
  } satisfies AiHostSeam);
  // Key's PDF finder, for packages' main parts (the review's bulk full-text finding).
  appPlugins.provideHost("org.key.web.findPdf", { findPdfFor: (args: Record<string, unknown>, workspaceId: string) => { if (!webSearchService) throw Error("Web search is not running"); return webSearchService.handle("web_find_pdf_for", args, workspaceId) as Promise<{ status: string; path?: string; url?: string }>; } });
  // What org.key.office's main half (plugins/org.key.office/main/plugin.ts) is lent: the
  // engine's binary and files, Key's spelling, the library, documents' tabs and windows.
  appPlugins.provideHost("org.key.shell.documents", {
    executable: process.env.KEY_OFFICE_HOST_EXECUTABLE!,
    // Unsaved changes survive a crash of the engine or of Key (ui/DocumentPane offers them back).
    recoveryDir: join(app.getPath("userData"), "document-recovery"),
    // One user dictionary for documents and decks (Add to Dictionary, File › Options › Proofing).
    userDictionary: join(app.getPath("userData"), "custom-dictionary.txt"),
    // Key's spelling engine and options, and the browser's answers for the words it wants.
    spellingEnv: () => spellingEnv(appSettings?.get().spelling ?? DEFAULT_SPELLING),
    onProof: (name, result) => spelling?.hostEvent(name, result),
    onStart: () => { appPlugins.officeHostStarted(); spelling?.hostStarted(); },
    onOpened: (doc) => void spelling?.syncAutoCorrect([doc]),
    library: (command, args, workspaceId) => registry.invoke(command, args, workspaceId),
    documents: {
      // The library's Documents folder; org.key.files' watcher follows it while it is on.
      documentsFolder: async (workspaceId) => {
        const folder = await registry.invoke<{ path: string }>("store_documents_folder", {}, workspaceId);
        appPlugins.commandCompleted("store_documents_folder", {}, folder, workspaceId);
        return folder.path;
      },
      fileId: async (workspaceId, path) => ((await registry.invoke<{ id?: string } | null>("store_document_file", { path }, workspaceId)) ?? undefined)?.id || undefined,
      // A library source's file (opened from the library, a link or Finder) is that source.
      sourceOf: async (workspaceId, path) => {
        const source = await registry.invoke<{ id?: string; title?: string } | null>("store_document_source", { path }, workspaceId);
        return source?.id ? { id: source.id, title: source.title ?? "" } : undefined;
      },
      // Read again for search and links; key-index waits until the writing pauses.
      sourceSaved: (workspaceId, sourceId) =>
        void searchMain()?.reindex(workspaceId, [sourceId]).catch(() => undefined),
      fileMoved: async (workspaceId, from, to) => void (await registry.invoke("store_document_moved", { from, to }, workspaceId)),
    },
    // Documents' tabs: the shell's tabs and windows (windows are opaque to Office).
    tabs: {
      view: (id) => views.get(id),
      views: () => [...views.values()],
      add: (tab, window) => add(tab as OwnedView, window as ShellWindow),
      focus,
      ownerOf: (viewId) => shellOfView(viewId),
      focused: () => focusedShell(),
      active: (window) => views.get(activeViewId(window as ShellWindow) ?? ""),
      browserWindow: (window) => (window as ShellWindow).window,
      workspaceOf: (window) => (window as ShellWindow).workspaceId,
      emitTo: (window, channel, payload) => emitTo(window as ShellWindow, channel, payload),
      tabsChanged: (window) => tabsChanged(window as ShellWindow),
      operationError: (message) => emit("operation-error", message),
      withPlacement: async (params, open) => void (await withPlacement(params, open)),
    },
    // Key Cite in Word: the citation finder over Word (office.citation.pick).
    citeFinder: openCiteFinder,
    openItemLink: (url) => void sendItemLink(url),
    shows: {
      load: async (window, hash) => {
        if (process.env.ELECTRON_RENDERER_URL) await window.loadURL(`${process.env.ELECTRON_RENDERER_URL}#${hash}`);
        else await window.loadFile(join(renderer, "index.html"), { hash });
      },
      webPreferences: WINDOW_OPTIONS.webPreferences,
      ended: (request, result) => {
        const owner = shellOfView(request.viewId);
        if (owner) emitTo(owner, "show-ended", { viewId: request.viewId, slide: result.slide });
      },
    },
  } satisfies OfficeAppServices);
  // What the library's main half (plugins/org.key.library/main/plugin.ts) is lent: the window
  // whose chooser answers a native view's "Add to library".
  appPlugins.provideHost("org.key.shell.library", {
    shellFor: (sender) => {
      const record = bound(sender);
      return (record ? shellOfView(record.id) : shellBySender(sender))?.window.webContents;
    },
    check: (sender) => void shell(sender),
  } satisfies LibraryAppServices);
  await appPlugins.activate((id) => ({
    directory: join(app.getPath("userData"), "plugins", id), catalogue: actionCatalogue,
    workspaceExists: async (workspaceId) => (await registry.known()).some((workspace) => workspace.id === workspaceId),
    officeDocumentOwner: (doc) => [...views.values()].find((view) => view.content?.section === "document" && view.content.docId === doc)?.workspaceId,
    officeDocumentInfo: (doc) => officeActions.run("document.info", { doc }) as Promise<{ path?: string | null }>,
    confirm: async (workspaceId, prompt) => {
      const owner = liveShells().find((shell) => shell.workspaceId === workspaceId);
      if (!owner || owner.window.isDestroyed()) return false;
      const result = await dialog.showMessageBox(owner.window, {
        type: "warning", buttons: ["Cancel", prompt.allow], defaultId: 0, cancelId: 0, noLink: true, message: prompt.message, detail: prompt.detail,
      });
      return result.response === 1;
    },
    appVersion: app.getVersion(),
    workspaces: async () => (await registry.known()).filter((workspace) => !registry.isHidden(workspace.id)).map(({ id, name }) => ({ id, name })),
    workspaceFolders: async () => (await registry.known()).map(({ id, root }) => ({ id, root, running: registry.isRunning(id) })),
    workspaceParent: () => workspaceParent,
    ask: async (workspaceId, prompt) => {
      const shells = liveShells().filter((shell) => !shell.window.isDestroyed());
      const owner = workspaceId ? shells.find((shell) => shell.workspaceId === workspaceId) : shells.find((shell) => shell.window.isFocused()) ?? shells[0];
      if (!owner) return undefined;
      // The person asked for this from a terminal: bring the window forward for the sheet.
      if (owner.window.isMinimized()) owner.window.restore();
      owner.window.show(); app.focus({ steal: true });
      const result = await dialog.showMessageBox(owner.window, {
        type: "question", buttons: prompt.buttons, defaultId: prompt.defaultId, cancelId: prompt.cancelId, noLink: true,
        message: prompt.message, detail: prompt.detail, ...(prompt.checkbox ? { checkboxLabel: prompt.checkbox, checkboxChecked: false } : {}),
      });
      return { response: result.response, checked: result.checkboxChecked, workspaceId: owner.workspaceId };
    },
    ipc: ipcMain,
    requireShell: (sender) => { if (!shellBySender(sender)) throw Error("Only a workspace shell can do this"); },
    openPage: (hash, options) => {
      const window = new BrowserWindow({ ...options, show: false, titleBarStyle: "hiddenInset", trafficLightPosition: { x: 16, y: 14 }, webPreferences: WINDOW_OPTIONS.webPreferences });
      const contentsId = window.webContents.id;
      pageWindows.set(contentsId, window);
      window.once("closed", () => pageWindows.delete(contentsId));
      window.once("ready-to-show", () => window.show());
      if (process.env.ELECTRON_RENDERER_URL) void window.loadURL(`${process.env.ELECTRON_RENDERER_URL}#${hash}`);
      else void window.loadFile(join(renderer, "index.html"), { hash });
      return window;
    },
    broadcast: async (command, args) => { await registry.broadcast(command, args); },
    invoke: (workspaceId, command, args, options) => registry.invoke(command, args, workspaceId, options),
    shownWorkspaces: () => liveShells().map((shell) => shell.workspaceId),
  }));
  // The menus take the plugins' entries that started, and follow them as plugins come and go.
  refreshMenu();
  appPlugins.onMenuChange(() => refreshMenu());
  const stopActionReplies = registerRendererActionReplies(ipcMain, rendererActionRouter, sender => shellBySender(sender)?.window.id);
  app.once("will-quit", () => { stopActionReplies(); rendererActionRouter.dispose(); });
  const userBusy = userBusyBroadcaster((command, args) => registry.broadcast(command, args));
  ipcMain.handle(
    "key:invoke",
    async (event, command, args, workspaceId, options) => {
      const record = bound(event.sender.id);
      const from = record ? shellOfView(record.id) : shellBySender(event.sender.id);
      // The citation finder's own window (Key Cite in Word): any workspace, Word's by default.
      const finder = isCiteFinder(event.sender.id);
      if (finder && !workspaceId) workspaceId = citeFinder!.request.workspaceId;
      if (!record && !from && !finder) throw Error("Unknown view");
      const targetWorkspace = record?.workspaceId ?? workspaceId;
      // The browser's scratch library is the readers' own; the shell never reaches it.
      if (!record && registry.isHidden(workspaceId)) throw Error("Workspace is not registered");
      // The person is busy (any view): every workspace's background work gives way.
      if (command === "processing_interaction") return userBusy();
      if (command === "workspace_set_appearance") {
        shell(event.sender.id);
        return workspaceActions.setAppearance(workspaceId, args.icon, args.color);
      }
      // The display name; the registry keeps it for titles, menus and the workspaces window.
      if (command === "workspace_rename") {
        shell(event.sender.id);
        return workspaceActions.rename(workspaceId, String(args?.name ?? ""));
      }
      if (command === "library_download_pdf") {
        if (record) throw Error("Download requires the library view");
        const info = await libraryMain().downloadPdf(registry, targetWorkspace, args.url, args.sourceId).catch((error) => libraryDownloadWithBrowser(targetWorkspace, args.url, args.sourceId, error));
        emit("library-changed");
        return info;
      }
      if (command === "library_relink") {
        if (record) throw Error("Relink requires the library view");
        const [selected] = await nativeServices().open((from ?? focusedShell()).window, {
          title: "Relink original PDF — content must match",
          kinds: [{ name: "PDF", extensions: ["pdf"] }],
          allFiles: false,
        });
        if (!selected) return { canceled: true };
        const result = await registry.invoke(
          "library_import_file",
          { path: selected, expectedHash: args.hash },
          targetWorkspace,
        );
        emit("library-changed");
        return result;
      }
      if (webSearch.handles(command)) return webSearch.handle(command, args, targetWorkspace);
      if (keyedServices?.handles(command)) return keyedServices.handle(command, args);
      if (FIND_PDF_PAGE_COMMANDS.has(command)) return findPdfPageCommand(command, args, targetWorkspace);
      // Saved web pages are web's (plugins/org.key.web/main): said to be off while it is.
      if (command.startsWith("saved_page_")) {
        const pages = webPages();
        if (!pages) throw Error(WEB_OFF);
        if (pages.handles(command)) {
          if (record) throw Error("Saved pages are read by the shell");
          return pages.handle(command, args, targetWorkspace);
        }
      }
      const request = fileRequest(command, args ?? {}, options);
      const operation = registry.invoke(
        command,
        request.args,
        record?.workspaceId ?? workspaceId,
        request.options,
      );
      if (record?.kind === "pdf") {
        const id = event.sender.id;
        const calls = readerCalls.get(id) ?? new Set<Promise<unknown>>();
        calls.add(operation);
        readerCalls.set(id, calls);
        void operation
          .finally(() => calls.delete(operation))
          .catch(() => {});
      }
      const result = await operation;
      notifyCommand(command, args ?? {}, result, targetWorkspace);
      // Plugins that follow commands (Files' folder watcher) hear a window's own calls too.
      appPlugins.commandCompleted(command, args ?? {}, result, targetWorkspace);
      return result;
    },
  );
  // Spelling & AutoCorrect (Settings, notes, text fields, the office editors' links to it).
  ipcMain.handle("key:spelling", async (event, action: string, payload?: Record<string, unknown>) => {
    shell(event.sender.id);
    if (!spelling) throw Error("Spelling isn't ready yet");
    switch (action) {
      case "get":
        return spelling.setting();
      case "set":
        return spelling.update((payload ?? {}) as never);
      case "dictionary":
        return spelling.dictionary((payload ?? {}) as { add?: string[]; remove?: string[] });
      case "ignore":
        return spelling.ignore(String(payload?.word ?? ""));
      case "ignored":
        return spelling.ignoredWords();
      case "replacements":
        return spelling.replacements().catch(() => []);
      case "check":
        return spelling.check(Array.isArray(payload?.words) ? (payload.words as unknown[]).filter((w): w is string => typeof w === "string").slice(0, 2000) : []);
      default:
        throw Error(`Unknown spelling action ${action}`);
    }
  });
  ipcMain.on("key:keyboard-recording", (event, recording) => {
    // Recording must see chords before the application menu consumes them.
    const owner = liveShells().find(w => w.window.webContents.id === event.sender.id);
    owner?.window.webContents.setIgnoreMenuShortcuts(recording === true);
  });
  ipcMain.on("key:run-shell-command", (event, id) => {
    const record = bound(event.sender.id);
    const owner = record ? shellOfView(record.id) : shellBySender(event.sender.id);
    if (owner && typeof id === "string" && /^[a-zA-Z][a-zA-Z0-9_.-]{0,127}$/.test(id)) emitTo(owner, "command", id);
  });
  ipcMain.handle("key:view-commands", (event, viewId) => {
    const owner = shell(event.sender.id), view = views.get(viewId);
    if (!view || shellOfView(viewId) !== owner || view.kind === "web") return [];
    return rendererCommands.get(view.view?.webContents.id ?? -1) ?? [];
  });
  ipcMain.handle("key:run-view-command", (event, viewId, id) => runViewCommand(shell(event.sender.id), viewId, id));
  // A shell's own numeric window id: its ui.* catalogue calls name it explicitly.
  ipcMain.on("key:action-window-id", (event) => {
    event.returnValue = shellBySender(event.sender.id)?.window.id ?? 0;
  });
  ipcMain.on("key:menubar", (event, entries) => {
    const owner = liveShells().find(w => w.window.webContents.id === event.sender.id);
    if (!owner) return;
    rendererMenubar.set(event.sender.id, menubarEntries(entries));
    if (owner === focusedShell()) refreshMenu();
  });
  ipcMain.on("key:commands", (event, metadata) => {
    const owner = liveShells().find(w => w.window.webContents.id === event.sender.id);
    if (owner) {
      rendererCommands.set(event.sender.id, menuCommands(metadata));
      if (owner === focusedShell()) refreshMenu();
      return;
    }
    const record = bound(event.sender.id);
    if (!record || record.kind === "web") return;
    const readerOwner = shellOfView(record.id);
    rendererCommands.set(event.sender.id, menuCommands(metadata));
    if (readerOwner) emitTo(readerOwner, "view-commands-changed", { viewId: record.id });
  });
  // Settings › Plugins › Activity: the kernel's ledger, the only one (main/scheduler-activity.ts).
  registerSchedulerActivity(ipcMain, (sender) => shell(sender), {
    run: (name, params) => actionCatalogue.run(name, params),
    // JS plugins' hidden renderers: measured here, each worker's share estimated.
    workers: () => (pluginHost ? rendererUsage(pluginHost.pool.all(), app.getAppMetrics()) : []),
    pluginName: (id) => (pluginHost?.runtime.manifest(id) as { name?: string } | undefined)?.name ?? id,
  });
  ipcMain.handle("key:app-settings", async (event) => {
    // A workspace window, or the workspaces window (its first-use tips read the settings).
    if (!launcher?.owns(event.sender) && bound(event.sender.id)?.kind !== "pdf") shell(event.sender.id);
    const settings = publicSettings(appSettings.get());
    // Automated checks run on fresh profiles; onboarding would cover what they test.
    if (process.env.KEY_SKIP_ONBOARDING) settings.onboarded = true;
    return { settings, info: await appInfo(workspaceParent) };
  });
  ipcMain.handle("key:set-app-settings", async (event, patch) => {
    shell(event.sender.id);
    const before = appSettings.get();
    // Keys never stay in the settings file: an older Settings page's key goes to the secret store.
    if (patch && typeof patch.openalexApiKey === "string") {
      if (patch.openalexApiKey.trim()) await keyedServices?.handle("services_set_key", { id: "openalex", key: patch.openalexApiKey });
      delete patch.openalexApiKey;
    }
    if (patch?.webProviders) for (const entry of Object.values(patch.webProviders as Record<string, { apiKey?: string }>)) delete entry.apiKey;
    const next = await appSettings.update(patch ?? {});
    if (JSON.stringify(before.keyboard) !== JSON.stringify(next.keyboard)) {
      emit("keyboard-settings-changed", next.keyboard);
      for (const view of views.values()) if (view.kind !== "web") view.view?.webContents.send("keyboard-settings-changed", next.keyboard);
      refreshMenu();
    }
    if (before.menuBarExtra !== next.menuBarExtra) keyTray?.sync(next.menuBarExtra === true);
    if (JSON.stringify(before.linkPlacement) !== JSON.stringify(next.linkPlacement)) emit("link-placement-changed", next.linkPlacement);
    if (JSON.stringify(before.reader) !== JSON.stringify(next.reader))
      for (const view of views.values()) if (view.kind !== "web") view.view?.webContents.send("reader-settings-changed", next.reader);
    if (before.reader.readAloud.command !== next.reader.readAloud.command && appPlugins.isActive("org.key.pdf"))
      void registry.broadcast("read_aloud_set_command", { command: next.reader.readAloud.command || null }).catch(() => {});
    // Every view shows the same tips (explain.tsx keeps a copy).
    if (JSON.stringify(before.tips) !== JSON.stringify(next.tips)) emit("tips-changed", next.tips);
    if (!before.zoteroSync && next.zoteroSync) void syncZotero(true);
    // Running library hosts pick up the layout setting at once.
    if (before.layoutModel !== next.layoutModel)
      for (const workspace of await registry.list())
        void searchMain()?.analysisOptions(workspace.id, { layoutModel: next.layoutModel }).catch(() => {});
    if (before.modelsOwnSourcesOnly !== next.modelsOwnSourcesOnly)
      for (const workspace of await registry.list())
        void registry.invoke("store_models_options", { ownSourcesOnly: next.modelsOwnSourcesOnly }, workspace.id).catch(() => {});
    if (before.modelsAutoDownload !== next.modelsAutoDownload)
      for (const workspace of await registry.list())
        void registry.invoke("store_models_options", { autoDownload: next.modelsAutoDownload }, workspace.id).catch(() => {});
    if (before.openalexMailto !== next.openalexMailto || JSON.stringify(before.webProviders) !== JSON.stringify(next.webProviders) || JSON.stringify(before.webEngines) !== JSON.stringify(next.webEngines)) void pushHostKeys();
    if (before.openalex !== next.openalex || before.openalexMailto !== next.openalexMailto)
      for (const workspace of await registry.list())
        void registry
          .invoke("store_enrich_options", { auto: next.openalex, mailto: next.openalexMailto, apiKey: keyedServices?.key("openalex") ?? "", keyMode: keyedServices?.mode("openalex") }, workspace.id)
          .catch(() => {});
    return publicSettings(next);
  });
  ipcMain.handle("key:workspaces", async (event) => {
    if (!isCiteFinder(event.sender.id)) shell(event.sender.id);
    await firstWorkspace;
    // Kept current for window titles and the File menu (onboarding and imports add workspaces).
    const list = await registry.list();
    if (JSON.stringify(list) !== JSON.stringify(knownWorkspaces)) void refreshWorkspaces();
    return list;
  });
  ipcMain.handle("key:add-workspace", async (event) => {
    const w = shell(event.sender.id);
    const [folder] = await nativeServices().open(w.window, { folders: "only" });
    if (!folder) return null;
    const added = await registry.add(folder, basename(folder));
    await refreshWorkspaces();
    return added;
  });
  // Settings › This workspace › Remove from Key: the folder and its files stay where they are.
  // The asking window moves to another workspace first; another window showing it stops it.
  ipcMain.handle("key:remove-workspace", async (event, workspaceId: string) => {
    const w = shell(event.sender.id);
    const list = await registry.list();
    if (!list.some((k) => k.id === workspaceId)) throw Error("This workspace is no longer available");
    if (liveShells().some((s) => s !== w && s.workspaceId === workspaceId)) throw Error("Close the other window showing this workspace first");
    const other = list.find((k) => k.id !== workspaceId);
    if (!other) throw Error("Key needs at least one workspace");
    if (w.workspaceId === workspaceId) {
      await switchWorkspace(w, other.id);
      if (w.workspaceId === workspaceId) throw Error("Close the open tabs first");
    }
    await registry.forget(workspaceId);
    launcher?.changed();
    windowState.recent = windowState.recent.filter((id) => id !== workspaceId);
    delete windowState.layouts[workspaceId];
    await refreshWorkspaces();
    return { workspaceId: w.workspaceId };
  });
  // Settings › This workspace › Location › Move…: the folder moves on the same disk; the window's
  // tabs on it close first (asking about unsaved work) and come back afterwards.
  ipcMain.handle("key:move-workspace", async (event, workspaceId: string) => {
    const w = shell(event.sender.id);
    const workspace = (await registry.known()).find((k) => k.id === workspaceId);
    if (!workspace) throw Error("This workspace is no longer available");
    if (liveShells().some((s) => s !== w && s.workspaceId === workspaceId)) throw Error("Close the other window showing this workspace first");
    const [picked] = await nativeServices().open(w.window, { title: `Move “${workspace.name}” to…`, buttonLabel: "Move Here", defaultPath: dirname(workspace.root), folders: "only" });
    if (!picked) return null;
    const target = join(picked, basename(workspace.root));
    if (target === workspace.root) return null;
    if (await access(target).then(() => true, () => false)) throw Error(`That folder already has a “${basename(workspace.root)}”`);
    const showing = w.workspaceId === workspaceId;
    const arrangement = savedTabs(w);
    if (showing) {
      if (!(await closeViews(w, windowViewIds(w)))) {
        layout(w);
        return null;
      }
      w.state = emptyTabsState();
    }
    try {
      return await registry.relocate(workspaceId, target, moveFolder);
    } finally {
      await refreshWorkspaces();
      if (showing) {
        await restoreTabs(w, arrangement);
        if (!allTabs(w.state).length) await openContent(w, { section: "sources", workspaceId });
        layout(w);
      }
    }
  });
  ipcMain.handle("key:tabs", async (event) => {
    const w = shell(event.sender.id);
    await firstWorkspace;
    return snapshot(w);
  });
  ipcMain.handle("key:reader-back", (event) => {
    const v = bound(event.sender.id);
    if (v?.kind !== "pdf") throw Error("Not a PDF reader");
    if (v.returnViewId && views.has(v.returnViewId)) {
      focus(v.returnViewId);
      return;
    }
    const w = shellOfView(v.id) ?? focusedShell();
    const tab = allTabs(w.state).find((t) => views.get(t.viewId)?.content?.section === "sources");
    if (tab) {
      w.state = activateWorkspaceTab(w.state, tab.id);
      layout(w);
    } else home(w);
  });
  ipcMain.handle("key:import-paths", (event, workspaceId, paths, collectionId) => {
    shell(event.sender.id);
    return importPaths(workspaceId, paths, collectionId);
  });
  fileOpenIn = new FileOpenIn({
    settings: join(app.getPath("userData"), "file-open-in.json"),
    openDefault: (path) => openPath(path),
    reveal: (path) => revealPath(path),
    launch: (application, path) => kernel().os.openWith(path, application),
  });
  // Quick Look thumbnails for the library's grid; small, so they come back as data URLs.
  ipcMain.handle("key:thumbnail", async (event, path, size) => {
    shell(event.sender.id);
    const edge = Math.max(32, Math.min(800, Number(size) || 320));
    // A deck's first slide, drawn by the PPTX engine (Quick Look has no generator for decks
    // without PowerPoint or Keynote installed); the system's thumbnail when it can't.
    if (isPresentationPath(String(path)) && officeHost.available()) {
      const drawn = await officeTabs()?.thumbnail(String(path), edge).catch(() => undefined);
      if (drawn) return drawn;
    }
    const image = await nativeImage.createThumbnailFromPath(String(path), { width: edge, height: edge }).catch(() => undefined);
    if (image && !image.isEmpty()) return image.toDataURL();
    // A document the system draws no page for (OpenDocument, RTF without a generator, a
    // headless run): its first page from the document engine, as the editor draws it.
    if (isDocumentPath(String(path)) && officeHost.available()) return (await officeTabs()?.thumbnail(String(path), edge).catch(() => undefined)) ?? null;
    return null;
  });
  // Citations go on the clipboard as plain text, HTML and RTF (word processors take RTF).
  ipcMain.handle("key:write-clipboard", (event, data: { text?: unknown; html?: unknown; rtf?: unknown }) => {
    shell(event.sender.id);
    const text = typeof data?.text === "string" ? data.text : "";
    const html = typeof data?.html === "string" ? data.html : undefined;
    const rtf = typeof data?.rtf === "string" ? data.rtf : undefined;
    // Smokes run side by side: with KEY_TEST_CLIPBOARD each app keeps its copies to itself.
    if (process.env.KEY_TEST_CLIPBOARD === "1") return void ((globalThis as { __keyClipboard?: unknown }).__keyClipboard = { text, html: html ?? "", rtf: rtf ?? "" });
    clipboard.write({ text, ...(html ? { html } : {}), ...(rtf ? { rtf } : {}) });
  });
  ipcMain.handle("key:import-zotero", async (event, options) => {
    shell(event.sender.id);
    return importZotero(options);
  });
  ipcMain.handle("key:zotero-workspace", (event, workspaceId?: unknown) => {
    shell(event.sender.id);
    return zoteroWorkspace(workspaceId);
  });
  ipcMain.handle("key:sync-zotero", async (event) => {
    shell(event.sender.id);
    await syncZotero(true);
  });
  // Zotero's database sync runs as org.key.zotero's `database` job (the scheduler's), which
  // reaches it here; the Key Sync plugin's, EndNote's and the .bib links' syncs are their
  // packages' jobs too (plugins/org.key.{zotero,endnote,bibtex}/main/plugin.ts).
  appPlugins.provideHost("org.key.zotero.database", { sync: (force: boolean) => syncZotero(force) });
  ipcMain.handle("key:open-sources", (event, id) => {
    return importSources(id, shell(event.sender.id));
  });
  ipcMain.handle("key:open-source", async (event, source, hit, results) => {
    // S10: a source opened from another one may ask to go beside it (`placement: "split"`).
    let opened: unknown;
    await withPlacement(source ?? {}, async () => (opened = await sourceOpen(source, hit, results, shell(event.sender.id))));
    return opened;
  });
  // The search session a reader is showing a result of, if any.
  const sessionOf = (viewId: string) =>
    [...searchPreviews.values()].find((s) => s.previewViewId === viewId && !s.dismissed);
  ipcMain.handle("key:reader-result", async (event, direction) => {
    const v = bound(event.sender.id);
    const session = v && v.sharedSearchNavigation ? sessionOf(v.id) : undefined;
    if (session && [-1, 1].includes(direction)) {
      if (!session.busy) await showSearchPreview(session, session.index + direction);
      return;
    }
    if (
      v?.kind !== "pdf" ||
      !v.searchResults ||
      ![-1, 1].includes(direction)
    )
      throw Error("Invalid search navigation");
    const index = (v.searchIndex ?? -1) + direction;
    const hit = v.searchResults[index];
    if (!hit) return;
    return sourceOpen(hit, hit, v.searchResults, shellOfView(v.id));
  });
  // The reader's "Details & notes" button: show or hide the source's page as the panel
  // beside the PDF, in the same tab. A page open as a tab of its own comes back into it.
  // With a tab ("details", "references") it shows that one, and hides the panel when it
  // shows that already. Resolves to what the panel shows then, or false.
  ipcMain.handle("key:reader-notes", async (event, wanted?: unknown) => {
    const v = bound(event.sender.id);
    if (v?.kind !== "pdf" || !v.workspaceId) throw Error("Not a PDF reader");
    if (v.temp) throw Error("Add this PDF to your library first");
    return togglePdfPanel(shellOfView(v.id) ?? focusedShell(), v, panelTab(wanted));
  });
  // "Add to note" on a PDF selection: the passage waits here until the source's page
  // (opened beside the PDF when needed) takes it, appends it and scrolls to it.
  ipcMain.handle("key:reader-add-to-note", async (event, passage: { text: string; page: number; color?: string }) => {
    const v = bound(event.sender.id);
    if (v?.kind !== "pdf" || !v.workspaceId) throw Error("Not a PDF reader");
    if (v.temp) throw Error("Add this PDF to your library first");
    if (!String(passage?.text ?? "").trim()) return;
    const hash = v.source?.hash ?? v.id.split(":").at(-1);
    const found = await registry.invoke<{ items: any[] }>("store_sources", { ids: [hash], limit: 1, scope: "all" }, v.workspaceId);
    const source = found.items[0];
    if (!source) throw Error("This PDF is not in the library");
    const queued = pendingAppends.get(source.id) ?? [];
    // A passage without a colour has none (ui.note.takeAppends' `color` is a string when present).
    queued.push({ text: String(passage.text), page: Number(passage.page) || 0, ...(typeof passage.color === "string" ? { color: passage.color } : {}) });
    pendingAppends.set(source.id, queued);
    const w = shellOfView(v.id) ?? focusedShell();
    // A page shown in another group already sits beside the reader: it is brought
    // forward there. Otherwise it docks as the reader's panel.
    const key = JSON.stringify(["source", v.workspaceId, null, source.id]);
    const pageView = [...views.values()].find((x) => x.contentKey === key);
    const pageTab = pageView && findViewTab(w.state, pageView.id);
    const readerTab = findViewTab(w.state, v.id);
    if (pageTab && readerTab && pageTab.group.id !== readerTab.group.id) {
      w.state = { ...activateWorkspaceTab(w.state, pageTab.tab.id), activeGroupId: w.state.activeGroupId };
      layout(w);
    } else
      await openSourcePage(w, {
        workspaceId: v.workspaceId,
        sourceId: source.id,
        title: source.title,
        read: true,
        pdf: { documentHash: hash, documentId: hash, title: v.title, workspaceId: v.workspaceId },
      });
    emit("note-append", { sourceId: source.id });
  });
  ipcMain.handle("key:capture-save", async (event, text: unknown) => {
    if (!captureWindow || event.sender !== captureWindow.webContents) throw Error("Not the capture window");
    await saveCapture(String(text ?? ""));
    captureWindow.close();
  });
  // The citation finder's window: what it is asked, and the works picked ([] removes, null cancels).
  ipcMain.handle("key:cite-finder-request", (event) => {
    if (!citeFinder || event.sender !== citeFinder.window.webContents) throw Error("Not the citation finder");
    return citeFinder.request;
  });
  ipcMain.handle("key:cite-finder-done", (event, items: unknown) => {
    if (!citeFinder || event.sender !== citeFinder.window.webContents) throw Error("Not the citation finder");
    citeFinder.settle(Array.isArray(items) ? items : null);
  });
  globalShortcut.register("Control+Alt+Space", quickCapture);
  app.on("will-quit", () => globalShortcut.unregisterAll());
  // ⌥-dragging a source out of the library: the files themselves, as Finder drags them.
  // os.drag.start: the kernel decides and names the files that exist; main starts the session.
  ipcMain.on("key:start-file-drag", (event, paths: unknown) => {
    const files = (Array.isArray(paths) ? paths : []).filter((path): path is string => typeof path === "string");
    if (!files.length) return;
    const record = bound(event.sender.id);
    const owner = shellBySender(event.sender.id) ?? (record ? shellOfView(record.id) : undefined);
    if (!owner) return;
    const windowId = owner.window.id;
    void nativeServices().drag(event.sender, files, undefined, { kind: "ui", windowId }).catch(() => {});
  });
  // "Send to…" on a PDF highlight: the window it is in asks where to put it.
  ipcMain.handle("key:reader-send-to", async (event, highlight: { annotationId: string; text: string; page: number; color?: string }) => {
    const v = bound(event.sender.id);
    if (v?.kind !== "pdf" || !v.workspaceId) throw Error("Not a PDF reader");
    if (v.temp) throw Error("Add this PDF to your library first");
    const hash = v.source?.hash ?? v.id.split(":").at(-1);
    const found = await registry.invoke<{ items: any[] }>("store_sources", { ids: [hash], limit: 1, scope: "all" }, v.workspaceId);
    const source = found.items[0];
    if (!source) throw Error("This PDF is not in the library");
    const w = shellOfView(v.id) ?? focusedShell();
    w.window.webContents.focus();
    emitTo(w, "send-items", [
      { kind: "source", id: source.id, anchor: `highlight:${String(highlight.annotationId)}`, title: String(highlight.text ?? "").trim() || "Highlight", detail: source.title, color: highlight.color },
    ]);
  });
  // The References panel: how this PDF was analysed, its references and what they
  // link to; Re-run analyses it again; a linked reference opens beside the reader.
  const readerSource = async (sender: number) => {
    const v = bound(sender);
    if (v?.kind !== "pdf" || !v.workspaceId) throw Error("Not a PDF reader");
    const hash = v.source?.hash ?? v.id.split(":").at(-1);
    const found = await registry.invoke<{ items: any[] }>("store_sources", { ids: [hash], limit: 1, scope: "all" }, v.workspaceId);
    return { v, source: found.items[0] as { id: string; title?: string } | undefined };
  };
  ipcMain.handle("key:reader-analysis", async (event) => {
    const { v, source } = await readerSource(event.sender.id);
    if (!source) return null;
    // A PDF from the web takes the title identification finds for it.
    if (v.temp && source.title && source.title !== v.title && !/\.pdf$/i.test(source.title) && !/^[0-9a-f]{64}$/.test(source.title)) {
      v.title = source.title.slice(0, 200);
      void tempPdfs.setTitle(v.temp.hash, v.title);
      const w = shellOfView(v.id);
      if (w) tabsChanged(w);
    }
    // The analysis is org.key.search's: none while it is off (the reader shows no progress).
    return (await searchMain()?.analysis(v.workspaceId ?? "", source.id).catch(() => null)) ?? null;
  });
  ipcMain.handle("key:reader-reanalyze", async (event) => {
    const { v, source } = await readerSource(event.sender.id);
    if (!source) throw Error("This PDF is not in the library");
    const search = searchMain();
    if (!search) throw Error("Search is turned off in Settings › Plugins");
    await search.reanalyze(v.workspaceId ?? "", source.id);
  });
  ipcMain.handle("key:reader-open-source", async (event, sourceId: string, where?: string) => {
    const v = bound(event.sender.id);
    if (v?.kind !== "pdf" || !v.workspaceId) throw Error("Not a PDF reader");
    if (v.temp) throw Error("Add this PDF to your library first");
    // S10: a work cited in the PDF opens beside it; ⌥-click (`where: "tab"`) opens a tab.
    const besideReader = (open: () => Promise<unknown>) => withPlacement(where === "tab" ? {} : { placement: "split", fromViewId: v.id }, open);
    const openBeside = (w: ShellWindow, p: any) => besideReader(() => openSourcePage(w, p));
    const w = shellOfView(v.id) ?? focusedShell();
    const workspaceId = v.workspaceId;
    const source: any = await registry.invoke("store_source", { id: String(sourceId) }, workspaceId).catch(() => null);
    const findable = !!source && (!source.filePath || source.kind === "web") && !!(source.doi || source.url || source.arxivId || source.pmcid || source.oaUrl);
    if (!findable || !webSearchService) return void (await openBeside(w, { workspaceId, sourceId: String(sourceId) }));
    // Opened from the reader to be read, and it has no PDF yet: its page opens in a tab at
    // once and says that the PDF is being looked for (and what is needed of the person,
    // through the usual notices: the search goes through their own browser when the PDF is
    // behind the publisher's sign-in). With the PDF the tab becomes its reader; when the whole
    // way brings none, the page says why and offers the publisher's page ("Open page", in the
    // person's browser, where Key captures the PDF).
    const title = String(source.title || "").slice(0, 200);
    const pageKey = JSON.stringify(["source", workspaceId, null, source.id]);
    const findKey = `${workspaceId}:${source.id}`;
    readerFinds.add(findKey);
    await openBeside(w, { workspaceId, sourceId: source.id, title });
    emit("find-pdf-state", { workspaceId, sourceId: source.id, busy: true });
    void (async () => {
      const result: any = await webSearchService!.handle("web_find_pdf", { id: source.id, title, through: "one" }, workspaceId).catch(() => undefined);
      const now: any = await registry.invoke("store_source", { id: source.id }, workspaceId).catch(() => source);
      // Only while the person is still on the tab that waits: after they moved on, nothing
      // opens over what they are doing, and the page says what came of it.
      const page = [...views.values()].find((view) => view.contentKey === pageKey);
      const home = page && shellOfView(page.id);
      const waiting = !!home && activeViewId(home) === page.id;
      readerFinds.delete(findKey);
      emit("find-pdf-state", { workspaceId, sourceId: source.id, busy: false, result });
      if (waiting && (result?.status === "attached" || result?.status === "hasFile") && now?.fileHash && now.kind !== "web")
        return openSourcePage(home, { workspaceId, sourceId: source.id, title, read: true, pdf: { documentHash: now.fileHash, documentId: now.fileHash, title, workspaceId } });
    })().catch((error) => {
      readerFinds.delete(findKey);
      emit("find-pdf-state", { workspaceId, sourceId: source.id, busy: false });
      emitTo(w, "browser-notice", { message: couldNot("find the PDF", error) });
    });
  });
  // A work just added from the reader: its page opens to read, and its PDF is found meanwhile.
  ipcMain.handle("key:reader-read-source", async (event, sourceId: string) => {
    const v = bound(event.sender.id);
    if (v?.kind !== "pdf" || !v.workspaceId || v.temp) return;
    const source: any = await registry.invoke("store_source", { id: String(sourceId) }, v.workspaceId).catch(() => null);
    if (!source || (source.filePath && source.kind !== "web")) return;
    void readSource(shellOfView(v.id) ?? focusedShell(), v.workspaceId, source).catch((error) => console.warn("Key: reading a work from the reader", error));
  });
  // Whether a source's PDF is being looked for on the reader's behalf (its page asks when it opens).
  ipcMain.handle("key:find-pdf-state", (event, workspaceId: string, sourceId: string) => {
    shell(event.sender.id);
    return { busy: readerFinds.has(`${workspaceId}:${sourceId}`) };
  });
  // A highlight's "Used in" row: the note (at the quote) or canvas that uses it.
  ipcMain.handle("key:reader-open-item", async (event, item: { kind?: string; id?: string; title?: string; reveal?: string; recordId?: string; stage?: string; page?: number; quote?: string; markId?: string }) => {
    const v = bound(event.sender.id);
    if (v?.kind !== "pdf" || !v.workspaceId) throw Error("Not a PDF reader");
    const w = shellOfView(v.id) ?? focusedShell();
    // A review mark kept as a highlight: the review opens at its record and passage.
    if (item?.kind === "review" && typeof item.id === "string") {
      await openContent(w, { section: "review", workspaceId: v.workspaceId, entityId: item.id, title: item.title || "Review" });
      emitTo(w, "review-reveal", { reviewId: item.id, recordId: item.recordId, stage: item.stage, page: item.page, quote: item.quote, markId: item.markId });
      return;
    }
    if (!w || typeof item?.id !== "string" || !["note", "canvas"].includes(String(item.kind))) throw Error("Choose a note or canvas");
    const p = item.kind === "note" ? { section: "note", noteId: item.id } : { section: "canvas", canvasId: item.id };
    await openContent(w, { ...p, workspaceId: v.workspaceId, title: item.title });
    if (item.kind === "note" && typeof item.reveal === "string" && item.reveal) emitTo(w, "note-reveal", { noteId: item.id, text: item.reveal.slice(0, 600) });
  });
  // × in the reader's result bar: end the search session but keep the document.
  ipcMain.handle("key:reader-dismiss", (event) => {
    const v = bound(event.sender.id);
    if (v?.kind !== "pdf") throw Error("Not a PDF reader");
    const session = sessionOf(v.id);
    if (session) dismissSearchPreview(session.sourceViewId);
    v.searchTarget = undefined;
  });
  ipcMain.handle("key:reader-ready", async (event) => {
    const v = bound(event.sender.id);
    if (v?.kind !== "pdf") throw Error("Not a PDF reader");
    const focus = v.pendingFocus;
    v.pendingFocus = undefined;
    if (v.temp) void tempPdfs.touch(v.temp.hash);
    const notice = v.libraryNotice;
    v.libraryNotice = undefined;
    // A library PDF's file is watched while it is open: a change on disk reloads it (R16).
    if (!v.temp && v.workspaceId && typeof v.source?.path === "string") {
      const id = v.id;
      readerFiles()?.watch(id, v.source.path, () => void readerFileChanged(id));
    }
    // A PDF from the web: whether the window's library has it already.
    const inLibrary = v.temp
      ? await registry
          .invoke<{ items: any[] }>("store_sources", { ids: [v.temp.hash], limit: 1, scope: "all" }, (shellOfView(v.id) ?? focusedShell()).workspaceId)
          .then((page) => Boolean(page.items[0]))
          .catch(() => false)
      : false;
    return {
      web: v.temp
        ? { url: v.temp.url, referrer: v.temp.referrer, host: hostLabel(v.temp.referrer ?? v.temp.url), inLibrary, attachTo: v.pdfFor && !inLibrary ? (v.pdfFor.title ?? "the source") : undefined }
        : notice
          ? { notice }
          : undefined,
      focus,
      notesOpen: !!v.panel,
      panelTab: v.panel ? (v.panel.tab ?? "details") : undefined,
      source: v.source,
      workspaceId: v.workspaceId,
      // Where this reader was, else where the document was last left (key-store source_reading).
      viewState: v.viewState ?? v.source?.viewState ?? undefined,
      searchTarget: v.searchTarget,
      searchNavigation: {
        query: sessionOf(v.id)?.query,
        shared: v.sharedSearchNavigation,
        index: v.searchIndex ?? -1,
        total: v.searchResults?.length ?? 0,
      },
    };
  });
  // The floating control over a PDF from the web: add it to the window's library, or open
  // the library's copy; either way the tab becomes the library's reader of it.
  ipcMain.handle("key:reader-add-to-library", async (event) => {
    const v = bound(event.sender.id);
    if (v?.kind !== "pdf" || !v.temp) throw Error("This PDF is in a library already");
    return addTempToLibrary(v);
  });
  ipcMain.handle("key:reader-open-in-library", async (event) => {
    const v = bound(event.sender.id);
    if (v?.kind !== "pdf" || !v.temp) throw Error("This PDF is in a library already");
    const w = shellOfView(v.id) ?? focusedShell();
    await swapToLibrary(v, w.workspaceId, v.temp.hash, "exists");
  });
  ipcMain.handle("key:reader-open-page", (event) => {
    const v = bound(event.sender.id);
    if (!v?.temp) return;
    // The page that led to the PDF (the browser records it), else the site it is on; not
    // the PDF again, which would only download it once more.
    let page = v.temp.referrer;
    if (!page)
      try {
        page = new URL(v.temp.url).origin + "/";
      } catch {
        page = v.temp.url;
      }
    const w = shellOfView(v.id);
    const open = [...views.values()].find((x) => x.kind === "web" && x.web?.url === page && w && shellOfView(x.id) === w);
    if (open) focus(open.id);
    else openLink(page, w);
  });
  ipcMain.handle("key:clear-browsing-data", async (event) => {
    shell(event.sender.id);
    await clearBrowsingData();
    signInService?.forget();
    await tempPdfs.clear(new Set([...views.values()].flatMap((v) => (v.temp ? [v.temp.hash] : []))));
  });
  ipcMain.on("key:reader-state", (event, value) => {
    const v = bound(event.sender.id);
    if (v?.kind === "pdf") {
      v.viewState = value;
      if (v.workspaceId && !v.temp) keepViewState(v.workspaceId, v.source?.hash ?? v.id.split(":").at(-1)!, value);
      // Reading status and history: the reading list's (org.key.reading), nothing while it is off.
      appPlugins.service<ReadingEventsSeam>("org.key.reading.events")?.report(v, value, () => emit("library-changed"));
    }
  });
  shellVerb = async (w, action, p = {}) => {
    // A plugin's tab action (Office's for documents): its answer, else the window's tabs.
    const contributed = appPlugins.tabAction(action);
    if (contributed) {
      const answer = await contributed(w, p);
      if (answer !== undefined) return answer;
      layout(w);
      return snapshot(w);
    }
    switch (action) {
      case "global-overlay-open":
        return openOverlay(w, String(p.id));
      case "full-screen-state":
        return w.window.isFullScreen();
      case "global-overlay-close":
        closeOverlay(w, p.id);
        return;
      case "preview-result": {
        await previewResult(w, p);
        return snapshot(w);
      }
      case "preview-step": {
        const session = activeSearchPreview(w);
        if (session && !session.busy && [-1, 1].includes(p.direction))
          await showSearchPreview(session, session.index + p.direction);
        return snapshot(w);
      }
      case "preview-dismiss":
        dismissSearchPreview(
          p.sourceViewId ?? activeSearchPreview(w)?.sourceViewId,
        );
        return snapshot(w);
      case "preview-focus-list": {
        const session = activeSearchPreview(w);
        if (session) focus(session.sourceViewId);
        return snapshot(w);
      }
      // A new Home tab, in the given group or the focused one.
      case "new":
        home(w, typeof p.groupId === "string" ? p.groupId : undefined);
        break;
      case "quick-capture":
        quickCapture();
        return snapshot(w);
      case "open-home":
        openHome(w);
        break;
      // Documents dropped from Finder on the sidebar or the window, or pasted after a Copy in
      // Finder: copied into the workspace (main/workspace-drop.ts) and, one at a time, opened.
      // Files Key already tracks come back to be asked about first (`tracked: "ask"`).
      case "workspace-add-files": {
        const workspaceId = String(p.workspaceId ?? w.workspaceId ?? "");
        if (!workspaceId) throw Error("Choose a workspace to add documents to.");
        const result = await libraryMain().addFilesToWorkspace(
          { invoke: (command, args, id) => registry.invoke(command, args, id) },
          {
            workspaceId,
            paths: strings(p.paths),
            folderId: typeof p.folderId === "string" ? p.folderId : undefined,
            dir: typeof p.dir === "string" ? p.dir : undefined,
            tracked: p.tracked === "copy" || p.tracked === "keep" ? p.tracked : "ask",
          },
        );
        if (result.ask) return result;
        if (result.added.some((a) => a.copied) && result.folder) emit("linked-folders-changed", { workspaceId, folderId: result.folder.id });
        const tabs = officeTabs();
        if (p.open !== false && result.added.length === 1 && tabs?.available()) tabs.open(w, { path: result.added[0].path, workspaceId });
        return result;
      }
      // The sidebar keeps the keyboard after a row opened something (Space, a click), or
      // hands it to what opened (⌘↓, a double-click).
      case "focus-shell":
      case "focus-content":
        focusWindowPart(w, action === "focus-shell" ? "shell" : "content");
        return true;
      // The sidebar's file commands (renderer/LinkedFolders): Finder's Copy and Paste of
      // files, Duplicate, Rename and Move to Trash.
      case "clipboard-files":
        return { files: clipboardFilePaths(clipboard.read("NSFilenamesPboardType"), clipboard.read("public.file-url")), text: clipboard.readText() };
      case "clipboard-write-files":
        clipboard.writeBuffer("NSFilenamesPboardType", Buffer.from(filePathsPlist(strings(p.paths))));
        return true;
      case "files-duplicate": {
        const workspaceId = String(p.workspaceId ?? w.workspaceId ?? "");
        const copies = await libraryMain().duplicateFiles((command, args, id) => registry.invoke(command, args, id), workspaceId, strings(p.paths));
        emit("linked-folders-changed", { workspaceId });
        return copies;
      }
      case "file-rename": {
        const workspaceId = String(p.workspaceId ?? w.workspaceId ?? "");
        const path = String(p.path ?? "");
        const open = [...views.values()].find((v) => v.content?.section === "document" && v.content.path && resolve(v.content.path) === resolve(path));
        if (open) throw Error(`“${basename(path)}” is open in a tab. Close it first, or rename it with Save As.`);
        const to = await libraryMain().renameFile((command, args, id) => registry.invoke(command, args, id), workspaceId, path, String(p.name ?? ""));
        emit("linked-folders-changed", { workspaceId });
        return to;
      }
      case "files-trash": {
        const workspaceId = String(p.workspaceId ?? w.workspaceId ?? "");
        const trashed: string[] = [];
        for (const path of strings(p.paths)) {
          await systemShell.trashItem(path);
          trashed.push(path);
        }
        emit("linked-folders-changed", { workspaceId });
        return trashed;
      }
      // Share (renderer/share): what main knows of a tab, the share sheet, a text file
      // saved where the person chooses (a note's Markdown), a PDF printed, an office export.
      case "share-info": {
        const view = views.get(String(p.viewId));
        return view ? await shareInfo(view) : null;
      }
      case "share-sheet":
        return shareSheet(w, p);
      case "share-save": {
        if (typeof p.text !== "string") throw Error("Nothing to save");
        const extension = String(p.extension ?? "txt").replace(/[^a-z0-9]/gi, "") || "txt";
        const chosen = await nativeServices().save(w.window, {
          defaultPath: join(app.getPath("documents"), shareFileName(String(p.name ?? "Untitled"), extension)),
          kinds: [{ name: String(p.filterName ?? extension.toUpperCase()), extensions: [extension] }],
          allFiles: false,
        });
        if (!chosen) return { path: undefined };
        await writeFile(chosen, p.text, "utf8");
        notify("info", `Exported ${basename(chosen)}`);
        return { path: chosen };
      }
      case "share-print": {
        const path = String(p.path ?? "");
        if (!/\.pdf$/i.test(path) || !(await stat(path).then((s) => s.isFile()).catch(() => false))) throw Error("Only a PDF on this Mac can be printed from here");
        return { printed: await printPdf(path, String(p.title || basename(path, ".pdf")).slice(0, 200)) };
      }
      case "open-content":
        await openContentVerb(w, p);
        break;
      case "history":
        stepHistory(w, String(p.viewId ?? activeViewId(w) ?? ""), Number(p.step) < 0 ? -1 : 1);
        return snapshot(w);
      // A browser tab's bar: reload, and Add to library / In library on an article page.
      // The Find PDF banner over a publisher's page (renderer FindPdfBanner).
      case "find-pdf-banner": {
        const view = views.get(String(p.viewId ?? activeViewId(w) ?? ""));
        if (view?.kind !== "web") throw Error("Not a browser tab");
        await findPdfOp(w, view, String(p.op), typeof p.url === "string" ? p.url : undefined, Number.isFinite(Number(p.x)) ? { x: Number(p.x), y: Number(p.y) } : undefined);
        return snapshot(w);
      }
      case "web-page": {
        const view = views.get(String(p.viewId ?? activeViewId(w) ?? ""));
        if (view?.kind !== "web" || !view.view) throw Error("Not a browser tab");
        if (p.op === "reload") view.view.webContents.reload();
        else if (p.op === "add-article") await browserPages.addArticle(view);
        else if (p.op === "overleaf-cite") await overleafCite(w, view);
        else if (String(p.op).startsWith("proxy-")) await proxyService?.op(view.view.webContents, view.web?.url ?? "", p.op as ProxyOp);
        else if (String(p.op).startsWith("signin-")) await signInService?.op(view.view.webContents, p.op as SignInOp);
        else if (p.op === "open-article" && view.articleState?.sourceId) await openSourcePage(w, { workspaceId: w.workspaceId, sourceId: view.articleState.sourceId });
        return snapshot(w);
      }
      // A note's tab follows its title as it is edited.
      case "content-title":
        setContentTitle(w, p.viewId, p.title, p.icon);
        return snapshot(w);
      case "content-saved": {
        await contentSaved(w, p);
        return snapshot(w);
      }
      case "content-state": {
        contentState(w, p);
        return snapshot(w);
      }
      case "open-url": {
        // "Open in Zotero" on a synced source: selects the item in Zotero.
        if (/^zotero:\/\/select\/library\/items\/[A-Z0-9]{8}$/.test(String(p.url))) return void (await systemShell.openExternal(String(p.url)));
        if (!webUrl(p.url) && !systemUrl(p.url)) throw Error("Unsupported link");
        if (p.external) await systemShell.openExternal(String(webUrl(p.url) ?? systemUrl(p.url)));
        // A linked web project (a workspace item): back to its tab when one is open, else a tab
        // that is that item.
        else if (p.link && typeof p.link.workspaceId === "string" && typeof p.link.recordId === "string" && webUrl(p.url)) {
          const link = { workspaceId: p.link.workspaceId, recordId: p.link.recordId };
          const open = [...views.values()].find((v) => v.kind === "web" && v.link?.recordId === link.recordId && v.link?.workspaceId === link.workspaceId && shellOfView(v.id) === w);
          if (open) focus(open.id);
          else await withPlacement(p, async () => openLink(p.url, w, { link, title: typeof p.link.title === "string" ? p.link.title.slice(0, 200) : undefined }));
        }
        // Beside the view that asked (the Inbox's "o"), when it says so.
        else await withPlacement(p, async () => openLink(p.url, w, { background: Boolean(p.background) }));
        return snapshot(w);
      }
      case "sidebar-width":
        setSidebarWidth(w, p.width);
        return snapshot(w);
      case "inspector-width":
        setInspectorWidth(w, p.width);
        return snapshot(w);
      // A tab dropped from a drag: into a group's strip at `index`, or into a new group
      // on a group's `side` (see tab-strip.tsx).
      case "drop-tab": {
        const tabId = String(p.tabId),
          groupId = String(p.groupId);
        if (p.kind === "move") shellTabLayout.move(w, tabId, groupId, Number.isFinite(Number(p.index)) ? Number(p.index) : undefined);
        else if (p.kind === "split" && (p.side === "left" || p.side === "right")) shellTabLayout.split(w, tabId, groupId, p.side);
        else { layout(w); focusShown(w); }
        return snapshot(w);
      }
      case "split-right":
        splitRight(w, typeof p.tabId === "string" ? p.tabId : undefined);
        return snapshot(w);
      case "focus-group":
        shellGroupLayout.focus(w, String(p.groupId), Boolean(p.keyboard));
        return snapshot(w);
      case "resize-groups":
        shellGroupLayout.resize(w, Array.isArray(p.sizes) ? p.sizes.map(Number) : [], Boolean(p.done));
        return;
      case "equalize-groups":
        shellGroupLayout.equalize(w);
        return snapshot(w);
      // A reader's panel: resized, popped out into a tab of its own, or closed.
      case "panel-resize": {
        const pdf = views.get(tabViewId(String(p.viewId)));
        if (pdf?.panel && Number.isFinite(Number(p.ratio))) pdf.panel.ratio = Math.min(0.8, Math.max(0.2, Number(p.ratio)));
        placeViews(w);
        if (p.done) tabsChanged(w);
        return;
      }
      case "panel-pop-out": {
        const pdf = views.get(tabViewId(String(p.viewId)));
        if (pdf) popOutPanel(w, pdf);
        return snapshot(w);
      }
      case "panel-tab": {
        const pdf = views.get(tabViewId(String(p.viewId)));
        const tab = panelTab(p.tab);
        if (pdf?.panel && tab) {
          pdf.panel.tab = tab;
          pdf.view?.webContents.send("reader-notes", tab);
        }
        tabsChanged(w);
        return snapshot(w);
      }
      case "web-panel": {
        const reader = views.get(tabViewId(String(p.viewId)));
        if (!reader) return false;
        // A PDF's panel too: the agent's sparkle opens it on any reader.
        if (reader.kind === "pdf") return togglePdfPanel(w, reader, panelTab(p.tab));
        return toggleWebPanel(w, reader, panelTab(p.tab));
      }
      case "panel-close": {
        const pdf = views.get(tabViewId(String(p.viewId)));
        if (pdf) closePanel(pdf);
        break;
      }
      case "reorder":
        shellTabLayout.reorder(w, p.tabId, Number(p.index));
        return snapshot(w);
      // A press on the tab strip: the dismiss relay already closes other views' menus.
      case "chrome-pressed":
        return snapshot(w);
      // The strip's tab list: a group's tabs.
      case "tab-menu": {
        const group = w.state.groups.find((g) => g.id === p.groupId) ?? activeGroup(w.state);
        Menu.buildFromTemplate(
          group.tabs.map((tab) => ({
            label: views.get(tab.viewId)?.title ?? "Key",
            type: "radio" as const,
            checked: tab.id === group.activeTabId,
            click: () => {
              w.state = activateWorkspaceTab(w.state, tab.id);
              layout(w);
            },
          })),
        ).popup({ window: w.window, x: Math.round(p.x), y: Math.round(p.y) });
        return snapshot(w);
      }
      case "take-note-appends":
        return takeNoteAppends(String(p.sourceId));
      // "Show in PDF" on a highlight or quote: no search session, just go there.
      case "reader-focus": {
        readerFocus(p);
        return snapshot(w);
      }
      case "open-source-page":
        await openSourcePageVerb(w, p);
        return snapshot(w);
      // Multiple windows: move a tab out to a new window or into another one.
      case "pop-out":
        moveTab(w, String(p.tabId ?? activeWorkspaceTab(w.state)?.id));
        return snapshot(w);
      case "move-to-window": {
        const target = liveShells().find((s) => s.id === p.windowId);
        if (target && target !== w) moveTab(w, String(p.tabId), target);
        return snapshot(w);
      }
      case "tab-context-menu": {
        const tabId = String(p.tabId);
        const found = findTab(w.state, tabId);
        if (!found) return snapshot(w);
        const { tab, group, index } = found;
        const others = liveShells().filter((s) => s !== w);
        const full = w.state.groups.length >= MAX_GROUPS;
        const left = neighbourGroup(w.state, group.id, "left"),
          right = neighbourGroup(w.state, group.id, "right");
        const moveTo = (target: TabGroup) => () => {
          w.state = moveWorkspaceTab(w.state, tabId, target.id);
          layout(w);
        };
        // A browser tab, or a PDF from the web: its page in the system's browser.
        const viewed = views.get(tab.viewId);
        const page = viewed?.web?.url ?? viewed?.temp?.url;
        // A document: its file is Key's to keep, so Save As is here (the rest is Share's).
        const saveAs = viewed && appPlugins.contentHandler(viewed.content?.section)?.save;
        // S7: tab groups (a pinned tab stays out of them), and plugins' `tab/context` entries,
        // which run in the renderer (renderer/tab-menu.ts).
        const tags = w.state.tagGroups ?? [];
        const tagName = (t: { name: string; color: string }) => t.name || `Unnamed ${t.color} group`;
        const grouping: MenuItemConstructorOptions[] = tab.pinned
          ? []
          : [
              { label: "Add Tab to New Group", click: () => { const made = tagTabs(w, [tabId], undefined); if (made) emitTo(w, "tab-group-edit", { groupTag: made }); } },
              ...(tags.some((t) => t.id !== tab.groupTag)
                ? [{ label: "Add Tab to Group", submenu: tags.filter((t) => t.id !== tab.groupTag).map((t) => ({ label: tagName(t), click: () => void tagTabs(w, [tabId], t.id) })) }]
                : []),
              ...(tab.groupTag ? [{ label: "Remove from Group", click: () => void tagTabs(w, [tabId], null) }] : []),
            ];
        const offered = tabMenuOffered(p.contributed);
        const contributed: MenuItemConstructorOptions[] = offered.flatMap((e, i) => [
          ...(i && e.group !== offered[i - 1].group ? [{ type: "separator" as const }] : []),
          { label: e.label, enabled: e.enabled, click: () => emitTo(w, "tab-menu-run", { id: e.id, tabId }) },
        ]);
        Menu.buildFromTemplate([
          // Export, Print, Show in Finder and Copy Link are Share's (renderer/share), for every kind of tab.
          { label: "Share…", click: () => emitTo(w, "share", { viewId: tab.viewId, x: Math.round(p.x), y: Math.round(p.y) }) },
          ...(viewed && saveAs ? [{ label: "Save As…", click: () => void saveAs(w, viewed.id, true) }] : []),
          ...(page ? [{ label: "Open in Default Browser", click: () => void systemShell.openExternal(page) }] : []),
          { type: "separator" as const },
          { label: "New Tab to the Right", click: () => { w.state = addWorkspaceTab(w.state, singleWorkspaceTab(homeView().id), { groupId: group.id, index: index + 1 }); layout(w); } },
          { type: "separator" as const },
          { label: tab.pinned ? "Unpin Tab" : "Pin Tab", click: () => pinTab(w, tabId, !tab.pinned) },
          ...grouping,
          ...(contributed.length ? [{ type: "separator" as const }, ...contributed] : []),
          { type: "separator" as const },
          { label: "Split Right", enabled: !full, click: () => splitRight(w, tabId) },
          ...(left ? [{ label: "Move to Left Group", click: moveTo(left) }] : []),
          ...(right ? [{ label: "Move to Right Group", click: moveTo(right) }] : []),
          { type: "separator" as const },
          { label: "Move to New Window", enabled: allTabs(w.state).length > 1 || others.length > 0, click: () => moveTab(w, tabId) },
          ...(others.length
            ? [
                {
                  label: "Move to Window",
                  submenu: others.map((s) => ({
                    label: windowLabel(s),
                    click: () => moveTab(w, tabId, s),
                  })),
                },
              ]
            : []),
          { type: "separator" as const },
          { label: "Close Tab", click: () => void closeTab(w, tabId) },
          { label: "Close Other Tabs", enabled: tabsToClose(w.state, tabId, "others").length > 0, click: () => void closeTabs(w, tabsToClose(w.state, tabId, "others")) },
          { label: "Close Tabs to the Right", enabled: tabsToClose(w.state, tabId, "right").length > 0, click: () => void closeTabs(w, tabsToClose(w.state, tabId, "right")) },
        ]).popup({ window: w.window, x: Math.round(p.x), y: Math.round(p.y) });
        return snapshot(w);
      }
      // S7: a tab group's chip: rename, colour, fold, ungroup, close.
      case "tab-group-menu": {
        const tag = w.state.tagGroups?.find((t) => t.id === String(p.groupTag));
        if (!tag) return snapshot(w);
        const count = tagGroupTabs(w.state, tag.id).length;
        Menu.buildFromTemplate([
          { label: "Rename Group…", click: () => emitTo(w, "tab-group-edit", { groupTag: tag.id }) },
          {
            label: "Colour",
            submenu: TAG_COLORS.map((color) => ({ label: color[0].toUpperCase() + color.slice(1), type: "radio" as const, checked: tag.color === color, click: () => tagGroupUpdate(w, tag.id, { color }) })),
          },
          { label: tag.collapsed ? "Show Group's Tabs" : "Fold Group", click: () => tagGroupUpdate(w, tag.id, { collapsed: !tag.collapsed }) },
          { label: "New Tab in Group", click: () => newTabInTag(w, tag.id) },
          { type: "separator" as const },
          { label: "Ungroup", click: () => void tagGroupRemove(w, tag.id, false) },
          { label: count === 1 ? "Close Group's Tab" : `Close Group's ${count} Tabs`, click: () => void tagGroupRemove(w, tag.id, true) },
        ]).popup({ window: w.window, x: Math.round(p.x), y: Math.round(p.y) });
        return snapshot(w);
      }
      case "activate":
        w.state = activateWorkspaceTab(w.state, p.tabId);
        break;
      // The tab switcher's overlay: "Show all tabs", a row clicked or hovered, a close button, the backdrop.
      case "tab-switcher":
        await tabSwitcherOp(w, p);
        return snapshot(w);
      case "focus":
        uiHost(w).show(p.viewId);
        return snapshot(w);
      case "close":
        await closeTab(w, p.tabId);
        break;
      // The tab showing `viewId` moves beside the focused group (a group of its own on `edge`).
      case "split": {
        const found = findViewTab(w.state, String(p.viewId));
        if (found) w.state = splitWorkspaceTab(w.state, found.tab.id, activeGroup(w.state).id, p.edge === "left" ? "left" : "right");
        break;
      }
      // Closes the tab showing `viewId`, or the panel when it is one.
      case "close-view":
        await closeView(w, String(p.viewId ?? activeViewId(w)));
        return snapshot(w);
      case "pin":
        pinTab(w, String(p.tabId), Boolean(p.pinned));
        return snapshot(w);
      case "close-tabs":
        if (p.which === "others" || p.which === "right") await closeTabs(w, tabsToClose(w.state, String(p.tabId), p.which));
        return snapshot(w);
      // Workspaces: in place, or (newWindow) beside this window.
      case "switch-workspace":
        await switchWorkspace(w, String(p.workspaceId), Boolean(p.newWindow));
        break;
      // A tab dragged out of the window opens in a new window near the pointer.
      case "tear-off": {
        const found = findTab(w.state, String(p.tabId));
        if (!found || (allTabs(w.state).length === 1 && liveShells().length === 1)) break;
        const at = screen.getCursorScreenPoint();
        moveTab(w, found.tab.id, undefined, { x: at.x - 120, y: at.y - 20 });
        return snapshot(w);
      }
      // A workspace record that stands for a file (a document saved by an earlier
      // version's Office editors) opens in the file's default app.
      case "open-record-file":
        await openRecordFile(w, p.workspaceId, p.recordId);
        break;
      case "open-ref":
        await openRef(w, p.ref);
        return snapshot(w);
      case "link-folder": {
        const [folder] = await nativeServices().open(w.window, { folders: "only" });
        if (folder) {
          const linked: any = await registry.invoke(
            "workspace_link_folder",
            { projectId: p.projectId, path: folder },
            p.workspaceId,
          );
          await registry.invoke(
            "workspace_scan_linked_folder",
            { id: linked.id, maxEntries: 10000 },
            p.workspaceId,
          );
          emit("library-changed");
        }
        break;
      }
    }
    layout(w);
    return snapshot(w);
  };
  ipcMain.handle("key:tab-action", (event, action, p = {}) => shellVerb!(shell(event.sender.id), action, p));
  if (!first) return givenFiles.ready();
  // Tabs exist before the page loads, so nothing opened early lands in front of them.
  if (restoring[0]) await restoreTabs(first, restoring[0].tabs);
  if (!allTabs(first.state).length) home(first);
  startupMark("shell-load");
  await loadShell(first);
  startupMark("shell-loaded");
  layout(first);
  for (const saved of restoring.slice(1)) createShell({ saved });
  if (restoring.length > 1) first.window.focus();
  await firstWorkspace;
  // Files Finder gave Key while it started (Open With, the Dock) open now, in front.
  givenFiles.ready();
  void (officeTabs()?.reopenUnsaved(first, join(app.getPath("userData"), "document-recovery")) ?? Promise.resolve())
    .then(() => layout(first))
    .catch((error) => console.warn(`[key] unsaved documents could not be reopened: ${error instanceof Error ? error.message : error}`));
}
export default { early, start } satisfies ShellEntry;
