// F9: a view's reopen recipe. One serialisable `TabRef` per view kind says enough to open the
// view again (never its live content or drafts): windows save their tabs as TabRefs
// (main/window-state.ts), and closed tabs, bookmarks and sets keep them too. Each kind also says
// how a reopen learns whether its item is still there (`tabRefItem`): the item's typed read, or
// why it needs none.

/** The library and workspace sections a content tab can show. */
export const TAB_REF_SECTIONS = ["sources", "records", "record", "note", "source", "webpage", "canvas", "search", "inbox", "databases", "file", "person", "venue", "topic", "tag", "review"] as const;
export type TabRefSection = (typeof TAB_REF_SECTIONS)[number];

/** Enough to open a view again. */
export type TabRef =
  | { type: "home" }
  | {
      type: "content";
      section: TabRefSection;
      workspaceId?: string;
      projectId?: string;
      noteId?: string;
      canvasId?: string;
      fileId?: string;
      entityId?: string;
      sourceId?: string;
      recordId?: string;
      title: string;
    }
  /** `viewState`: where the reader was (page, zoom, layout), so the tab reopens there. */
  | { type: "pdf"; workspaceId: string; hash: string; title: string; viewState?: unknown }
  | { type: "office"; kind: string; path: string; workspaceId?: string }
  /** A browser tab, and a PDF opened from the browser (kept for a while, not in a library). */
  | { type: "web"; url: string; title: string; link?: { workspaceId: string; recordId: string } }
  | { type: "web-pdf"; url: string; hash: string; title: string }
  /** A plugin's contributed view in a tab (section "view"), with what it showed (an agent thread). */
  | { type: "view"; view: string; key?: string; title: string; workspaceId?: string };

export type TabRefKind = Exclude<TabRef["type"], "content"> | TabRefSection;

/** A content tab's field naming its item. */
export type TabRefItemField = "noteId" | "canvasId" | "sourceId" | "fileId" | "recordId" | "entityId";

/** How a reopen checks a kind's item: its typed read (`param` names the read's id parameter), or
 *  none, because the view shows a list ("collection"), a file Key checks on disk ("file"), or what
 *  only its own view resolves (a reader's PDF by hash, a web page, a plugin's view: "own"). */
export type TabRefItem = { read: string; field: TabRefItemField; param?: "id" | "reviewId" } | { none: "collection" | "file" | "own" };

export const TAB_REF_ITEMS: Readonly<Record<TabRefKind, TabRefItem>> = {
  home: { none: "collection" },
  sources: { none: "collection" },
  records: { none: "collection" },
  search: { none: "collection" },
  inbox: { none: "collection" },
  databases: { none: "collection" },
  record: { read: "library.record.get", field: "recordId" },
  note: { read: "note.get", field: "noteId" },
  canvas: { read: "library.canvas.get", field: "canvasId" },
  source: { read: "library.source.get", field: "sourceId" },
  webpage: { read: "library.source.get", field: "sourceId" },
  // A linked folder's file (org.key.files).
  file: { read: "library.file.get", field: "fileId" },
  person: { read: "library.person.get", field: "entityId" },
  venue: { read: "library.venue.get", field: "entityId" },
  topic: { read: "library.topic.get", field: "entityId" },
  tag: { read: "library.tag.get", field: "entityId" },
  review: { read: "review.get", field: "entityId", param: "reviewId" },
  pdf: { none: "own" },
  office: { none: "file" },
  web: { none: "own" },
  "web-pdf": { none: "own" },
  view: { none: "own" },
};

/** A TabRef's kind: a content tab's section, else its type. */
export const tabRefKind = (ref: TabRef): TabRefKind => (ref.type === "content" ? ref.section : ref.type);

const text = (v: unknown): v is string => typeof v === "string" && v.length > 0;
const optional = (v: unknown) => v === undefined || typeof v === "string";

/** Whether `value` is a TabRef Key can reopen (for recipes that come from outside a window's own
 *  save: plugin records, bookmarks, the API). */
export function isTabRef(value: unknown): value is TabRef {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  switch (v.type) {
    case "home":
      return true;
    case "content":
      return (
        (TAB_REF_SECTIONS as readonly unknown[]).includes(v.section) &&
        typeof v.title === "string" &&
        ["workspaceId", "projectId", "noteId", "canvasId", "fileId", "entityId", "sourceId", "recordId"].every((k) => optional(v[k]))
      );
    case "pdf":
      return text(v.workspaceId) && text(v.hash) && typeof v.title === "string";
    case "office":
      return typeof v.kind === "string" && text(v.path) && optional(v.workspaceId);
    case "web": {
      const link = v.link as Record<string, unknown> | undefined;
      return text(v.url) && typeof v.title === "string" && (link === undefined || (!!link && text(link.workspaceId) && text(link.recordId)));
    }
    case "web-pdf":
      return text(v.url) && text(v.hash) && typeof v.title === "string";
    case "view":
      return text(v.view) && optional(v.key) && typeof v.title === "string" && optional(v.workspaceId);
    default:
      return false;
  }
}

/** One string per thing a TabRef opens (its title, reader place and link aside), so two recipes
 *  for the same item compare equal. */
export function tabRefKey(ref: TabRef): string {
  switch (ref.type) {
    case "home":
      return "home";
    case "pdf":
      return JSON.stringify(["pdf", ref.workspaceId, ref.hash]);
    case "office":
      return JSON.stringify(["office", ref.path]);
    case "web":
      return JSON.stringify(["web", ref.url]);
    case "web-pdf":
      return JSON.stringify(["web-pdf", ref.hash]);
    case "view":
      return JSON.stringify(["view", ref.workspaceId ?? null, ref.view, ref.key ?? null]);
    case "content": {
      const item = TAB_REF_ITEMS[ref.section];
      return JSON.stringify([ref.section, ref.workspaceId ?? null, ref.projectId ?? null, "field" in item ? (ref[item.field] ?? null) : null]);
    }
  }
}

/** One place in a tab's back or forward list, as a window saves it (S2). */
export interface TabHistoryEntry { title: string; ref: TabRef }
/** How many places back and forward a saved tab keeps. */
export const SAVED_HISTORY = 20;

/** A saved back or forward list read back: the valid entries, the nearest `SAVED_HISTORY` kept
 *  (lists run oldest first, so the nearest are last). */
export function tabHistory(value: unknown): TabHistoryEntry[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((e): e is TabHistoryEntry => !!e && typeof e === "object" && typeof (e as TabHistoryEntry).title === "string" && isTabRef((e as TabHistoryEntry).ref))
    .map((e) => ({ title: e.title.slice(0, 200), ref: e.ref }))
    .slice(-SAVED_HISTORY);
}
