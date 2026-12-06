/** UI-only contracts. Store/document logic and their schemas remain in Rust. */
import { ActionRunError, type ActionReply, type ActionSpec } from "./actions";
import type { OsOpenDialog, OsSaveDialog } from "./actions-os";
import { TAB_REF_SECTIONS, type TabRef } from "./tab-ref";
export type { OsOpenDialog, OsSaveDialog } from "./actions-os";

/** A file named by its library item: `{workspaceId, itemId, file?}` (plugins.md §2.11). */
export interface FileHandle { workspaceId: string; itemId: string; file?: string }
export interface UiView { viewId: string; kind: string; title: string; workspaceId: string | null; item?: { kind: string; id: string } }
export interface UiWindow {
  /** Electron's numeric id; distinct from the shell's private persistence id. */
  windowId: number;
  workspaceId: string;
  focused: boolean;
  groups: { groupId: string; tabIds: string[]; activeTabId: string | null; size?: number }[];
  tabs: { tabId: string; groupId: string; title: string; pinned?: boolean; groupTag?: string; views: UiView[] }[];
  /** S7: the window's tab groups, which tabs name by `groupTag`. */
  tagGroups?: { id: string; name: string; color: string; collapsed?: boolean }[];
  activeGroupId?: string;
  activeTabId: string | null;
  activeViewId: string | null;
}
export interface UiSelection { kind: string; ids: string[]; range?: { from: number; to: number; text: string } }
export interface RendererUiContext {
  focus: { viewId: string | null; role: string | null; label: string | null };
  views: { viewId: string; workspaceId: string; visible: boolean; selection: UiSelection | null; capabilities: ("selection" | "reveal")[] }[];
}
export interface UiContext { windows: UiWindow[]; renderer?: RendererUiContext }
/** What ui.tab.open opens: any shell content, a source page (read: its PDF reader), or a
 *  workspace record by id. */
export type UiTabTarget =
  | Exclude<UiShellContent, { section: "source" }>
  | { section: "source"; sourceId: string; title?: string; read?: boolean; pdf?: Record<string, unknown> }
  | { section: "record"; recordId: string };
export type UiRevealAnchor =
  | { kind: "pdf"; page: number; top?: number; annotationId?: string; text?: string }
  | { kind: "text"; text: string }
  | { kind: "heading"; anchor: string };
export interface UiActionParams {
  "ui.context": { windowId?: number };
  "ui.menubar.get": Record<string, never>;
  "ui.tab.open": { windowId: number; workspaceId?: string; target: UiTabTarget; groupId?: string; placement?: UiPlacement };
  "ui.tab.openRef": { windowId: number; ref: TabRef };
  "ui.tab.activate": { windowId: number; tabId: string };
  "ui.tab.close": { windowId: number; tabId: string };
  "ui.tab.move": { windowId: number; tabId: string; groupId: string; index?: number };
  "ui.tab.split": { windowId: number; tabId?: string; groupId?: string; direction: "left" | "right" };
  "ui.tab.reorder": { windowId: number; tabId: string; index: number };
  "ui.tab.pin": { windowId: number; tabId: string; pinned: boolean };
  "ui.tab.group": { windowId: number; tabIds: string[]; groupTag?: string | null; name?: string; color?: string };
  "ui.tabGroup.update": { windowId: number; groupTag: string; name?: string; color?: string; collapsed?: boolean };
  "ui.tabGroup.remove": { windowId: number; groupTag: string; closeTabs?: boolean };
  "ui.tab.ref": { windowId: number; tabId: string };
  "ui.tabs.saved": { windowId: number };
  "ui.tabs.restore": { windowId: number; saved: Record<string, unknown> };
  "ui.group.focus": { windowId: number; groupId: string; keyboard?: boolean };
  "ui.group.resize": { windowId: number; groupIds: string[]; sizes: number[]; done: boolean };
  "ui.group.equalize": { windowId: number };
  "ui.pane.navigate": { windowId: number; viewId: string; step: -1 | 1 };
  "ui.pane.history.get": { windowId: number; viewId: string };
  "ui.layout.get": { windowId: number };
  "ui.layout.set": { windowId: number; bar: "sidebar" | "bottomBar"; order?: string[]; hidden?: string[]; scope?: "app" | "workspace" | "followApp" };
  "ui.quickActions.list": { windowId: number };
  "ui.pin.add": { windowId: number; bar: "sidebar" | "bottomBar"; target: string };
  "ui.pin.remove": { windowId: number; bar: "sidebar" | "bottomBar"; target: string };
  "ui.pane.focus": { windowId: number; viewId: string };
  "ui.selection.set": { windowId: number; viewId: string; ids: string[] };
  "ui.reveal": { windowId: number; viewId: string; anchor: UiRevealAnchor };
  "ui.pane.setTitle": { windowId: number; viewId: string; title: string; icon?: string; key?: string };
  "ui.sidebar.setWidth": { windowId: number; width: number | null };
  "ui.inspector.setWidth": { windowId: number; width: number };
  "ui.content.setFrame": { windowId: number; x: number; y: number; width: number; height: number; strip: number; inset: number; radius: number; titleBar?: number };
  "ui.overlay.open": { windowId: number; overlayId: string };
  "ui.overlay.close": { windowId: number; overlayId: string };
  "ui.window.focus": { windowId: number; target: "shell" | "content" };
  "ui.pane.show": { windowId: number; viewId: string };
  "ui.workspace.switch": { windowId: number; workspaceId: string; newWindow?: boolean };
  "ui.capture.open": { windowId: number };
  "ui.tabSwitcher": { windowId: number; op: "open" | "pick" | "select" | "close-tab" | "cancel"; tabId?: string; index?: number };
  "ui.home.open": { windowId: number };
  "ui.record.openFile": { windowId: number; workspaceId?: string; recordId: string };
  "ui.note.takeAppends": { windowId: number; sourceId: string };
  "ui.pane.state": { windowId: number; viewId: string; dirty?: boolean; title?: string; docId?: number | null; recordId?: string | null };
  "ui.pane.saved": { windowId: number; viewId: string; recordId: string };
  "ui.search.open": { windowId: number; text?: string };
  "ui.search.preview": { windowId: number; sourceViewId: string; hit: Record<string, unknown>; results?: Record<string, unknown>[]; query?: string; beside?: boolean; source?: Record<string, unknown> | null };
  "ui.reader.focus": { windowId: number; workspaceId: string; documentHash: string; page?: number; top?: number; annotationId?: string; text?: string };
  "ui.command.run": { windowId: number; viewId: string; commandId: string };
  "ui.zotero.plugin": { windowId: number; op?: "wake" | "status" | "install" | "restart" | "open" };
  "ui.panel.tab": { windowId: number; viewId: string; tab: string };
  "ui.panel.popOut": { windowId: number; viewId: string };
  "ui.panel.close": { windowId: number; viewId: string };
  "ui.panel.resize": { windowId: number; viewId: string; ratio: number; done?: boolean };
  "ui.web.panel": { windowId: number; viewId: string; tab: string };
  "ui.web.page": { windowId: number; viewId: string; op: string; url?: string };
  "ui.web.findPdf": { windowId: number; viewId: string; op: string; url?: string; x?: number; y?: number };
  "ui.pane.split": { windowId: number; viewId: string; edge?: "left" | "right" };
  "ui.pane.close": { windowId: number; viewId: string };
  "ui.document.open": { windowId: number; workspaceId?: string; path?: string; template?: string; title?: string; recovered?: string; hostDoc?: number; format?: "pptx"; anchor?: string; text?: string; placement?: UiPlacement };
  "ui.document.choose": { windowId: number };
  "ui.document.save": { windowId: number; viewId: string; saveAs?: boolean };
  "ui.document.autosave": { windowId: number; viewId: string; force?: boolean };
  "ui.document.recovery": { windowId: number; viewId: string; action?: "discard" | "restore"; id?: string };
  "ui.document.print": { windowId: number; viewId: string; pages?: string; range?: string; layout?: "slides" | "notes" | "handouts"; perPage?: number };
  "ui.document.export": { windowId: number; viewId: string; format?: string; x?: number; y?: number };
  "ui.slideShow.start": { windowId: number; viewId: string; from?: number; rehearse?: boolean; presenter?: boolean };
  "ui.project.linkFolder": { windowId: number; workspaceId: string; projectId: string };
  "ui.workspace.addFiles": { windowId: number; workspaceId?: string; paths: string[]; folderId?: string; dir?: string; tracked?: "ask" | "copy" | "keep"; open?: boolean };
  "ui.clipboard.readFiles": { windowId: number };
  "ui.clipboard.writeFiles": { windowId: number; paths: string[] };
  "ui.file.rename": { windowId: number; workspaceId?: string; path: string; name: string };
  "ui.file.duplicate": { windowId: number; workspaceId?: string; paths: string[] };
  "ui.file.trash": { windowId: number; workspaceId?: string; paths: string[] };
  "ui.share.info": { windowId: number; viewId: string };
  "ui.share.save": { windowId: number; text: string; name?: string; extension?: string; filterName?: string };
  "ui.share.print": { windowId: number; path: string; title?: string };
  "ui.share.officeExport": { windowId: number; viewId: string; action: string; option: string; label?: string };
  "ui.window.fullScreen": { windowId: number };
  "os.dialog.open": { windowId: number } & OsOpenDialog;
  "os.dialog.save": { windowId: number } & OsSaveDialog;
  "os.file.open": { windowId: number; path?: string; file?: FileHandle };
  "os.file.reveal": { windowId: number; path?: string; file?: FileHandle };
  "os.file.openWith": { windowId: number; path?: string; file?: FileHandle; app?: string };
  "os.url.open": { windowId: number; url: string; external?: boolean; background?: boolean; link?: { workspaceId: string; recordId: string; title?: string }; placement?: UiPlacement };
  "os.share.show": { windowId: number; document?: { viewId: string; format?: string }; textFile?: { text: string; name?: string; extension?: string }; paths?: string[]; files?: FileHandle[]; urls?: string[]; texts?: string[]; x?: number; y?: number };
  "os.drag.start": { windowId: number; paths?: string[]; files?: FileHandle[] };
  "os.notification.post": { windowId: number; title: string; subtitle?: string; body?: string; silent?: boolean };
  "os.notification.withdraw": { windowId: number; id: string };
  "os.mail.compose": { windowId: number; to?: string[]; subject?: string; body?: string; attachments?: string[]; files?: FileHandle[] };
  "os.services.invoke": { windowId: number; service: string; text: string };
}
/** Where an opened view goes: beside a pane ("split") or in its place with history ("here"). Omitted: a tab in the focused group. */
export interface UiPlacement { mode: "split" | "here"; fromViewId: string }
/** Every content section the shell opens, with its explicit identity. */
export type UiShellContent =
  | { section: "sources" | "records" | "highlights" | "search" | "inbox" | "databases"; projectId?: string | null }
  | { section: "note"; noteId: string; title?: string; reveal?: string }
  | { section: "canvas"; canvasId: string; title?: string }
  | { section: "record"; record: Record<string, unknown>; projectId?: string | null; reveal?: string }
  | { section: "file"; fileId: string; title?: string }
  | { section: "terminal"; folderId: string; dir?: string; title?: string }
  | { section: "webpage"; sourceId: string; title?: string }
  | { section: "source"; sourceId: string; title?: string }
  | { section: "person" | "venue" | "topic" | "tag"; entityId: string; title?: string }
  | { section: "review"; entityId: string; title?: string; recordId?: string; stage?: string; page?: number; quote?: string; markId?: string }
  /** A plugin's contributed view (contributions/views.tsx) in a tab; `key` names what it shows (one tab per key). */
  | { section: "view"; view: string; key?: string; title?: string };
export type UiActionName = keyof UiActionParams;
export interface RendererActionRequest { requestId: string; action: string; params: Record<string, unknown> }
export interface RendererActionBridge {
  onActionRequest(callback: (request: RendererActionRequest) => void): () => void;
  actionResult(requestId: string, reply: ActionReply): void;
}

interface Schema {
  type?: "object" | "array" | "string" | "integer" | "number" | "null";
  properties?: Record<string, Schema>; required?: readonly string[]; additionalProperties?: false;
  items?: Schema; enum?: readonly unknown[]; oneOf?: Schema[]; anyOf?: Schema[];
  minimum?: number; maximum?: number; maxItems?: number; uniqueItems?: boolean;
  pattern?: string; maxLength?: number;
}
const object = (properties: Record<string, Schema>, required = Object.keys(properties)): Schema => ({ type: "object", properties, required, additionalProperties: false });
const id: Schema = { type: "string", pattern: "\\S", maxLength: 4096 };
const text: Schema = { type: "string" };
const nullableId: Schema = { anyOf: [id, { type: "null" }] };
const windowId: Schema = { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER };
const ids: Schema = { type: "array", items: id, uniqueItems: true };
const inputIds: Schema = { ...ids, maxItems: 10_000 };
const array = (items: Schema): Schema => ({ type: "array", items });
const literal = (...values: string[]): Schema => ({ type: "string", enum: values });
const placement = object({ mode: literal("split", "here"), fromViewId: id });
/** A file path or link as the system takes it: any nonblank string. */
const path: Schema = { type: "string", pattern: "\\S" };
/** A file named by its library item (plugins.md §2.11): how sandboxed plugins pass files to
 *  native services; main resolves it after the kernel's decision. */
const fileHandle = object({ workspaceId: id, itemId: id, file: id }, ["workspaceId", "itemId"]);
const bool: Schema = { enum: [true, false] };
/** Any JSON value (a main reply whose shape main's own code owns). */
const any: Schema = {};
const kind = object({ name: text, extensions: array(id) }, ["extensions"]);
const view = object({ viewId: id, kind: text, title: text, workspaceId: nullableId, item: object({ kind: id, id }) }, ["viewId", "kind", "title", "workspaceId"]);
/** S12: one bar's layout as ui.layout.get reads it. */
const barName = literal("sidebar", "bottomBar");
const barEntry: Schema = { type: "string", pattern: "^(pin:)?[A-Za-z0-9.\\-_:/]+$", maxLength: 140 };
const barLayout = object({
  order: array(barEntry), hidden: array(barEntry), pins: array(barEntry),
  entries: array(object({ id: barEntry, title: text, kind: literal("entry", "pin"), hidden: bool, available: bool })),
});
const layoutState = object({ workspaceId: nullableId, own: bool, sidebar: barLayout, bottomBar: barLayout });
const pinTarget: Schema = { type: "string", pattern: "^([a-z][a-z0-9-]*(\\.[a-z][a-z0-9-]*)+/[a-z0-9-]{1,32}|command:[A-Za-z0-9.\\-_:/]{1,96})$" };
/** One place in a pane's history (ui.pane.history.get). */
const historyPlace = object({ title: { type: "string" }, kind: { type: "string" } }, ["title", "kind"]);
/** A menu-bar entry (ui.menubar.get); a nested menu's entries (`submenu`) have the same shape. */
const menubarNode = object({
  label: { type: "string" }, id: { type: "string" }, command: { type: "string" }, role: { type: "string" }, accelerator: { type: "string" },
  enabled: bool, checked: bool, submenu: { type: "array", items: { type: "object" } },
}, ["label", "enabled"]);
/** S7: a tab group's colour (each a `--kx-tab-group-<colour>` token). */
const tagColor = literal("grey", "blue", "teal", "green", "yellow", "orange", "red", "pink", "purple");
const tagName: Schema = { type: "string", maxLength: 80 };
const tagGroup = object({ id, name: text, color: tagColor, collapsed: bool }, ["id", "name", "color"]);
const windowState = object({ windowId, workspaceId: id, focused: { enum: [true, false] }, groups: array(object({ groupId: id, tabIds: array(id), activeTabId: nullableId, size: { type: "number" } }, ["groupId", "tabIds", "activeTabId"])), tabs: array(object({ tabId: id, groupId: id, title: text, pinned: { enum: [true, false] }, groupTag: id, views: array(view) }, ["tabId", "groupId", "title", "views"])), tagGroups: array(tagGroup), activeGroupId: id, activeTabId: nullableId, activeViewId: nullableId }, ["windowId", "workspaceId", "focused", "groups", "tabs", "activeTabId", "activeViewId"]);
/** F9: a view's reopen recipe (shared/tab-ref.ts `TabRef`); main checks it with `isTabRef`. */
// A TabRef (shared/tab-ref.ts), one branch per kind; `viewState` is the reader's own.
const tabRef: Schema = { anyOf: [
  object({ type: literal("home") }),
  object({ type: literal("content"), section: literal(...TAB_REF_SECTIONS), workspaceId: id, projectId: id, noteId: id, canvasId: id, fileId: id, entityId: id, sourceId: id, recordId: id, title: text }, ["type", "section", "title"]),
  object({ type: literal("pdf"), workspaceId: id, hash: id, title: text, viewState: any }, ["type", "workspaceId", "hash", "title"]),
  object({ type: literal("office"), kind: text, path, workspaceId: id }, ["type", "kind", "path"]),
  object({ type: literal("web"), url: text, title: text, link: object({ workspaceId: id, recordId: id }) }, ["type", "url", "title"]),
  object({ type: literal("web-pdf"), url: text, hash: id, title: text }),
  object({ type: literal("view"), view: id, key: text, title: text, workspaceId: id }, ["type", "view", "title"]),
] };
/** A window's tabs as it saves them (main/window-state.ts `SavedTabs`); main reads it with `readSavedTabs`. */
const savedTabs: Schema = { type: "object", properties: { groups: array({ type: "object" }), active: { type: "integer", minimum: 0, maximum: 64 }, tagGroups: array(tagGroup) }, required: ["groups", "active"] };
const tabOpened: Schema = { ...windowState, properties: { ...windowState.properties, opened: object({ tabId: id, viewId: id }) } };
export const rendererUiContextSchema = object({
  focus: object({ viewId: nullableId, role: { anyOf: [text, { type: "null" }] }, label: { anyOf: [text, { type: "null" }] } }),
  views: array(object({ viewId: id, workspaceId: id, visible: { enum: [true, false] }, selection: { anyOf: [object({ kind: id, ids, range: object({ from: { type: "integer", minimum: 0 }, to: { type: "integer", minimum: 0 }, text }) }, ["kind", "ids"]), { type: "null" }] }, capabilities: array(literal("selection", "reveal")) })),
});
const specs: { [K in UiActionName]: { title: string; description: string; params: Schema; result: Schema; target: "main" | "renderer" } } = {
  "ui.context": { title: "Inspect UI context", description: "Lists all live workspace windows, groups, tabs and panes. With windowId, also reads that shell's real DOM focus and registered view selections. Omitting windowId never infers the focused window.", params: object({ windowId }, []), result: object({ windows: array(windowState), renderer: rendererUiContextSchema }, ["windows"]), target: "main" },
  "ui.menubar.get": { title: "Read the menu bar", description: "The app's menu bar as it is now (for the focused window and the tab in front): each menu's entries in order with their labels, command ids, shortcuts and enabled and checked states, and nested menus. Plugins' menus (Library, Source, Annotate, Cite, Tools) are present while their plugin is on and has entries; Insert, Format and Table follow the editor in front.", params: object({}), result: object({ menus: array(menubarNode) }, ["menus"]), target: "main" },
  "ui.tab.open": { title: "Open a tab", description: "Opens a target in the named window, as the shell's own links do: library sections, a note (at a passage), canvas, record (by id or as a row, at a passage), file, terminal, web page, source page (read: its PDF reader with the page as its panel), entity or review. Content already open is focused where it is; otherwise it opens as a tab in groupId, in the focused group, or beside (split) or in place of (here) placement.fromViewId. groupId and placement exclude each other; a target in a named group cannot read. workspaceId may be omitted only for sources, meaning the window's own workspace. Returns the window, and with groupId the opened tab and view.", params: object({ windowId, workspaceId: id, target: { oneOf: [
    object({ section: literal("sources", "records", "highlights", "search", "inbox", "databases"), projectId: nullableId }, ["section"]),
    object({ section: literal("note"), noteId: id, title: text, reveal: text }, ["section", "noteId"]),
    object({ section: literal("canvas"), canvasId: id, title: text }, ["section", "canvasId"]),
    object({ section: literal("record"), record: {}, projectId: nullableId, reveal: text }, ["section", "record"]),
    object({ section: literal("file"), fileId: id, title: text }, ["section", "fileId"]),
    object({ section: literal("terminal"), folderId: id, dir: text, title: text }, ["section", "folderId"]),
    object({ section: literal("webpage"), sourceId: id, title: text }, ["section", "sourceId"]),
    object({ section: literal("source"), sourceId: id, title: text, read: bool, pdf: {} }, ["section", "sourceId"]),
    object({ section: literal("person", "venue", "topic", "tag"), entityId: id, title: text }, ["section", "entityId"]),
    object({ section: literal("review"), entityId: id, title: text, recordId: id, stage: text, page: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER }, quote: text, markId: id }, ["section", "entityId"]),
    object({ section: literal("record"), recordId: id }),
    object({ section: literal("view"), view: id, key: id, title: text }, ["section", "view"]),
  ] }, groupId: id, placement }, ["windowId", "target"]), result: tabOpened, target: "main" },
  "ui.tab.openRef": { title: "Open a tab recipe in its workspace", description: "Opens a TabRef (a tab's reopen recipe: a note, source, PDF, page, canvas, entity or plugin view) in the window that shows its workspace, bringing that window forward, or in a new window for the workspace when none shows it. A recipe of the named window's own workspace, or of none, opens in the named window. Content already open is focused where it is. Returns the named window.", params: object({ windowId, ref: tabRef }), result: windowState, target: "main" },
  "ui.tab.activate": { title: "Activate a tab", description: "Activates a tab belonging to the named window. Never falls back to the focused tab.", params: object({ windowId, tabId: id }), result: windowState, target: "main" },
  "ui.tab.close": { title: "Close a tab", description: "Closes the named window's tab through its existing save/unsaved-change checks. Returns whether the user allowed it to close.", params: object({ windowId, tabId: id }), result: object({ closed: { enum: [true, false] } }), target: "main" },
  "ui.tab.move": { title: "Move a tab", description: "Moves the named tab to an explicit group in the same window, activating it there. An optional index reorders it among pinned or unpinned peers through the existing tab model.", params: object({ windowId, tabId: id, groupId: id, index: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER } }, ["windowId", "tabId", "groupId"]), result: windowState, target: "main" },
  "ui.tab.split": { title: "Split a tab", description: "With groupId: the drag split, moving tabId to a new group on the direction side of that group (a lone tab cannot split its own group). Without groupId: the Split Right control (direction right) for tabId, or the focused tab, or with no tab at all a Home launcher to the right; a group's only tab stays and a Home launcher opens beside it. The six-group limit is retained.", params: object({ windowId, tabId: id, groupId: id, direction: literal("left", "right") }, ["windowId", "direction"]), result: windowState, target: "main" },
  "ui.tab.reorder": { title: "Reorder a tab", description: "Reorders the named tab within its own group, retaining pinned boundaries and the existing active tab. Signed indices are clamped by the existing tab model.", params: object({ windowId, tabId: id, index: { type: "integer", minimum: Number.MIN_SAFE_INTEGER, maximum: Number.MAX_SAFE_INTEGER } }), result: windowState, target: "main" },
  "ui.tab.pin": { title: "Set tab pin", description: "Pins or unpins the named tab through the existing shell persistence path. Pin state is explicit; no toggle or focus fallback.", params: object({ windowId, tabId: id, pinned: { enum: [true, false] } }), result: windowState, target: "main" },
  "ui.group.focus": { title: "Focus an editor group", description: "Focuses an explicitly named group through the existing shell layout. keyboard true also transfers native content focus; false or omitted retains the mouse path.", params: object({ windowId, groupId: id, keyboard: { enum: [true, false] } }, ["windowId", "groupId"]), result: windowState, target: "main" },
  "ui.group.resize": { title: "Resize editor groups", description: "Sets shares for the complete, ordered groupIds of the named window. Stale order is refused. Existing normalization retains nonpositive shares; done false places views without final persistence, done true also publishes and saves tabs.", params: object({ windowId, groupIds: { ...ids, maxItems: 6 }, sizes: { type: "array", items: { type: "number" }, maxItems: 6 }, done: { enum: [true, false] } }), result: windowState, target: "main" },
  "ui.group.equalize": { title: "Equalize editor groups", description: "Gives every group of the named window an equal share through the existing shell layout and persistence path.", params: object({ windowId }), result: windowState, target: "main" },
  "ui.tab.group": { title: "Group tabs", description: "S7: puts tabs of the named window in a tab group, a named, coloured set in the strip. With groupTag, into that group; with groupTag null, out of their group; without it, into a new group (name and color optional: the first unused colour). Pinned tabs stay out of tab groups. A group's tabs sit together in their editor group.", params: object({ windowId, tabIds: { ...ids, maxItems: 200 }, groupTag: nullableId, name: tagName, color: tagColor }, ["windowId", "tabIds"]), result: { ...windowState, properties: { ...windowState.properties, groupTag: nullableId } }, target: "main" },
  "ui.tabGroup.update": { title: "Change a tab group", description: "S7: renames, recolours, folds (collapsed: only its name shows, and the active tab) or unfolds a tab group of the named window.", params: object({ windowId, groupTag: id, name: tagName, color: tagColor, collapsed: bool }, ["windowId", "groupTag"]), result: windowState, target: "main" },
  "ui.tabGroup.remove": { title: "Ungroup or close a tab group", description: "S7: the tab group goes. Its tabs stay out of any group, or with closeTabs they close through their save and unsaved-change checks (stopping at the first the person keeps).", params: object({ windowId, groupTag: id, closeTabs: bool }, ["windowId", "groupTag"]), result: windowState, target: "main" },
  "ui.tab.ref": { title: "Read a tab's recipe", description: "S7: the named tab's reopen recipe (TabRef: enough to open its view again, never its live content or drafts) and title, for bookmarks. Null when the tab cannot be reopened (Home).", params: object({ windowId, tabId: id }), result: object({ ref: { anyOf: [tabRef, { type: "null" }] }, title: text }, ["ref", "title"]), target: "main" },
  "ui.tabs.saved": { title: "Read a window's tabs", description: "S7: the named window's tabs as it saves them (editor groups of TabRefs, pins, tab groups), for tab sets.", params: object({ windowId }), result: object({ saved: savedTabs }), target: "main" },
  "ui.tabs.restore": { title: "Open a set of tabs", description: "S7: opens saved tabs (a tab set) in the named window after its own, skipping what can no longer be opened; tab groups come back under new ids.", params: object({ windowId, saved: savedTabs }), result: windowState, target: "main" },
  "ui.pane.history.get": { title: "Read pane history", description: "What Back and Forward would show in the named pane, nearest first: each place's title and kind (a library section, note, record, source, PDF, document, web page or plugin view). A browser tab lists its own pages first. Hidden panes may be read.", params: object({ windowId, viewId: id }), result: object({ back: array(historyPlace), forward: array(historyPlace) }, ["back", "forward"]), target: "main" },
  "ui.layout.get": { title: "Read the bars' layout", description: "What the named window's sidebar and bottom bar show, in order: each section or item (`<pluginId>/<id>`) and each pin (`pin:<target>`), with its title, whether it is hidden, and whether it is available now (a plugin turned off keeps its place). `own` says whether the window's workspace has its own layout rather than the one for all workspaces.", params: object({ windowId }), result: layoutState, target: "renderer" },
  "ui.layout.set": { title: "Arrange a bar", description: "Sets the order and hidden entries of the sidebar or the bottom bar, as Customise Sidebar… and Customise Bottom Bar… do. scope app (the default while the workspace has no layout of its own) changes it for all workspaces; workspace gives the window's workspace its own; followApp drops the workspace's own so it follows all workspaces again. Entries left out of order keep their places after the listed ones.", params: object({ windowId, bar: barName, order: { ...array(barEntry), maxItems: 128 }, hidden: { ...array(barEntry), maxItems: 128 }, scope: literal("app", "workspace", "followApp") }, ["windowId", "bar"]), result: layoutState, target: "renderer" },
  "ui.quickActions.list": { title: "List what can be pinned", description: "Every quick action a running plugin offers (target `<pluginId>/<id>`) and every command in the palette (target `command:<id>`), with its title and icon: what ui.pin.add pins to the sidebar or the bottom bar.", params: object({ windowId }), result: object({ actions: array(object({ target: pinTarget, title: text, icon: text, command: text, plugin: nullableId, kind: literal("quickAction", "command") })) }), target: "renderer" },
  "ui.pin.add": { title: "Pin to a bar", description: "Pins a quick action or a palette command (a target from ui.quickActions.list) to the end of the sidebar or the bottom bar, where the window's workspace keeps its layout. A pin runs through the command registry, so the command's conditions and its plugin's permissions apply. At most 32 pins per bar.", params: object({ windowId, bar: barName, target: pinTarget }), result: layoutState, target: "renderer" },
  "ui.pin.remove": { title: "Unpin from a bar", description: "Removes a pin from the sidebar or the bottom bar, with its place and hidden mark.", params: object({ windowId, bar: barName, target: pinTarget }), result: layoutState, target: "renderer" },
  "ui.pane.navigate": { title: "Navigate pane history", description: "Steps back (-1) or forward (1) in a named visible pane. Retains the shell's dirty/no-entry guards and native web history. An entry already open elsewhere is focused there, as in the existing Back/Forward controls. Web navigation is requested, not awaited.", params: object({ windowId, viewId: id, step: { type: "integer", enum: [-1, 1] } }), result: windowState, target: "main" },
  "ui.pane.focus": { title: "Focus a pane", description: "Activates and focuses the named tab view or docked panel within the named window.", params: object({ windowId, viewId: id }), result: windowState, target: "main" },
  "ui.selection.set": { title: "Select rows", description: "Replaces the named view's row selection with explicit ids (empty clears it). Unloaded/filtered ids and hidden views are refused. Initially supported by library source lists; ui.context reports each mounted adapter.", params: object({ windowId, viewId: id, ids: inputIds }), result: object({ kind: id, ids }), target: "renderer" },
  "ui.reveal": { title: "Reveal an anchor", description: "Reveals an explicit anchor in the named pane: PDF pages are zero-based and queue through the existing reader-focus path; note text or heading anchors return whether they were found. Does not open a different pane.", params: object({ windowId, viewId: id, anchor: { oneOf: [
    object({ kind: literal("pdf"), page: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER }, top: { type: "number", minimum: 0, maximum: 1 }, annotationId: id, text: { ...id, maxLength: 4000 } }, ["kind", "page"]),
    object({ kind: literal("text"), text: { ...id, maxLength: 4000 } }),
    object({ kind: literal("heading"), anchor: { ...id, pattern: "^heading:.+" } }),
  ] } }), result: { oneOf: [object({ queued: { enum: [true] } }), object({ found: { enum: [true, false] } })] }, target: "renderer" },
  "ui.pane.setTitle": { title: "Set a pane title", description: "Sets the tab title the named note, source, web page, canvas, entity or review pane shows (its content's own name), cut to 200 characters; blank uses Untitled note, Untitled canvas or Untitled. An optional icon is a site icon from the shared icon store (key-media://icons/<sha256>[-64].png, with an optional #dark or #light); omitting it clears the icon. Hidden and docked panes may be titled. A plugin view's tab (section view) may also name what it now shows (key: an agent thread's id), so the tab reopens on it.", params: object({ windowId, viewId: id, title: text, icon: { type: "string", pattern: "^key-media://icons/[0-9a-f]{64}(-64)?\\.png(#(dark|light))?$" }, key: id }, ["windowId", "viewId", "title"]), result: windowState, target: "main" },
  "ui.sidebar.setWidth": { title: "Set the sidebar width", description: "Lays the named window's native views out beside a sidebar of this width, clamped to 0–360; null uses the default 240.", params: object({ windowId, width: { anyOf: [{ type: "number" }, { type: "null" }] } }), result: windowState, target: "main" },
  "ui.inspector.setWidth": { title: "Set the inspector width", description: "Lays the named window's native views out beside an inspector of this width, clamped to 0–480 (0: closed).", params: object({ windowId, width: { type: "number" } }), result: windowState, target: "main" },
  "ui.content.setFrame": { title: "Set the content frame", description: "Lays the named window's native views out in this rectangle (window points: the editor groups with their strips), each group's content below a strip of `strip` points, inset by `inset` and rounded by `radius`, as the window's layout (Settings › Appearance › Layout) places it; `titleBar` (the title band's height) centres the window's traffic lights in it. Replaces the sidebar and inspector widths while set.", params: object({ windowId, x: { type: "number", minimum: 0, maximum: 100000 }, y: { type: "number", minimum: 0, maximum: 100000 }, width: { type: "number", minimum: 0, maximum: 100000 }, height: { type: "number", minimum: 0, maximum: 100000 }, strip: { type: "number", minimum: 0, maximum: 80 }, inset: { type: "number", minimum: 0, maximum: 32 }, radius: { type: "number", minimum: 0, maximum: 32 }, titleBar: { type: "number", minimum: 24, maximum: 64 } }, ["windowId", "x", "y", "width", "height", "strip", "inset", "radius"]), result: windowState, target: "main" },
  "ui.overlay.open": { title: "Show an overlay", description: "Marks a shell overlay (a sheet or drawer, by its own id) as covering the named window's native views and returns still frames of those views for the overlay to draw behind it.", params: object({ windowId, overlayId: id }), result: object({ frames: { type: "array", items: {} } }), target: "main" },
  "ui.overlay.close": { title: "Hide an overlay", description: "Ends the named overlay in the named window, showing its native views again. Closing an overlay that is no longer the current one changes nothing.", params: object({ windowId, overlayId: id }), result: windowState, target: "main" },
  "ui.window.focus": { title: "Focus window chrome or content", description: "Gives keyboard focus to the named window's shell chrome (sidebar, tab strip) or back to its shown content.", params: object({ windowId, target: literal("shell", "content") }), result: windowState, target: "main" },
  "ui.pane.show": { title: "Show a pane", description: "Shows the named view (activating its tab or panel) through the shell's own focus path. Unlike ui.pane.focus, keyboard focus stays where it is.", params: object({ windowId, viewId: id }), result: windowState, target: "main" },
  "ui.workspace.switch": { title: "Switch workspace", description: "Shows another workspace in the named window, or (newWindow) opens it in a new window beside it, as the workspace switcher does.", params: object({ windowId, workspaceId: id, newWindow: { enum: [true, false] } }, ["windowId", "workspaceId"]), result: windowState, target: "main" },
  "ui.capture.open": { title: "Quick capture", description: "Opens the quick capture panel (one per app, beside the named window's screen).", params: object({ windowId }), result: windowState, target: "main" },
  "ui.tabSwitcher": { title: "Drive the tab switcher", description: "The named window's tab switcher overlay: open it, pick or select (by index) a row, close a row's tab, or cancel.", params: object({ windowId, op: literal("open", "pick", "select", "close-tab", "cancel"), tabId: id, index: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER } }, ["windowId", "op"]), result: windowState, target: "main" },
  "ui.home.open": { title: "Open Home", description: "Shows the open Home view (focusing it where it is) or opens Home as a tab of the named window.", params: object({ windowId }), result: windowState, target: "main" },
  "ui.record.openFile": { title: "Open a record's file", description: "Opens the file a workspace record stands for: a document in its editor tab, any other file in its default app. Without workspaceId the record is looked up as the library-wide host call does.", params: object({ windowId, workspaceId: id, recordId: id }, ["windowId", "recordId"]), result: windowState, target: "main" },
  "ui.note.takeAppends": { title: "Take queued note appends", description: "Returns (as appends) and clears the passages queued for a source's note (Take note while its page was closed).", params: object({ windowId, sourceId: id }), result: object({ appends: array(object({ text, page: { type: "number" }, color: text }, ["text", "page"])) }), target: "main" },
  "ui.pane.state": { title: "Report a pane's edit state", description: "A record or document pane reports whether it has unsaved changes and its working title (and a document its editor id, a record its saved id), so its tab shows them.", params: object({ windowId, viewId: id, dirty: { enum: [true, false] }, title: text, docId: { anyOf: [{ type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER }, { type: "null" }] }, recordId: { anyOf: [text, { type: "null" }] } }, ["windowId", "viewId"]), result: windowState, target: "main" },
  "ui.pane.saved": { title: "Report a saved record", description: "A record pane reports that its record was saved: its tab reads the saved record and becomes clean.", params: object({ windowId, viewId: id, recordId: id }), result: windowState, target: "main" },
  "ui.search.open": { title: "Search everything", description: "Opens the named window's search (Search Everything…), with `text` already typed in it when given: a selection looked up.", params: object({ windowId, text: { type: "string", maxLength: 2000 } }), result: windowState, target: "main" },
  "ui.search.preview": { title: "Preview a search result", description: "Opens a search hit (and its neighbours from results, for stepping) in the preview beside the named search view.", params: object({ windowId, sourceViewId: id, hit: {}, results: array({}), query: text, beside: { enum: [true, false] }, source: {} }, ["windowId", "sourceViewId", "hit"]), result: windowState, target: "main" },
  "ui.reader.focus": { title: "Focus a place in an open PDF", description: "Queues a page, position, highlight or passage in the workspace's open reader of the document (Show in PDF). The reader must already be open.", params: object({ windowId, workspaceId: id, documentHash: id, page: { type: "number" }, top: { type: "number" }, annotationId: text, text }, ["windowId", "workspaceId", "documentHash"]), result: windowState, target: "main" },
  "ui.command.run": { title: "Run a view's command", description: "Runs a command a pane registered (its palette entries) in that pane, when the pane belongs to the named window.", params: object({ windowId, viewId: id, commandId: id }), result: windowState, target: "main" },
  "ui.zotero.plugin": { title: "Key Sync in Zotero", description: "The Key Sync plugin for Zotero: wake (sync now; plugin is null), status, install, restart or open Zotero; without op, only the plugin file. Returns the plugin file, its install state and any error.", params: object({ windowId, op: literal("wake", "status", "install", "restart", "open") }, ["windowId"]), result: object({ plugin: { anyOf: [object({ file: { anyOf: [text, { type: "null" }] }, install: {}, error: text }, ["file"]), { type: "null" }] } }), target: "main" },
  "ui.panel.tab": { title: "Switch a reader panel's tab", description: "Shows a tab (details, notes, highlights, …) in the panel docked beside the named reader.", params: object({ windowId, viewId: id, tab: id }), result: windowState, target: "main" },
  "ui.panel.popOut": { title: "Pop out a reader panel", description: "Moves the panel docked beside the named reader into a tab of its own.", params: object({ windowId, viewId: id }), result: windowState, target: "main" },
  "ui.panel.close": { title: "Close a reader panel", description: "Closes the panel docked beside the named reader.", params: object({ windowId, viewId: id }), result: windowState, target: "main" },
  "ui.panel.resize": { title: "Resize a reader panel", description: "Sets the share (clamped to 0.2–0.8) of the panel docked beside the named reader. done false places the views while dragging; done true also saves the tabs.", params: object({ windowId, viewId: id, ratio: { type: "number" }, done: bool }, ["windowId", "viewId", "ratio"]), result: windowState, target: "main" },
  "ui.web.panel": { title: "Toggle a reader's panel", description: "Shows the named tab (details, references, highlights, agent) of a saved web page's or a library PDF's panel (its source page), switches to it, or closes the panel when that tab already shows. Returns the tab shown, or false when closed.", params: object({ windowId, viewId: id, tab: id }), result: object({ panel: { anyOf: [text, { enum: [false] }] } }), target: "main" },
  "ui.web.page": { title: "Act on a browser tab's page", description: "A browser tab's bar: reload, add-article, open-article, overleaf-cite (an Overleaf project: Key's citation finder, then a \\cite command at the cursor and the works in the project's .bib), or a proxy-/signin- operation (url for sign-in).", params: object({ windowId, viewId: id, op: id, url: text }, ["windowId", "viewId", "op"]), result: windowState, target: "main" },
  "ui.web.findPdf": { title: "Act on the Find PDF banner", description: "An operation of the Find PDF banner over a browser tab (a publisher's page), at a point in the page when given.", params: object({ windowId, viewId: id, op: id, url: text, x: { type: "number" }, y: { type: "number" } }, ["windowId", "viewId", "op"]), result: windowState, target: "main" },
  "ui.pane.split": { title: "Split a pane beside", description: "Moves the tab showing the named view into a group of its own on the edge (default right) of the focused group.", params: object({ windowId, viewId: id, edge: literal("left", "right") }, ["windowId", "viewId"]), result: windowState, target: "main" },
  "ui.pane.close": { title: "Close a pane", description: "Closes the tab showing the named view, or the panel when it is one, through the tab's save checks.", params: object({ windowId, viewId: id }), result: windowState, target: "main" },
  "ui.document.open": { title: "Open a document", description: "Opens a Word or PowerPoint document in a tab: a file (path, at an anchor or passage), a new one (template, format pptx), a recovered copy, or one the engine already has (hostDoc). Placement applies.", params: object({ windowId, workspaceId: text, path: id, template: id, title: text, recovered: id, hostDoc: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER }, format: literal("pptx"), anchor: text, text, placement }, ["windowId"]), result: windowState, target: "main" },
  "ui.document.choose": { title: "Choose a document to open", description: "Asks in a dialog over the named window for documents and opens them in tabs.", params: object({ windowId }), result: windowState, target: "main" },
  "ui.document.save": { title: "Save a document", description: "Saves the named document tab (saveAs: under a name chosen in a dialog). Returns whether it saved and its path.", params: object({ windowId, viewId: id, saveAs: bool }, ["windowId", "viewId"]), result: object({ saved: bool, path: any }, ["saved"]), target: "main" },
  "ui.document.autosave": { title: "Autosave a document", description: "A document tab's own save after a pause (force: over another app's changes). Returns whether it saved, why not, and any conflict.", params: object({ windowId, viewId: id, force: bool }, ["windowId", "viewId"]), result: object({ saved: bool, reason: any, conflict: any, error: any, path: any }, ["saved"]), target: "main" },
  "ui.document.recovery": { title: "Recover a document's changes", description: "Lists the unsaved copies the engine kept for the named document tab, or restores (into the file) or discards one by id.", params: object({ windowId, viewId: id, action: literal("discard", "restore"), id }, ["windowId", "viewId"]), result: object({ copies: array(any), restored: bool }, ["copies"]), target: "main" },
  "ui.document.print": { title: "Print a document", description: "Prints the named document tab through the system's print panel: pages, the current page or selection (range), and a deck's layout.", params: object({ windowId, viewId: id, pages: text, range: text, layout: literal("slides", "notes", "handouts"), perPage: { type: "integer", minimum: 1, maximum: 9 } }, ["windowId", "viewId"]), result: object({ printed: bool }), target: "main" },
  "ui.document.export": { title: "Export a document", description: "Exports the named document tab in a format (asking where to save), or without one shows the menu of formats at a point.", params: object({ windowId, viewId: id, format: id, x: { type: "number" }, y: { type: "number" } }, ["windowId", "viewId"]), result: windowState, target: "main" },
  "ui.slideShow.start": { title: "Start a slide show", description: "Starts the named deck tab's slide show from a slide (0-based), rehearsing timings or with the presenter view when asked.", params: object({ windowId, viewId: id, from: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER }, rehearse: bool, presenter: bool }, ["windowId", "viewId"]), result: windowState, target: "main" },
  "ui.project.linkFolder": { title: "Link a folder to a project", description: "Asks for a folder in a dialog over the named window, links it to the workspace project and scans it.", params: object({ windowId, workspaceId: id, projectId: id }), result: windowState, target: "main" },
  "ui.workspace.addFiles": { title: "Add documents to the workspace", description: "Copies documents (dropped or pasted) into a linked folder of the workspace, or keeps tracked ones where they are (tracked ask returns the question). One document opens unless open is false.", params: object({ windowId, workspaceId: text, paths: array(path), folderId: id, dir: text, tracked: literal("ask", "copy", "keep"), open: bool }, ["windowId", "paths"]), result: object({ ask: array(any), added: array(any), unsupported: array(text), failed: array(any), folder: any }, []), target: "main" },
  "ui.clipboard.readFiles": { title: "Read files on the clipboard", description: "Returns the file paths (a Copy in Finder) and the text on the clipboard.", params: object({ windowId }), result: object({ files: array(text), text }), target: "main" },
  "ui.clipboard.writeFiles": { title: "Copy files to the clipboard", description: "Puts files on the clipboard as Finder does, for pasting elsewhere.", params: object({ windowId, paths: array(path), files: array(fileHandle) }, ["windowId"]), result: windowState, target: "main" },
  "ui.file.rename": { title: "Rename a file", description: "Renames a file of a linked folder (refused while it is open in a tab). Returns its new path.", params: object({ windowId, workspaceId: text, path, name: text }, ["windowId", "path", "name"]), result: object({ path: text }), target: "main" },
  "ui.file.duplicate": { title: "Duplicate files", description: "Copies files of a linked folder beside themselves. Returns the copies' paths.", params: object({ windowId, workspaceId: text, paths: array(path) }, ["windowId", "paths"]), result: object({ paths: array(text) }), target: "main" },
  "ui.file.trash": { title: "Move files to the Trash", description: "Moves files of a linked folder to the system Trash. Returns the paths trashed.", params: object({ windowId, workspaceId: text, paths: array(path) }, ["windowId", "paths"]), result: object({ paths: array(text) }), target: "main" },
  "ui.share.info": { title: "Read a pane's share details", description: "What Share needs of the named view: its kind, title, file, link, export formats and prints. null when the view is gone.", params: object({ windowId, viewId: id }), result: object({ info: any }), target: "main" },
  "ui.share.save": { title: "Save text as a file", description: "Asks where to save (a save dialog over the named window) and writes the text there, as a file named name.extension. Returns its path, none when cancelled.", params: object({ windowId, text, name: text, extension: text, filterName: text }, ["windowId", "text"]), result: object({ path: any }), target: "main" },
  "ui.share.print": { title: "Print a PDF", description: "Prints a PDF file on this Mac through the system's print panel.", params: object({ windowId, path, title: text }, ["windowId", "path"]), result: object({ printed: bool }), target: "main" },
  "ui.share.officeExport": { title: "Export a document for another app", description: "Runs an office export action (document.exportFor) with an option into a Word copy saved where chosen. Returns its path, none when cancelled.", params: object({ windowId, viewId: id, action: id, option: id, label: text }, ["windowId", "viewId", "action", "option"]), result: object({ path: any }), target: "main" },
  "ui.window.fullScreen": { title: "Is the window full screen", description: "Whether the named window is full screen.", params: object({ windowId }), result: object({ fullScreen: bool }), target: "main" },
  "os.dialog.open": { title: "Choose files or folders", description: "The system's open panel as a sheet over the named window: files (kinds filter them, with All files after), files and folders (folders true) or folders only (folders \"only\", which may create one); several when multiple. Returns the chosen paths, none when cancelled.", params: object({ windowId, title: text, defaultPath: text, buttonLabel: text, kinds: array(kind), multiple: bool, folders: { enum: [true, false, "only"] } }, ["windowId"]), result: object({ paths: array(text) }), target: "main" },
  "os.dialog.save": { title: "Choose where to save", description: "The system's save panel as a sheet over the named window (kinds filter the name, with All files after; overwriting asks). Returns the path, or null when cancelled.", params: object({ windowId, title: text, defaultPath: text, kinds: array(kind) }, ["windowId"]), result: object({ path: { anyOf: [text, { type: "null" }] } }), target: "main" },
  "os.file.open": { title: "Open a file in its default app", description: "Opens an explicit file or folder path in the system's default application for it.", params: object({ windowId, path, file: fileHandle }, ["windowId"]), result: windowState, target: "main" },
  "os.file.reveal": { title: "Show a file in Finder", description: "Shows an explicit file or folder path selected in a Finder window.", params: object({ windowId, path, file: fileHandle }, ["windowId"]), result: windowState, target: "main" },
  "os.file.openWith": { title: "Open a file with an application", description: "Without app, lists the applications that can open the file and the one last chosen for its type (menu). With an app id from that list, opens the file in it (finder reveals it) and remembers the choice; menu is then null.", params: object({ windowId, path, file: fileHandle, app: id }, ["windowId"]), result: object({ menu: { anyOf: [object({ apps: array(object({ id, title: text })), preferred: text }), { type: "null" }] } }), target: "main" },
  "os.url.open": { title: "Open a link", description: "Opens a web link in a browser tab of the named window (in the background, or beside or in place of placement.fromViewId), or in the system browser (external). link opens a workspace item that is a web project (a linked Overleaf project) in a tab of its own, or brings its open tab forward. Zotero item links select the item in Zotero; mail and other system links open in their app.", params: object({ windowId, url: path, external: bool, background: bool, link: object({ workspaceId: id, recordId: id, title: text }, ["workspaceId", "recordId"]), placement }, ["windowId", "url"]), result: windowState, target: "main" },
  "os.share.show": { title: "Show the share sheet", description: "The system's share sheet over the named window (at a point) with a document's file or a copy in a format, a text file made for it, files, links or text. Returns whether it showed and the files shared.", params: object({ windowId, document: object({ viewId: id, format: id }, ["viewId"]), textFile: object({ text, name: text, extension: text }, ["text"]), paths: array(path), files: array(fileHandle), urls: array(text), texts: array(text), x: { type: "number" }, y: { type: "number" } }, ["windowId"]), result: object({ shared: bool, filePaths: array(text) }), target: "main" },
  "os.drag.start": { title: "Drag files out", description: "Starts a drag of files out of the named window, as Finder drags them (the kernel keeps only files that exist; sealed: external callers are asked first).", params: object({ windowId, paths: array(path) }), result: windowState, target: "main" },
  "os.notification.post": { title: "Post a notification", description: "A system notification under Key's name (Notification Center). Clicking it brings the named window forward. Returns its id.", params: object({ windowId, title: id, subtitle: text, body: text, silent: bool }, ["windowId", "title"]), result: object({ id }), target: "main" },
  "os.notification.withdraw": { title: "Withdraw a notification", description: "Removes a notification posted with os.notification.post.", params: object({ windowId, id }), result: windowState, target: "main" },
  "os.mail.compose": { title: "Compose an email", description: "Opens a new message in the person's mail app with recipients, subject, body and files attached; the person sends it.", params: object({ windowId, to: array(text), subject: text, body: text, attachments: array(path), files: array(fileHandle) }, ["windowId"]), result: object({ composed: bool }), target: "main" },
  "os.services.invoke": { title: "Run a Services menu service", description: "Runs a macOS service (the Services menu) on text, by its menu title. Returns the text it gave back, or null.", params: object({ windowId, service: id, text }), result: object({ text: { anyOf: [text, { type: "null" }] } }), target: "main" },
};

/** The small schema vocabulary above is validated from the published schema itself. */
function check(schema: Schema, value: unknown, path: string): void {
  const bad = (message: string): never => { throw Error(`${path} ${message}`); };
  for (const union of [schema.oneOf, schema.anyOf]) if (union) {
    const matches = union.filter(branch => { try { check(branch, value, path); return true; } catch { return false; } }).length;
    if (matches < 1 || (union === schema.oneOf && matches !== 1)) bad("does not match its schema");
  }
  if (schema.enum && !schema.enum.includes(value)) bad("has an unsupported value");
  if (schema.type === "null" && value !== null) bad("must be null");
  if (schema.type === "string") {
    if (typeof value !== "string") bad("must be a string");
    const string = value as string;
    if (schema.pattern && !new RegExp(schema.pattern).test(string)) bad("must name a nonempty value in the required format");
    if (schema.maxLength !== undefined && [...string].length > schema.maxLength) bad("is too long");
  }
  if (schema.type === "integer" || schema.type === "number") {
    if (typeof value !== "number" || !Number.isFinite(value) || (schema.type === "integer" && !Number.isSafeInteger(value))) bad(`must be a finite ${schema.type}`);
    if (schema.minimum !== undefined && (value as number) < schema.minimum) bad(`must be at least ${schema.minimum}`);
    if (schema.maximum !== undefined && (value as number) > schema.maximum) bad(`must be at most ${schema.maximum}`);
  }
  if (schema.type === "object") {
    if (!value || typeof value !== "object" || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) bad("must be a JSON object");
    const record = value as Record<string, unknown>;
    for (const key of schema.required ?? []) if (!Object.hasOwn(record, key)) bad(`requires ${key}`);
    for (const [key, child] of Object.entries(record)) {
      // An optional field left undefined is absent in JSON (a TabRef built in main has some).
      if (child === undefined && !schema.required?.includes(key)) continue;
      if (!Object.hasOwn(schema.properties ?? {}, key)) bad(`does not accept ${key}`);
      check(schema.properties![key], child, `${path}.${key}`);
    }
  }
  if (schema.type === "array") {
    if (!Array.isArray(value)) bad("must be an array");
    const values = value as unknown[];
    if (schema.maxItems !== undefined && values.length > schema.maxItems) bad("has too many items");
    if (schema.uniqueItems && new Set(values).size !== values.length) bad("must have unique items");
    for (let index = 0; index < values.length; index++) check(schema.items!, values[index], `${path}[${index}]`);
  }
}
/** Actions that only read. */
const READS = new Set(["ui.context", "ui.menubar.get", "ui.pane.history.get", "ui.layout.get", "ui.quickActions.list", "ui.tab.ref", "ui.tabs.saved", "ui.share.info", "ui.clipboard.readFiles", "ui.window.fullScreen"]);
export function uiActionSpecs(): ActionSpec[] {
  return Object.entries(specs).map(([name, spec]) => structuredClone({ ...spec, params: spec.params as Record<string, unknown>, result: spec.result as Record<string, unknown>, name, kinds: [], contexts: ["workspace"], mutates: !READS.has(name) }));
}
export function validateUiAction<K extends UiActionName>(name: K, params: unknown): UiActionParams[K] {
  const spec = Object.hasOwn(specs, name) ? specs[name] : undefined;
  if (!spec) throw new ActionRunError({ action: name, code: "unknown_action", message: "No such UI action" });
  try { check(spec.params, params, "params"); }
  catch (error) { throw new ActionRunError({ action: name, code: "invalid_params", message: (error as Error).message }); }
  return structuredClone(params) as UiActionParams[K];
}
export function validateUiResult(name: UiActionName, result: unknown): unknown {
  try { check(specs[name].result, result, "result"); }
  catch (error) { throw new ActionRunError({ action: name, code: "execution_failed", message: (error as Error).message }); }
  return structuredClone(result);
}
