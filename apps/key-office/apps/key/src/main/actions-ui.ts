/** UI routing only. Window adapters reuse the shell's existing tab/save/reader paths. */
import { ActionRunError } from "../shared/actions";
import { uiVerbRequest } from "../shared/actions-ui-verbs";
import type { OsOpenDialog, OsSaveDialog } from "../shared/actions-os";
import { uiActionSpecs, validateUiAction, validateUiResult, type RendererUiContext, type UiActionName, type UiActionParams, type UiShellContent, type UiPlacement, type UiRevealAnchor, type UiWindow, type FileHandle } from "../shared/actions-ui";

export interface UiWindowHost {
  snapshot(): UiWindow;
  open(groupId: string, workspaceId: string, content: UiShellContent): Promise<{ tabId: string; viewId: string }>;
  activate(tabId: string): void;
  close(tabId: string): Promise<boolean>;
  move(tabId: string, groupId: string, index?: number): void;
  split(tabId: string, groupId: string, side: "left" | "right"): void;
  splitRight(tabId?: string): void;
  reorder(tabId: string, index: number): void;
  pin(tabId: string, pinned: boolean): void;
  /** S7: tab groups, and tabs as recipes (bookmarks and sets). */
  tagTabs?(tabIds: string[], groupTag: string | null | undefined, group: { name?: string; color?: string }): string | null;
  tagGroupUpdate?(groupTag: string, patch: { name?: string; color?: string; collapsed?: boolean }): void;
  tagGroupRemove?(groupTag: string, closeTabs: boolean): Promise<void>;
  tabRef?(tabId: string): { ref: Record<string, unknown> | null; title: string };
  savedTabs?(): Record<string, unknown>;
  restoreTabs?(saved: Record<string, unknown>): Promise<void>;
  groupFocus(groupId: string, keyboard?: boolean): void;
  groupResize(sizes: number[], done: boolean): void;
  groupEqualize(): void;
  history(viewId: string, step: -1 | 1): void;
  /** S2: the places Back and Forward would show, nearest first. */
  paneHistory?(viewId: string): { back: { title: string; kind: string }[]; forward: { title: string; kind: string }[] };
  focus(viewId: string): void;
  revealPdf(viewId: string, anchor: Extract<UiRevealAnchor, { kind: "pdf" }>): void;
  /** The shell's own content verbs, shared with its legacy tab actions. */
  openContent(workspaceId: string | undefined, content: UiShellContent, placement?: UiPlacement): Promise<void>;
  openSource(source: { workspaceId: string; sourceId: string; title?: string; read?: boolean; pdf?: Record<string, unknown>; placement?: UiPlacement }): Promise<void>;
  setTitle(viewId: string, title: string, icon?: string, key?: string): void;
  sidebarWidth(width: number | null): void;
  inspectorWidth(width: number): void;
  contentFrame?(frame: Omit<UiActionParams["ui.content.setFrame"], "windowId">): void;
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
  /** Search Everything, with `text` typed in when given. */
  openSearch(text?: string): void;
  searchPreview(preview: Omit<UiActionParams["ui.search.preview"], "windowId">): Promise<void>;
  readerFocus(target: Omit<UiActionParams["ui.reader.focus"], "windowId">): void;
  runCommand(viewId: string, commandId: string): void;
  /** Main's single implementation of a tab verb (shared/actions-ui-verbs.ts), as the legacy
   *  key:tab-action handler runs it for this window. */
  verb(verb: string, payload: Record<string, unknown>): Promise<unknown>;
  /** Native OS services (os.*), each shared with its legacy preload call. */
  /** `decision`: the kernel's approval of the os.dialog.* call, which its panel is drawn for. */
  openDialog(request: OsOpenDialog, decision?: number): Promise<string[]>;
  saveDialog(request: OsSaveDialog, decision?: number): Promise<string | null>;
  openPath(path: string): Promise<void>;
  revealPath(path: string): void;
  openWith(path: string, app?: string): Promise<unknown>;
  zoteroPlugin(op?: UiActionParams["ui.zotero.plugin"]["op"]): Promise<unknown>;
  /** The other native OS services (drag-out, notifications, mail, system services), drawn or
   *  performed for the kernel's `decision` (main/native-services.ts). */
  osService(action: "os.drag.start" | "os.notification.post" | "os.notification.withdraw" | "os.mail.compose" | "os.services.invoke", request: Record<string, unknown>, decision?: number): Promise<unknown>;
}
export interface UiHosts {
  windows(): UiWindowHost[];
  renderer<T>(action: string, params: Record<string, unknown>): Promise<T>;
  /** Whether the library item a tab target names exists; undefined when it can't tell. */
  exists?(workspaceId: string, kind: UiTargetKind, id: string): Promise<boolean | undefined>;
  /** The files that handles name (`{workspaceId, itemId, file?}`), resolved by the workspace's
   *  host after the kernel approved the call; throws for an item without a file. */
  resolveFiles?(handles: FileHandle[]): Promise<string[]>;
  /** The menu bar as data (main/menubar's menubarTree), for ui.menubar.get. */
  menubar?(): unknown[];
}

/** Native services take handles (sandboxed plugins) or paths (trusted callers): after the
 *  kernel's decision, handles become the paths the presenter and kernel act on. */
export async function withResolvedFiles(name: string, p: Record<string, unknown>, resolve: UiHosts["resolveFiles"]): Promise<Record<string, unknown>> {
  if (!name.startsWith("os.") || (p.files === undefined && p.file === undefined)) return p;
  const { files, file, ...rest } = p as { files?: FileHandle[]; file?: FileHandle } & Record<string, unknown>;
  if (!resolve) throw new ActionRunError({ action: name, code: "target_unavailable", message: "Files named by item cannot be resolved here" });
  if (file) {
    const [path] = await resolve([file]);
    return { ...rest, path };
  }
  const paths = await resolve(files ?? []);
  const key = name === "os.mail.compose" ? "attachments" : "paths";
  return { ...rest, [key]: [...((rest[key] as string[] | undefined) ?? []), ...paths] };
}
/** The targets of ui.tab.open that name one library item, checked before a tab opens. */
export type UiTargetKind = "source" | "note" | "canvas";
function namedItem(target: UiActionParams["ui.tab.open"]["target"]): { kind: UiTargetKind; id: string } | null {
  if (target.section === "source" || target.section === "webpage") return { kind: "source", id: target.sourceId };
  if (target.section === "note") return { kind: "note", id: target.noteId };
  if (target.section === "canvas") return { kind: "canvas", id: target.canvasId };
  return null;
}
const unavailable = (action: string, message: string): never => { throw new ActionRunError({ action, code: "target_unavailable", message }); };
const invalid = (action: string, message: string): never => { throw new ActionRunError({ action, code: "invalid_params", message }); };
/** `os.file.*`'s file: its path, or the path its handle resolved to. */
const filePath = (action: string, p: unknown): string => (p as { path?: string }).path ?? invalid(action, "Name a file: a path or a handle {workspaceId, itemId}");
const notFound = (action: string, message: string): never => { throw new ActionRunError({ action, code: "not_found", message }); };

export class UiActions {
  constructor(private readonly hosts: UiHosts) {}
  list() { return uiActionSpecs(); }
  /** `decision`: the kernel's approval, which native OS services (os.*) present for. */
  async run(name: string, params: Record<string, unknown>, decision?: number): Promise<unknown> {
    return validateUiResult(name as UiActionName, await this.execute(name, params, decision));
  }
  private async execute(name: string, params: Record<string, unknown>, decision?: number): Promise<unknown> {
    const p = await withResolvedFiles(name, validateUiAction(name as UiActionName, params) as Record<string, unknown>, this.hosts.resolveFiles) as ReturnType<typeof validateUiAction>;
    const windows = this.hosts.windows();
    if (name === "ui.context" && p.windowId === undefined) return { windows: windows.map(window => window.snapshot()) };
    // S9: the app's one menu bar, for the focused window.
    if (name === "ui.menubar.get") return { menus: this.hosts.menubar?.() ?? [] };
    const window = windows.find(window => window.snapshot().windowId === p.windowId);
    if (!window) return unavailable(name, "The specified window is unavailable");
    const state = window.snapshot();
    const verb = uiVerbRequest(name, p as Record<string, unknown>);
    if (verb) {
      const payload = decision && name.startsWith("os.") ? { ...verb.payload, $decision: decision } : verb.payload;
      const reply = verb.reply(await window.verb(verb.verb, payload));
      return reply === undefined ? window.snapshot() : reply;
    }
    switch (name) {
      case "ui.context": {
        const renderer = await this.hosts.renderer<RendererUiContext>(name, p);
        // Never report a closed/replaced target as though its context were still live.
        if (!this.hosts.windows().some(live => live.snapshot().windowId === state.windowId)) return unavailable(name, "The specified window closed while reading context");
        return { windows: this.hosts.windows().map(window => window.snapshot()), renderer };
      }
      // S12: the bars' layout and pins are the window's renderer's (it holds the command registry).
      case "ui.layout.get":
      case "ui.layout.set":
      case "ui.quickActions.list":
      case "ui.pin.add":
      case "ui.pin.remove":
        return this.hosts.renderer(name, p);
      case "ui.tab.open": {
        const { workspaceId, target, groupId, placement } = p as UiActionParams["ui.tab.open"];
        if (groupId !== undefined && placement) return invalid(name, "groupId and placement exclude each other");
        if (!workspaceId && target.section !== "sources") return invalid(name, "workspaceId is required except for the window's own sources");
        // An id that names nothing is reported as such, before any tab opens.
        const item = namedItem(target);
        if (item && workspaceId && (await this.hosts.exists?.(workspaceId, item.kind, item.id)) === false) return notFound(name, `No ${item.kind} \`${item.id}\``);
        // A record named by id opens as the shell's record content.
        const content = (target.section === "record" && "recordId" in target ? { section: "record", record: { id: target.recordId } } : target) as UiShellContent;
        if (groupId !== undefined) {
          if (workspaceId !== state.workspaceId) return unavailable(name, "workspaceId differs from the specified window");
          if (!state.groups.some(group => group.groupId === groupId)) return unavailable(name, "The specified group does not belong to this window");
          if (target.section === "source" && (target.read !== undefined || target.pdf !== undefined)) return invalid(name, "A source opened in a named group cannot read");
          const opened = await window.open(groupId, workspaceId, content);
          return { ...window.snapshot(), opened };
        }
        // A source page, reading its PDF or not, is the source-page verb (the content verb has no source section).
        if (target.section === "source") {
          const { section: _section, ...source } = target;
          await window.openSource({ workspaceId: workspaceId!, ...source, ...(placement ? { placement } : {}) });
        } else await window.openContent(workspaceId, content, placement);
        return window.snapshot();
      }
      case "ui.tab.activate":
      case "ui.tab.close": {
        const { tabId } = p as UiActionParams["ui.tab.activate"];
        if (!state.tabs.some(tab => tab.tabId === tabId)) return unavailable(name, "The specified tab does not belong to this window");
        if (name === "ui.tab.close") return { closed: await window.close(tabId) };
        window.activate(tabId); return window.snapshot();
      }
      case "ui.tab.split": {
        const { tabId, groupId, direction } = p as UiActionParams["ui.tab.split"];
        if (tabId !== undefined && !state.tabs.some(tab => tab.tabId === tabId)) return unavailable(name, "The specified tab does not belong to this window");
        if (groupId === undefined) {
          // Split Right without a tab is the palette's: the focused tab, or Home with none.
          if (direction !== "right") return invalid(name, "Without groupId only the right split exists");
          window.splitRight(tabId);
        } else {
          if (tabId === undefined) return invalid(name, "Splitting into a group needs tabId");
          if (!state.groups.some(group => group.groupId === groupId)) return unavailable(name, "The specified group does not belong to this window");
          window.split(tabId, groupId, direction);
        }
        return window.snapshot();
      }
      case "ui.tab.move":
      case "ui.tab.reorder":
      case "ui.tab.pin": {
        const input = p as UiActionParams["ui.tab.move"];
        if (!state.tabs.some(tab => tab.tabId === input.tabId)) return unavailable(name, "The specified tab does not belong to this window");
        if (name === "ui.tab.move" && !state.groups.some(group => group.groupId === input.groupId)) return unavailable(name, "The specified group does not belong to this window");
        if (name === "ui.tab.move") window.move(input.tabId, input.groupId, input.index);
        else if (name === "ui.tab.reorder") window.reorder(input.tabId, (p as UiActionParams["ui.tab.reorder"]).index);
        else window.pin(input.tabId, (p as UiActionParams["ui.tab.pin"]).pinned);
        return window.snapshot();
      }
      case "ui.tab.group": {
        const { tabIds, groupTag, name: tagName, color } = p as UiActionParams["ui.tab.group"];
        if (!window.tagTabs) return unavailable(name, "Tab groups are not available in this window");
        if (!tabIds.length) return invalid(name, "Name at least one tab");
        if (tabIds.some(tabId => !state.tabs.some(tab => tab.tabId === tabId))) return unavailable(name, "The specified tab does not belong to this window");
        if (typeof groupTag === "string" && !state.tagGroups?.some(group => group.id === groupTag)) return unavailable(name, "The specified tab group does not belong to this window");
        if (tabIds.every(tabId => state.tabs.find(tab => tab.tabId === tabId)?.pinned)) return unavailable(name, "Pinned tabs stay out of tab groups");
        const made = window.tagTabs(tabIds, groupTag, { name: tagName, color });
        return { ...window.snapshot(), groupTag: made };
      }
      case "ui.tabGroup.update":
      case "ui.tabGroup.remove": {
        const { groupTag } = p as UiActionParams["ui.tabGroup.update"];
        if (!window.tagGroupUpdate || !window.tagGroupRemove) return unavailable(name, "Tab groups are not available in this window");
        if (!state.tagGroups?.some(group => group.id === groupTag)) return unavailable(name, "The specified tab group does not belong to this window");
        if (name === "ui.tabGroup.update") {
          const { name: tagName, color, collapsed } = p as UiActionParams["ui.tabGroup.update"];
          window.tagGroupUpdate(groupTag, { name: tagName, color, collapsed });
        } else await window.tagGroupRemove(groupTag, (p as UiActionParams["ui.tabGroup.remove"]).closeTabs === true);
        return window.snapshot();
      }
      case "ui.tab.ref": {
        const { tabId } = p as UiActionParams["ui.tab.ref"];
        if (!window.tabRef) return unavailable(name, "Tab recipes are not available in this window");
        if (!state.tabs.some(tab => tab.tabId === tabId)) return unavailable(name, "The specified tab does not belong to this window");
        return window.tabRef(tabId);
      }
      case "ui.tabs.saved":
        if (!window.savedTabs) return unavailable(name, "Tab sets are not available in this window");
        return { saved: window.savedTabs() };
      case "ui.tabs.restore":
        if (!window.restoreTabs) return unavailable(name, "Tab sets are not available in this window");
        await window.restoreTabs((p as UiActionParams["ui.tabs.restore"]).saved);
        return window.snapshot();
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
      case "ui.pane.setTitle": {
        const { viewId, title, icon, key } = p as UiActionParams["ui.pane.setTitle"];
        // Titles follow content even while its tab is hidden or docked as a panel.
        if (!state.tabs.some(tab => tab.views.some(view => view.viewId === viewId))) return unavailable(name, "The specified view does not belong to this window");
        window.setTitle(viewId, title, icon, key); return window.snapshot();
      }
      case "ui.sidebar.setWidth":
        window.sidebarWidth((p as UiActionParams["ui.sidebar.setWidth"]).width); return window.snapshot();
      case "ui.inspector.setWidth":
        window.inspectorWidth((p as UiActionParams["ui.inspector.setWidth"]).width); return window.snapshot();
      case "ui.content.setFrame": {
        const { windowId: _, ...frame } = p as UiActionParams["ui.content.setFrame"];
        window.contentFrame?.(frame); return window.snapshot();
      }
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
      case "ui.search.open":
        window.openSearch((p as UiActionParams["ui.search.open"]).text); return window.snapshot();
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
      case "ui.zotero.plugin":
        return { plugin: (await window.zoteroPlugin((p as UiActionParams["ui.zotero.plugin"]).op)) ?? null };
      case "os.dialog.open": {
        const { windowId: _, ...request } = p as UiActionParams["os.dialog.open"];
        return { paths: await window.openDialog(request, decision) };
      }
      case "os.dialog.save": {
        const { windowId: _, ...request } = p as UiActionParams["os.dialog.save"];
        return { path: await window.saveDialog(request, decision) };
      }
      case "os.drag.start":
      case "os.notification.withdraw": {
        const { windowId: _, ...request } = p as Record<string, unknown>;
        await window.osService(name, request, decision); return window.snapshot();
      }
      case "os.notification.post":
      case "os.mail.compose":
      case "os.services.invoke": {
        const { windowId: _, ...request } = p as Record<string, unknown>;
        return window.osService(name, request, decision);
      }
      case "os.file.open":
        await window.openPath(filePath(name, p)); return window.snapshot();
      case "os.file.reveal":
        window.revealPath(filePath(name, p)); return window.snapshot();
      case "os.file.openWith": {
        const input = p as UiActionParams["os.file.openWith"];
        return { menu: (await window.openWith(filePath(name, p), input.app)) ?? null };
      }
      default: {
        const viewId = (p as UiActionParams["ui.pane.focus"]).viewId;
        const tab = state.tabs.find(tab => tab.views.some(view => view.viewId === viewId));
        if (!tab) return unavailable(name, "The specified view does not belong to this window");
        if (name === "ui.pane.focus") { window.focus(viewId); return window.snapshot(); }
        if (name === "ui.pane.show") { window.show(viewId); return window.snapshot(); }
        if (name === "ui.pane.history.get") return window.paneHistory?.(viewId) ?? { back: [], forward: [] };
        // An action may not operate on a tab that is mounted but hidden. Activate explicitly.
        if (!state.groups.some(group => group.activeTabId === tab.tabId)) return unavailable(name, "The specified view is hidden; activate its tab first");
        if (name === "ui.pane.navigate") { window.history(viewId, (p as UiActionParams["ui.pane.navigate"]).step); return window.snapshot(); }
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
