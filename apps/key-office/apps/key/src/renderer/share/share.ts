// Opening Share from anywhere: a tab's Share button, ⌥⌘S and File › Share…, a tab's menu, an
// item's context menu, the office ribbon's File › Export. The window's ShareHost
// (SharePopover.tsx) shows it. A view's target is worked out from what the tab shows
// (`targetForView`), then completed with what only main or the library knows (`resolveTarget`):
// a PDF's file and source, a document's export formats, a source's file.
import { shellUi } from "../actions-shell";
import type { ItemLink } from "../note-editor";
import { bridge, type Invoke } from "../library-api";
import { libraryAction } from "../actions-library";
import { seam } from "../contributions/seams";
import type { FilesItems } from "../../../../../../../plugins/org.key.files/ui/api";
import type { ShareKind, ShareTarget } from "./registry";

export interface ShareRequest {
  target: ShareTarget;
  /** Where it opens: under an element (a button), or at a point (a menu, the pointer). */
  anchor?: HTMLElement | null;
  at?: { x: number; y: number };
}
export const OPEN_SHARE = "key:open-share";
/** The pointer's last press (a context menu's place), for Share opened from a menu. */
let pointer: { x: number; y: number } | undefined;
if (typeof window !== "undefined") window.addEventListener("pointerdown", (e) => (pointer = { x: e.clientX, y: e.clientY }), true);
export const lastPointer = () => pointer;
export const openShare = (request: ShareRequest) => window.dispatchEvent(new CustomEvent<ShareRequest>(OPEN_SHARE, { detail: request }));
/** Share for items picked anywhere (an item's context menu): at the menu's place. */
export const shareItems = (items: { item: ItemLink; title: string }[], workspaceId?: string) =>
  items.length && openShare({ target: selectionTarget(items.map(({ item, title }) => ({ ...item, title })), workspaceId), at: lastPointer() });

/** What a tab's view says about itself (App's ViewState, as main's snapshot sends it). */
export interface ShareableView {
  id: string;
  title: string;
  kind: string;
  workspaceId?: string;
  web?: { url?: string };
  content?: { section: string; workspaceId?: string; noteId?: string; sourceId?: string; canvasId?: string; fileId?: string; entityId?: string; path?: string; format?: string };
}

const ENTITY_SECTIONS = ["person", "venue", "topic", "tag"];
/** Sections whose rows are selectable items: Share shares the selection there. */
const LIST_SECTIONS = ["sources", "search", "inbox", "highlights"];

const one = (item: ItemLink, title: string) => [{ item, title }];
const clean = (title: string) => title.replace(/ •$/, "") || "Untitled";

/** A view's share target from what the tab shows (no calls: the button's state comes from it). */
export function targetForView(view: ShareableView | undefined, selection: { kind: ItemLink["kind"]; id: string; anchor?: string; title?: string }[] = []): ShareTarget | undefined {
  if (!view) return undefined;
  const title = clean(view.title);
  const workspaceId = view.content?.workspaceId ?? view.workspaceId;
  const base = { title, workspaceId, viewId: view.id };
  const content = view.content;
  if (!content) {
    if (view.kind === "pdf") return { ...base, kind: "pdf", unresolved: true };
    if (view.kind === "web" && view.web?.url) return { ...base, kind: "web", url: view.web.url };
    return undefined;
  }
  const kind = (k: ShareKind, extra: Partial<ShareTarget> = {}): ShareTarget => ({ ...base, kind: k, ...extra });
  switch (content.section) {
    case "note":
      return content.noteId ? kind("note", { items: one({ kind: "note", id: content.noteId }, title) }) : undefined;
    case "source":
      return content.sourceId ? kind("source", { items: one({ kind: "source", id: content.sourceId }, title) }) : undefined;
    case "canvas":
      return content.canvasId ? kind("canvas", { items: one({ kind: "canvas", id: content.canvasId }, title) }) : undefined;
    case "file":
      return content.fileId ? kind("file", { items: one({ kind: "file", id: content.fileId }, title) }) : undefined;
    case "document":
      return kind(content.format === "pptx" || /\.(pptx|potx|ppsx|ppt)$/i.test(content.path ?? "") ? "presentation" : "document", {
        unresolved: true,
        path: content.path,
        items: content.sourceId ? one({ kind: "source", id: content.sourceId }, title) : content.fileId ? one({ kind: "file", id: content.fileId }, title) : undefined,
      });
    case "webpage":
      return content.sourceId ? kind("source", { items: one({ kind: "source", id: content.sourceId }, title) }) : undefined;
    case "review":
      return undefined;
  }
  if (ENTITY_SECTIONS.includes(content.section) && content.entityId) return kind("entity", { items: one({ kind: content.section as ItemLink["kind"], id: content.entityId }, title) });
  if (LIST_SECTIONS.includes(content.section)) {
    if (selection.length) return selectionTarget(selection, workspaceId, view.id);
    if (content.section === "sources") return kind("library", { title: "Library" });
  }
  return undefined;
}

/** A selection of items (library rows, search hits): one item is that item's own target. */
export function selectionTarget(selection: { kind: ItemLink["kind"]; id: string; anchor?: string; title?: string }[], workspaceId?: string, viewId?: string): ShareTarget {
  const items = selection.map(({ kind, id, anchor, title }) => ({ item: { kind, id, ...(anchor ? { anchor } : {}) }, title: title || "Untitled" }));
  if (items.length === 1 && !items[0].item.anchor) {
    const [{ item, title }] = items;
    const kind: ShareKind = item.kind === "source" ? "source" : item.kind === "note" ? "note" : item.kind === "canvas" ? "canvas" : item.kind === "file" ? "file" : ENTITY_SECTIONS.includes(item.kind) ? "entity" : "items";
    return { kind, title, workspaceId, viewId, items };
  }
  const sources = items.filter(({ item }) => item.kind === "source").length;
  return { kind: "items", title: items.length === sources ? `${items.length} sources` : `${items.length} items`, workspaceId, viewId, items };
}

/** Whether a view's rows are selectable items (its selection is what it shares). */
export const isListView = (view: ShareableView | undefined) => !!view?.content && LIST_SECTIONS.includes(view.content.section);

/** Main's half of a tab's share info (the `share-info` tab action). */
interface ViewInfo {
  path?: string;
  sourceId?: string;
  fileId?: string;
  documentHash?: string;
  url?: string;
  temp?: boolean;
  title?: string;
  exports?: { id: string; label: string }[];
  prints?: { id: string; label: string }[];
  exportActions?: ShareTarget["exportActions"];
}

/** Completes a target with its file, source and formats (main and the library know them). */
export async function resolveTarget(target: ShareTarget, invoke?: Invoke): Promise<ShareTarget> {
  const workspaceId = target.workspaceId;
  if ((target.kind === "pdf" || target.kind === "document" || target.kind === "presentation") && target.viewId) {
    const info = ((await shellUi.shareInfo<ViewInfo>(target.viewId).catch(() => null)) ?? {}) as ViewInfo;
    const items = target.items ?? (info.sourceId ? one({ kind: "source", id: info.sourceId }, target.title) : info.fileId ? one({ kind: "file", id: info.fileId }, target.title) : undefined);
    return { ...target, unresolved: false, title: info.title || target.title || "Untitled", path: info.path ?? target.path, url: info.url, temp: info.temp, items, exports: info.exports, prints: info.prints, exportActions: info.exportActions };
  }
  const first = target.items?.length === 1 ? target.items[0].item : undefined;
  if (invoke && workspaceId && first && !first.anchor) {
    if (first.kind === "source") {
      const source = await invoke<{ filePath?: string | null; url?: string | null } | null>("store_source", { id: first.id }, workspaceId).catch(() => null);
      return { ...target, path: source?.filePath ?? undefined, url: source?.url ?? undefined };
    }
    if (first.kind === "file") {
      // A linked file (org.key.files, through its seam), or a filed document while it is off.
      const files = seam<FilesItems>("org.key.files.items");
      const file = await (files ? files.file(workspaceId, first.id) : libraryAction("library.document.get", { workspaceId, id: first.id })).catch(() => null);
      return { ...target, path: file?.absPath ?? target.path };
    }
  }
  return target;
}
