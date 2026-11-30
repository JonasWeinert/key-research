/** UI routing only. Window adapters reuse the shell's existing tab/save/reader paths. */
import { ActionRunError } from "../shared/actions";
import { uiActionSpecs, validateUiAction, validateUiResult, type RendererUiContext, type UiActionName, type UiActionParams, type UiOpenContent, type UiPlacement, type UiRevealAnchor, type UiShellContent, type UiWindow } from "../shared/actions-ui";

export interface UiWindowHost {
  snapshot(): UiWindow;
  open(groupId: string, workspaceId: string, content: UiOpenContent): Promise<{ tabId: string; viewId: string }>;
  activate(tabId: string): void;
  close(tabId: string): Promise<boolean>;
  move(tabId: string, groupId: string, index?: number): void;
  split(tabId: string, groupId: string, side: "left" | "right"): void;
  splitRight(tabId: string): void;
  reorder(tabId: string, index: number): void;
  pin(tabId: string, pinned: boolean): void;
  groupFocus(groupId: string, keyboard?: boolean): void;
  groupResize(sizes: number[], done: boolean): void;
  groupEqualize(): void;
  history(viewId: string, step: -1 | 1): void;
  focus(viewId: string): void;
  revealPdf(viewId: string, anchor: Extract<UiRevealAnchor, { kind: "pdf" }>): void;
  /** The shell's own content verbs, shared with its legacy tab actions. */
  openContent(workspaceId: string | undefined, content: UiShellContent, placement?: UiPlacement): Promise<void>;
  openSource(source: Omit<UiActionParams["ui.source.open"], "windowId">): Promise<void>;
  setTitle(viewId: string, title: string): void;
  sidebarWidth(width: number | null): void;
  inspectorWidth(width: number): void;
  overlay(overlayId: string, open: boolean): Promise<{ frames: unknown[] } | void>;
  focusWindow(target: "shell" | "content"): void;
  /** The shell's remaining verbs, each shared with its legacy tab action. */
  show(viewId: string): void;
  switchWorkspace(workspaceId: string, newWindow: boolean): Promise<void>;
  quickCapture(): void;
  tabSwitcher(op: UiActionParams["ui.tabSwitcher"]["op"], tabId?: string, index?: number): Promise<void>;
  openHome(): void;
  openRecordFile(workspaceId: string | undefined, recordId: string): Promise<void>;
  takeNoteAppends(sourceId: string): unknown[];
  paneState(state: Omit<UiActionParams["ui.pane.state"], "windowId">): void;
  paneSaved(viewId: string, recordId: string): Promise<void>;
  searchPreview(preview: Omit<UiActionParams["ui.search.preview"], "windowId">): Promise<void>;
  readerFocus(target: Omit<UiActionParams["ui.reader.focus"], "windowId">): void;
  runCommand(viewId: string, commandId: string): void;
  /** Dialogs and other apps the shell's controls open, each shared with its legacy IPC. */
  addFiles(workspaceId: string, collectionId?: string): Promise<unknown[]>;
  importPaths(workspaceId: string, paths: string[], collectionId?: string): Promise<unknown[]>;
  choosePath(request: Omit<UiActionParams["ui.path.choose"], "windowId">): Promise<string | null>;
  choosePaths(request: Omit<UiActionParams["ui.paths.choose"], "windowId">): Promise<string[]>;
  zoteroPlugin(op?: UiActionParams["ui.zotero.plugin"]["op"]): Promise<unknown>;
  fileOpenIn(path: string, application?: string): Promise<unknown>;
  openPath(path: string): Promise<void>;
  revealPath(path: string): void;
  linkFolder(workspaceId: string): Promise<unknown>;
  openUrl(request: Omit<UiActionParams["ui.url.open"], "windowId">): Promise<void>;
}
export interface UiHosts {
  windows(): UiWindowHost[];
  renderer<T>(action: string, params: Record<string, unknown>): Promise<T>;
}
const unavailable = (action: string, message: string): never => { throw new ActionRunError({ action, code: "target_unavailable", message }); };
const invalid = (action: string, message: string): never => { throw new ActionRunError({ action, code: "invalid_params", message }); };

export class UiActions {
  constructor(private readonly hosts: UiHosts) {}
  list() { return uiActionSpecs(); }
  async run(name: string, params: Record<string, unknown>): Promise<unknown> {
    return validateUiResult(name as UiActionName, await this.execute(name, params));
  }
  private async execute(name: string, params: Record<string, unknown>): Promise<unknown> {
    const p = validateUiAction(name as UiActionName, params);
    const windows = this.hosts.windows();
    if (name === "ui.context" && p.windowId === undefined) return { windows: windows.map(window => window.snapshot()) };
    const window = windows.find(window => window.snapshot().windowId === p.windowId);
    if (!window) return unavailable(name, "The specified window is unavailable");
    const state = window.snapshot();
    switch (name) {
      case "ui.context": {
        const renderer = await this.hosts.renderer<RendererUiContext>(name, p);
        // Never report a closed/replaced target as though its context were still live.
        if (!this.hosts.windows().some(live => live.snapshot().windowId === state.windowId)) return unavailable(name, "The specified window closed while reading context");
        return { windows: this.hosts.windows().map(window => window.snapshot()), renderer };
      }
      case "ui.tab.open": {
        const input = p as UiActionParams["ui.tab.open"];
        if (input.workspaceId !== state.workspaceId) return unavailable(name, "workspaceId differs from the specified window");
        if (!state.groups.some(group => group.groupId === input.groupId)) return unavailable(name, "The specified group does not belong to this window");
        return window.open(input.groupId, input.workspaceId, input.content);
      }
      case "ui.tab.activate":
      case "ui.tab.close": {
        const { tabId } = p as UiActionParams["ui.tab.activate"];
        if (!state.tabs.some(tab => tab.tabId === tabId)) return unavailable(name, "The specified tab does not belong to this window");
        if (name === "ui.tab.close") return { closed: await window.close(tabId) };
        window.activate(tabId); return window.snapshot();
      }
      case "ui.tab.move":
      case "ui.tab.split":
      case "ui.tab.splitRight":
      case "ui.tab.reorder":
      case "ui.tab.pin": {
        const input = p as UiActionParams["ui.tab.move"];
        if (!state.tabs.some(tab => tab.tabId === input.tabId)) return unavailable(name, "The specified tab does not belong to this window");
        if ((name === "ui.tab.move" || name === "ui.tab.split") && !state.groups.some(group => group.groupId === input.groupId)) return unavailable(name, "The specified group does not belong to this window");
        if (name === "ui.tab.move") window.move(input.tabId, input.groupId, input.index);
        else if (name === "ui.tab.split") window.split(input.tabId, input.groupId, (p as UiActionParams["ui.tab.split"]).side);
        else if (name === "ui.tab.splitRight") window.splitRight(input.tabId);
        else if (name === "ui.tab.reorder") window.reorder(input.tabId, (p as UiActionParams["ui.tab.reorder"]).index);
        else window.pin(input.tabId, (p as UiActionParams["ui.tab.pin"]).pinned);
        return window.snapshot();
      }
      case "ui.group.focus": {
        const input = p as UiActionParams["ui.group.focus"];
        if (!state.groups.some(group => group.groupId === input.groupId)) return unavailable(name, "The specified group does not belong to this window");
        window.groupFocus(input.groupId, input.keyboard); return window.snapshot();
      }
      case "ui.group.resize": {
        const input = p as UiActionParams["ui.group.resize"];
        if (input.groupIds.length !== state.groups.length || input.sizes.length !== state.groups.length || state.groups.some((group, index) => group.groupId !== input.groupIds[index])) return unavailable(name, "The window's group order changed; read ui.context before resizing");
        window.groupResize(input.sizes, input.done); return window.snapshot();
      }
      case "ui.group.equalize":
        window.groupEqualize(); return window.snapshot();
      case "ui.content.open": {
        const { workspaceId, content, placement } = p as UiActionParams["ui.content.open"];
        if (!workspaceId && content.section !== "sources") return invalid(name, "workspaceId is required except for the window's own sources");
        await window.openContent(workspaceId, content, placement); return window.snapshot();
      }
      case "ui.source.open": {
        const { windowId: _, ...source } = p as UiActionParams["ui.source.open"];
        await window.openSource(source); return window.snapshot();
      }
      case "ui.pane.title": {
        const { viewId, title } = p as UiActionParams["ui.pane.title"];
        // Titles follow content even while its tab is hidden or docked as a panel.
        if (!state.tabs.some(tab => tab.views.some(view => view.viewId === viewId))) return unavailable(name, "The specified view does not belong to this window");
        window.setTitle(viewId, title); return window.snapshot();
      }
      case "ui.sidebar.width":
        window.sidebarWidth((p as UiActionParams["ui.sidebar.width"]).width); return window.snapshot();
      case "ui.inspector.width":
        window.inspectorWidth((p as UiActionParams["ui.inspector.width"]).width); return window.snapshot();
      case "ui.overlay.open":
        return { frames: ((await window.overlay((p as UiActionParams["ui.overlay.open"]).overlayId, true)) ?? { frames: [] }).frames };
      case "ui.overlay.close":
        await window.overlay((p as UiActionParams["ui.overlay.close"]).overlayId, false); return window.snapshot();
      case "ui.window.focus":
        window.focusWindow((p as UiActionParams["ui.window.focus"]).target); return window.snapshot();
      case "ui.workspace.switch": {
        const input = p as UiActionParams["ui.workspace.switch"];
        await window.switchWorkspace(input.workspaceId, input.newWindow === true); return window.snapshot();
      }
      case "ui.capture.open":
        window.quickCapture(); return window.snapshot();
      case "ui.tabSwitcher": {
        const input = p as UiActionParams["ui.tabSwitcher"];
        await window.tabSwitcher(input.op, input.tabId, input.index); return window.snapshot();
      }
      case "ui.home.open":
        window.openHome(); return window.snapshot();
      case "ui.record.openFile": {
        const input = p as UiActionParams["ui.record.openFile"];
        await window.openRecordFile(input.workspaceId, input.recordId); return window.snapshot();
      }
      case "ui.note.takeAppends":
        return { appends: window.takeNoteAppends((p as UiActionParams["ui.note.takeAppends"]).sourceId) };
      case "ui.pane.state": {
        const { windowId: _, ...state } = p as UiActionParams["ui.pane.state"];
        window.paneState(state); return window.snapshot();
      }
      case "ui.pane.saved": {
        const input = p as UiActionParams["ui.pane.saved"];
        await window.paneSaved(input.viewId, input.recordId); return window.snapshot();
      }
      case "ui.search.preview": {
        const { windowId: _, ...preview } = p as UiActionParams["ui.search.preview"];
        await window.searchPreview(preview); return window.snapshot();
      }
      case "ui.reader.focus": {
        const { windowId: _, ...target } = p as UiActionParams["ui.reader.focus"];
        window.readerFocus(target); return window.snapshot();
      }
      case "ui.command.run": {
        const input = p as UiActionParams["ui.command.run"];
        window.runCommand(input.viewId, input.commandId); return window.snapshot();
      }
      case "ui.files.add": {
        const input = p as UiActionParams["ui.files.add"];
        return { sources: await window.addFiles(input.workspaceId, input.collectionId) };
      }
      case "ui.paths.import": {
        const input = p as UiActionParams["ui.paths.import"];
        return { sources: await window.importPaths(input.workspaceId, input.paths, input.collectionId) };
      }
      case "ui.path.choose": {
        const { windowId: _, ...request } = p as UiActionParams["ui.path.choose"];
        return { path: await window.choosePath(request) };
      }
      case "ui.paths.choose": {
        const { windowId: _, ...request } = p as UiActionParams["ui.paths.choose"];
        return { paths: await window.choosePaths(request) };
      }
      case "ui.zotero.plugin":
        return { plugin: (await window.zoteroPlugin((p as UiActionParams["ui.zotero.plugin"]).op)) ?? null };
      case "ui.file.openIn": {
        const input = p as UiActionParams["ui.file.openIn"];
        return { menu: (await window.fileOpenIn(input.path, input.application)) ?? null };
      }
      case "ui.file.open":
        await window.openPath((p as UiActionParams["ui.file.open"]).path); return window.snapshot();
      case "ui.file.reveal":
        window.revealPath((p as UiActionParams["ui.file.reveal"]).path); return window.snapshot();
      case "ui.folder.link":
        return { folder: (await window.linkFolder((p as UiActionParams["ui.folder.link"]).workspaceId)) ?? null };
      case "ui.url.open": {
        const { windowId: _, ...request } = p as UiActionParams["ui.url.open"];
        await window.openUrl(request); return window.snapshot();
      }
      default: {
        const viewId = (p as UiActionParams["ui.pane.focus"]).viewId;
        const tab = state.tabs.find(tab => tab.views.some(view => view.viewId === viewId));
        if (!tab) return unavailable(name, "The specified view does not belong to this window");
        if (name === "ui.pane.focus") { window.focus(viewId); return window.snapshot(); }
        if (name === "ui.pane.show") { window.show(viewId); return window.snapshot(); }
        // An action may not operate on a tab that is mounted but hidden. Activate explicitly.
        if (!state.groups.some(group => group.activeTabId === tab.tabId)) return unavailable(name, "The specified view is hidden; activate its tab first");
        if (name === "ui.pane.history") { window.history(viewId, (p as UiActionParams["ui.pane.history"]).step); return window.snapshot(); }
        if (name === "ui.reveal") {
          const { anchor } = p as UiActionParams["ui.reveal"];
          const view = tab.views.find(view => view.viewId === viewId)!;
          if (anchor.kind === "pdf") {
            if (view.kind !== "pdf") return unavailable(name, "A PDF anchor requires a PDF reader view");
            window.revealPdf(viewId, anchor); return { queued: true };
          }
          if (view.kind === "pdf") return unavailable(name, "This reader requires a PDF anchor");
        }
        return this.hosts.renderer(name, p);
      }
    }
  }
}
