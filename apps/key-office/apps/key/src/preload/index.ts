import { contextBridge, ipcRenderer, webUtils } from "electron";
import { actionCaller, rendererActionBridge } from "./actions";
import { markGesture, recentInput } from "./gesture";
// A call made within moments of a click or key press answers it (preload/gesture.ts).
const answersInput = recentInput(window);
contextBridge.exposeInMainWorld("key", {
  // Automated checks run without first-use tips unless they ask for them (renderer/explain.tsx).
  automation: process.env.KEY_SKIP_ONBOARDING === "1" && process.env.KEY_SHOW_TIPS !== "1",
  // Database search shows sample data (renderer/db-search-mock.ts) for checks without the engine.
  dbSearchMock: process.env.KEY_DB_SEARCH_MOCK === "1",
  invoke: (
    command: string,
    args?: unknown,
    workspaceId?: string,
    options?: unknown,
  ) =>
    // A call made right after a click or key press is the user's: the host serves it first.
    ipcRenderer.invoke("key:invoke", command, args, workspaceId, markGesture(options as object | undefined, answersInput)),
  workspaces: () => ipcRenderer.invoke("key:workspaces"),
  // The kernel's plugin lifecycle (main/kernel/ipc.ts), for Settings › Plugins.
  kernelStatus: () => ipcRenderer.invoke("key:kernel-status"),
  kernelPlugins: () => ipcRenderer.invoke("key:kernel-plugins"),
  setKernelPlugin: (id: string, on: boolean) => ipcRenderer.invoke("key:kernel-plugin-set", id, on),
  // The sites plugins may work on through the browser add-on, and withdrawing them.
  siteGrants: () => ipcRenderer.invoke("key:kernel-site-grants"),
  revokeSiteGrant: (pluginId: string, site?: string) => ipcRenderer.invoke("key:kernel-site-revoke", pluginId, site),
  // A plugin's own secrets: names and hints, and setting or removing one.
  pluginSecrets: (pluginId: string) => ipcRenderer.invoke("key:kernel-plugin-secrets", pluginId),
  setPluginSecret: (pluginId: string, name: string, value: string) => ipcRenderer.invoke("key:kernel-plugin-secret-set", pluginId, name, value),
  // Seams and their providers, and picking which plugin provides one (a transcriber).
  kernelSeams: () => ipcRenderer.invoke("key:kernel-seams"),
  chooseSeamProvider: (seam: string, plugin: string) => ipcRenderer.invoke("key:kernel-seam-choose", seam, plugin),
  addWorkspace: () => ipcRenderer.invoke("key:add-workspace"),
  // The workspaces window (main/launcher.ts); "show" works from any window.
  launcher: (action: string, payload?: unknown) => ipcRenderer.invoke("key:launcher", action, payload),
  removeWorkspace: (workspaceId: string) => ipcRenderer.invoke("key:remove-workspace", workspaceId),
  moveWorkspace: (workspaceId: string) => ipcRenderer.invoke("key:move-workspace", workspaceId),
  keyboardRecording: (recording: boolean) => ipcRenderer.send("key:keyboard-recording", recording),
  viewCommands: (viewId: string) => ipcRenderer.invoke("key:view-commands", viewId),
  runViewCommand: (viewId: string, id: string) => ipcRenderer.invoke("key:run-view-command", viewId, id),
  runShellCommand: (id: string) => ipcRenderer.send("key:run-shell-command", id),
  syncCommands: (metadata: unknown) => ipcRenderer.send("key:commands", metadata),
  // S9: the plugins' and the editor's menu-bar entries for the focused context (contributions/menubar.ts).
  syncMenubar: (entries: unknown) => ipcRenderer.send("key:menubar", entries),
  // Sandboxed plugins' UI (main/plugin-runtime/ipc.ts): the shell mounts surfaces and draws the
  // trees main relays; it never talks to a plugin's worker itself.
  pluginUi: {
    plugins: () => ipcRenderer.invoke("plugin-ui:plugins"),
    mount: (surface: string, pluginId: string, render: string, props: unknown) => ipcRenderer.send("plugin-ui:mount", surface, pluginId, render, props),
    update: (surface: string, props: unknown) => ipcRenderer.send("plugin-ui:update", surface, props),
    unmount: (surface: string) => ipcRenderer.send("plugin-ui:unmount", surface),
    event: (surface: string, handler: string, args: unknown[]) => ipcRenderer.send("plugin-ui:event", surface, handler, args),
    action: (surface: string, name: string, params: unknown) => ipcRenderer.invoke("plugin-ui:action", surface, name, params),
    menu: (pluginId: string, name: string, params: unknown) => ipcRenderer.invoke("plugin-ui:menu", pluginId, name, params),
    restart: (pluginId: string) => ipcRenderer.send("plugin-ui:restart", pluginId),
    settings: (pluginId: string, values?: unknown) => ipcRenderer.invoke("plugin-ui:settings", pluginId, values),
    asset: (pluginId: string, path: string) => ipcRenderer.invoke("plugin-ui:asset", pluginId, path),
    webview: (op: "show" | "move" | "close", id: string, payload?: unknown) => ipcRenderer.send("plugin-ui:webview", op, id, payload),
    onMessage: (callback: (message: unknown) => void) => {
      const listener = (_: unknown, message: unknown) => callback(message);
      ipcRenderer.on("plugin-ui:message", listener);
      return () => ipcRenderer.removeListener("plugin-ui:message", listener);
    },
    // Key's confirmation sheet for a plugin's destructive or sealed call (main/kernel/confirm-sheet.ts).
    onConfirm: (callback: (request: unknown) => void) => {
      const listener = (_: unknown, request: unknown) => callback(request);
      ipcRenderer.on("plugin-ui:confirm", listener);
      return () => ipcRenderer.removeListener("plugin-ui:confirm", listener);
    },
    answerConfirm: (id: number, allowed: boolean) => ipcRenderer.send("plugin-ui:confirm-answer", id, allowed),
  },
  // Settings › Plugins › Activity (main/scheduler-activity.ts).
  scheduler: {
    activity: () => ipcRenderer.invoke("key:scheduler-activity"),
    control: (request: unknown) => ipcRenderer.invoke("key:scheduler-control", request),
    uninstall: (plugin: string, data: string) => ipcRenderer.invoke("key:plugin-uninstall", plugin, data),
    install: (path: string, dryRun: boolean) => ipcRenderer.invoke("key:plugin-install", path, dryRun),
  },
  // Plugin themes (main/themes.ts): what every window applies, the list and the choice.
  theme: {
    active: () => ipcRenderer.invoke("key:theme-active"),
    list: () => ipcRenderer.invoke("key:theme-list"),
    choose: (choice: unknown) => ipcRenderer.invoke("key:theme-choose", choice),
    onChange: (callback: (theme: unknown) => void) => {
      const listener = (_: unknown, theme: unknown) => callback(theme);
      ipcRenderer.on("theme-changed", listener);
      return () => ipcRenderer.removeListener("theme-changed", listener);
    },
  },
  appSettings: () => ipcRenderer.invoke("key:app-settings"),
  setAppSettings: (patch: unknown) => ipcRenderer.invoke("key:set-app-settings", patch),
  // Spelling & AutoCorrect, one setup for every editor (main/spelling.ts).
  spelling: (action: string, payload?: unknown) => ipcRenderer.invoke("key:spelling", action, payload),
  tabs: () => ipcRenderer.invoke("key:tabs"),
  openSources: (id?: string) => ipcRenderer.invoke("key:open-sources", id),
  importZotero: (options?: unknown) => ipcRenderer.invoke("key:import-zotero", options),
  zoteroWorkspace: (workspaceId?: string) => ipcRenderer.invoke("key:zotero-workspace", workspaceId),
  syncZotero: () => ipcRenderer.invoke("key:sync-zotero"),
  zoteroPlugin: (action?: "wake" | "status" | "install" | "restart" | "open") => ipcRenderer.invoke("key:zotero-plugin", action),
  importPaths: (workspaceId: string, paths: string[], collectionId?: string) =>
    ipcRenderer.invoke("key:import-paths", workspaceId, paths, collectionId),
  writeClipboard: (data: { text: string; html?: string; rtf?: string }) => ipcRenderer.invoke("key:write-clipboard", data),
  thumbnail: (path: string, size?: number) => ipcRenderer.invoke("key:thumbnail", path, size),
  pathForFile: (file: File) => webUtils.getPathForFile(file),
  startFileDrag: (paths: string[]) => ipcRenderer.send("key:start-file-drag", paths),
  captureSave: (text: string) => ipcRenderer.invoke("key:capture-save", text),
  // The menu bar panel (main/tray-panel.ts): its state, searches, copies, adds and closing.
  trayPanel: (op: string, payload?: unknown) => ipcRenderer.invoke("key:tray-panel", op, payload),
  // The citation finder's own window (office.citation.pick): what it is asked, and its answer.
  citeFinderRequest: () => ipcRenderer.invoke("key:cite-finder-request"),
  citeFinderDone: (items: unknown[] | null) => ipcRenderer.invoke("key:cite-finder-done", items),
  openSource: (source: unknown, hit?: unknown, results?: unknown[]) =>
    ipcRenderer.invoke("key:open-source", source, hit, results),
  tabAction: (action: string, payload?: unknown) =>
    ipcRenderer.invoke("key:tab-action", action, payload),
  /** This window's numeric id, the explicit windowId of its own ui.* catalogue calls. */
  actionWindowId: () => ipcRenderer.sendSync("key:action-window-id") as number,
  officeActions: (kind?: string) => ipcRenderer.invoke("key:office-actions", kind),
  officeAction: (name: string, params?: Record<string, unknown>) => ipcRenderer.invoke("key:office-action", name, params),
  // R21: a deck's kept rich comments (plugins/org.key.office/main/comment-records.ts).
  officeCommentRecords: (op: "list" | "put", workspaceId: string, path: string, record?: unknown) => ipcRenderer.invoke("key:office-comment-records", op, workspaceId, path, record),
  actions: (workspaceId: string) => ipcRenderer.invoke("key:actions", workspaceId),
  action: actionCaller(ipcRenderer, answersInput),
  ...rendererActionBridge(ipcRenderer),
  readerBack: () => ipcRenderer.invoke("key:reader-back"),
  readerDismiss: () => ipcRenderer.invoke("key:reader-dismiss"),
  readerNotes: (tab?: string) => ipcRenderer.invoke("key:reader-notes", tab),
  readerAddToNote: (passage: unknown) => ipcRenderer.invoke("key:reader-add-to-note", passage),
  readerSendTo: (highlight: unknown) => ipcRenderer.invoke("key:reader-send-to", highlight),
  readerAnalysis: () => ipcRenderer.invoke("key:reader-analysis"),
  readerReanalyze: () => ipcRenderer.invoke("key:reader-reanalyze"),
  readerOpenSource: (sourceId: string, where?: "tab" | "split") => ipcRenderer.invoke("key:reader-open-source", sourceId, where),
  readerReadSource: (sourceId: string) => ipcRenderer.invoke("key:reader-read-source", sourceId),
  findPdfState: (workspaceId: string, sourceId: string) => ipcRenderer.invoke("key:find-pdf-state", workspaceId, sourceId),
  readerOpenItem: (item: unknown) => ipcRenderer.invoke("key:reader-open-item", item),
  readerResult: (direction: number) =>
    ipcRenderer.invoke("key:reader-result", direction),
  readerReady: () => ipcRenderer.invoke("key:reader-ready"),
  // A PDF opened from the web (see main/browser).
  readerAddToLibrary: () => ipcRenderer.invoke("key:reader-add-to-library"),
  readerOpenInLibrary: () => ipcRenderer.invoke("key:reader-open-in-library"),
  readerOpenPage: () => ipcRenderer.invoke("key:reader-open-page"),
  clearBrowsingData: () => ipcRenderer.invoke("key:clear-browsing-data"),
  // Add a work to the library from a source's context (renderer/add-from-source.tsx): the
  // window's shell asks which collections and resolves with the added source, or null.
  addFromSource: (request: { origin: { workspaceId: string; sourceId?: string | null }; work: Record<string, unknown> }) => ipcRenderer.invoke("key:add-from-source", request),
  addFromSourceDone: (requestId: string, result: unknown) => ipcRenderer.invoke("key:add-from-source-done", requestId, result),
  readerState: (state: unknown) => ipcRenderer.send("key:reader-state", state),
  // The status bar (shared/status-items.ts): a native view's own items, and their clicks.
  setStatusItems: (items: unknown) => ipcRenderer.send("key:status-items", items),
  onStatusItem: (callback: (id: string) => void) => {
    const listener = (_: unknown, value: { id?: unknown }) => typeof value?.id === "string" && callback(value.id);
    ipcRenderer.on("status-item-invoke", listener);
    return () => ipcRenderer.removeListener("status-item-invoke", listener);
  },
  statusItems: () => ipcRenderer.invoke("key:status-items"),
  invokeStatusItem: (viewId: string, id: string) => ipcRenderer.invoke("key:status-item-invoke", viewId, id),
  notices: () => ipcRenderer.invoke("key:notices"),
  nativeEditHistory: (undo: boolean) => ipcRenderer.send("key:native-edit-history", undo),
  // The DOCX editor's engine (main/office-host.ts): `connect` asks for a MessagePort of this
  // page's own, which arrives as a window message `{ type: "key:docx-port" }` carrying it
  // (renderer/office/transport.ts), so tiles never pass through the bridge or the library's IPC.
  docx: {
    connect: () => ipcRenderer.send("key:docx-connect"),
    available: () => ipcRenderer.invoke("key:docx-available"),
  },
  // A slide show's own windows (renderer/show, main/slide-show.ts): what this window shows (the
  // audience's slides or the presenter view), and messages between the show's windows.
  show: {
    init: () => ipcRenderer.invoke("key:show-init"),
    send: (message: unknown) => ipcRenderer.send("key:show-send", message),
    end: (result?: unknown) => ipcRenderer.invoke("key:show-end", result),
    swap: () => ipcRenderer.invoke("key:show-swap"),
    on: (callback: (message: unknown) => void) => {
      const listener = (_: unknown, value: unknown) => callback(value);
      ipcRenderer.on("show-message", listener);
      return () => ipcRenderer.removeListener("show-message", listener);
    },
  },
  on: (event: string, callback: (value: unknown) => void) => {
    if (
      ![
        "keyboard-settings-changed",
        "reader-settings-changed",
        "search-open",
        "plugin-state-changed",
        "tabs-changed",
        "global-overlay-frames",
        "zotero-syncing",
        "save-content",
        "property-definitions-changed",
        "library-changed",
        "database-changed",
        "database-history",
        "fill-progress",
        "open-settings",
        "open-workspace-settings",
        "note-changed",
        "links-changed",
        "linked-folders-changed",
        "note-append",
        "note-reveal",
        "annotations-changed",
        "search-target",
        "reader-focus",
        "reader-notes",
        "search-navigation",
        "operation-error",
        "focus-pane",
        "open-workspace-switcher",
        "toggle-inspector",
        "registered-command",
        "view-commands-changed",
        "command",
        "send-items",
        "browser-notice",
        "dismiss-overlays",
        "status-items",
        "app-notice",
        "proxies-changed",
        "access-changed",
        // Agent threads (org.key.agent): a thread's events, from main's bus.
        "agent-event",
        "access-needs-you", "find-pdf-state", "find-pdf-stage",
        "add-from-source",
        "full-screen",
        // The menu bar panel came up again (main/tray-panel.ts).
        "tray-panel-shown",
        "open-item-link",
        "library-sources-changed",
        "tips-changed",
        "launcher-changed",
        "workspaces-changed",
        "launcher-command",
        "tab-switcher",
        "web-providers-changed",
        "review-changed",
        // Linked review records: a source's details edited, a review opened at a passage.
        "source-metadata-changed",
        "review-reveal",
        // Documents (renderer/office): opened at a heading or passage; their file changed elsewhere.
        "document-reveal",
        "document-disk",
        // A slide show of a deck ended at a slide (main/slide-show.ts).
        "show-ended",
        // Share (renderer/share): ⌥⌘S, File › Share…, a tab's menu.
        "share",
        // S7: a tab's menu ran a plugin's entry (renderer/tab-menu.ts); a tab group takes its name.
        "tab-menu-run",
        "tab-group-edit",
        // Spelling & AutoCorrect changed (a setting, Key's dictionary, Ignore All).
        "spelling-changed",
      ].includes(event)
    )
      throw Error("Unknown event");
    const listener = (_: unknown, value: unknown) => callback(value);
    ipcRenderer.on(event, listener);
    return () => ipcRenderer.removeListener(event, listener);
  },
});
// A port can't cross the context bridge as a value; posted to this same window, the page owns it.
ipcRenderer.on("docx-port", (event) => window.postMessage({ type: "key:docx-port" }, "*", event.ports));
// Uncaught page errors go to the log (main/app-notices.ts).
const reportError = (message: unknown, detail?: unknown) =>
  ipcRenderer.send("key:report-error", { message: String(message), detail: detail === undefined ? undefined : String(detail) });
window.addEventListener("error", (event) => reportError(event.message, (event.error as Error | undefined)?.stack));
window.addEventListener("unhandledrejection", (event) => {
  const reason = event.reason as Error | undefined;
  reportError(reason?.message ?? reason, reason?.stack);
});
