// The shell's item links: how anything in Key is addressed (`key://<kind>/<id>#<anchor>`, and the
// public citation addresses citations carry) and dragged between views. Every area links and
// drags items this way (the library, notes, canvases, databases, files, the inspector), so it is
// the shell's, not one plugin's (it was the note editor's `types.ts`).
import { publicCitationSource } from "@key/office-kit/citations/model";
import { ITEM_KINDS } from "./item-kinds";
export { ITEM_KINDS };

/** What a link can point at. Highlights and pages are a source with an anchor; `file` is a
 * file in a linked folder. */
export type ItemKind = "source" | "note" | "canvas" | "record" | "file" | "person" | "venue" | "topic" | "tag";

export interface ItemLink {
  kind: ItemKind;
  id: string;
  /** A place inside the item: `page:3`, `highlight:<id>`, `heading:<slug>`, `node:<id>`. */
  anchor?: string;
}

export const SOURCE_HREF_PREFIX = "key://source/";

export function sourceIdFromHref(href: string | null | undefined): string | null {
  if (!href || !href.startsWith(SOURCE_HREF_PREFIX)) return null;
  const id = decodeURIComponent(href.slice(SOURCE_HREF_PREFIX.length).replace(/[?#].*$/, ""));
  return id || null;
}

export function sourceHref(id: string): string {
  return SOURCE_HREF_PREFIX + encodeURIComponent(id);
}

export const ITEM_HREF_PREFIX = "key://";

/** `key://note/<id>`, `key://source/<id>#page:3`. */
export function itemHref(item: ItemLink): string {
  return `${ITEM_HREF_PREFIX}${item.kind}/${encodeURIComponent(item.id)}${item.anchor ? `#${encodeURIComponent(item.anchor)}` : ""}`;
}

/** A citation's page ("p. 3", "3–5") as the anchor it opens at: its first work's locator. */
function citedPageAnchor(href: string): string | undefined {
  const raw = href.split("#")[0].split("?")[1]?.split("&").find((p) => p.startsWith("cite="))?.slice(5);
  if (!raw) return undefined;
  try {
    const first = (JSON.parse(decodeURIComponent(raw)) as { locator?: unknown; label?: unknown }[])?.[0];
    if (!first || (first.label && first.label !== "page")) return undefined;
    const page = /^\s*(\d+)/.exec(String(first.locator ?? ""))?.[1];
    return page && Number(page) > 0 ? `page:${Number(page) - 1}` : undefined;
  } catch {
    return undefined;
  }
}

export function itemFromHref(href: string | null | undefined): ItemLink | null {
  const publicId = publicCitationSource(href);
  if (publicId) {
    try {
      const fragment = new URL(href!).hash.slice(1);
      const anchor = fragment ? decodeURIComponent(fragment) : citedPageAnchor(href!);
      return { kind: "source", id: publicId, ...(anchor ? { anchor } : {}) };
    } catch { return null; }
  }
  if (!href || !href.startsWith(ITEM_HREF_PREFIX)) return null;
  // `?page=3` from older notes; `?cite=…` on citations (see the note editor's citations.ts).
  const match = /^([a-z]+)\/([^?#]+)(?:\?(?:page=(\d+)|[^#]*))?(?:#(.+))?$/.exec(href.slice(ITEM_HREF_PREFIX.length));
  if (!match || !(ITEM_KINDS as readonly string[]).includes(match[1])) return null;
  const anchor = match[4] ? decodeURIComponent(match[4]) : match[3] ? `page:${match[3]}` : match[1] === "source" ? citedPageAnchor(href) : undefined;
  return { kind: match[1] as ItemKind, id: decodeURIComponent(match[2]), ...(anchor ? { anchor } : {}) };
}

// Items dragged anywhere in the app (library rows, the sidebar, canvas cards) carry this
// type; a canvas places them as cards and a note links them where they land.
export const ITEM_DRAG_TYPE = "application/x-key-items";
/** Marks an item drag whose sources should land as citations (the library panel's rows). */
export const CITE_DRAG_TYPE = "application/x-key-cite";
/** A passage dragged out of the library panel, as JSON `QuoteInsert`. */
export const QUOTE_DRAG_TYPE = "application/x-key-quote";

export interface DraggedItem extends ItemLink {
  title: string;
  /** A source's kind, or a highlight's text. */
  detail?: string;
  color?: string;
}

/** "3 sources", "a note and 2 highlights", for the badge a drag of several items shows. */
function countLabel(items: DraggedItem[]) {
  const counts = new Map<string, number>();
  for (const item of items) {
    const kind = item.anchor?.startsWith("highlight:") ? "highlight" : item.kind === "record" ? "page" : item.kind;
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  const parts = [...counts].map(([kind, n]) => `${n} ${kind}${n === 1 ? "" : "s"}`);
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0];
}

export function setItemDrag(data: DataTransfer, items: DraggedItem[]) {
  if (!items.length) return;
  if (items.length > 1 && typeof document !== "undefined") {
    const badge = document.createElement("div");
    badge.className = "kx-drag-badge";
    badge.textContent = countLabel(items);
    document.body.append(badge);
    data.setDragImage(badge, -10, -10);
    setTimeout(() => badge.remove());
  }
  data.setData(ITEM_DRAG_TYPE, JSON.stringify(items));
  data.setData("text/uri-list", items.map(itemHref).join("\r\n"));
  data.setData("text/plain", items.map((item) => item.title || "Untitled").join("\n"));
}

export const hasItemDrag = (data: DataTransfer | null | undefined) => !!data?.types.includes(ITEM_DRAG_TYPE);

export function readItemDrag(data: DataTransfer | null | undefined): DraggedItem[] {
  try {
    const items = JSON.parse(data?.getData(ITEM_DRAG_TYPE) || "[]") as DraggedItem[];
    return Array.isArray(items) ? items.filter((i) => i && (ITEM_KINDS as readonly string[]).includes(i.kind) && typeof i.id === "string") : [];
  } catch {
    return [];
  }
}

/** Where a citation's style or language changed (Settings › Citations, Workspace Settings):
 *  writing surfaces render their citations again. */
export const CITATION_STYLE_EVENT = "key:citation-style-changed";
