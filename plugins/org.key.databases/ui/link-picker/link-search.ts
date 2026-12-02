// What a link picker offers: Key's one search (key-store find.rs through `store_find`, the
// search the search window and the citation finder use) narrowed to the kinds a column
// links to, titles only; or, for a relation limited to a database, that database's rows
// (`database.suggestions`). The newest query wins.
import { useEffect, useRef, useState } from "react";
import { databaseCommands, type DatabaseRef } from "../../../../apps/key-office/apps/key/src/renderer/database-client";
import { libraryAction } from "../../../../apps/key-office/apps/key/src/renderer/actions-library";
import type { Found } from "../../../../apps/key-office/apps/key/src/renderer/unified-search";
import type { Invoke } from "../../../../apps/key-office/apps/key/src/renderer/library-api";

/** Everything a database cell can link to. */
export const LINK_KINDS = ["source", "note", "record", "canvas", "file", "person", "venue", "topic", "tag", "collection"] as const;
export type LinkKind = (typeof LINK_KINDS)[number];
export const LINK_KIND_LABEL: Record<string, string> = {
  source: "Sources", note: "Notes", record: "Pages and rows", canvas: "Canvases", file: "Files", person: "People",
  venue: "Journals", topic: "Topics", tag: "Tags", collection: "Collections", highlight: "Highlights",
};
export const LINK_KIND_ONE: Record<string, string> = {
  source: "Source", note: "Note", record: "Page", canvas: "Canvas", file: "File", person: "Person",
  venue: "Journal", topic: "Topic", tag: "Tag", collection: "Collection", highlight: "Highlight",
};

export interface LinkResult {
  ref: DatabaseRef;
  title: string;
  /** Authors and year, a database's name, a file's folder, a tag's count … */
  detail?: string;
  /** A source's or file's own kind, for its icon. */
  sourceKind?: string;
  /** Which group it is listed under. */
  kind: string;
}

export const refKey = (ref: DatabaseRef) => `${ref.kind}:${ref.id}:${ref.anchor ?? ""}`;
/** Refs are the same item whether an absent anchor is missing, undefined or null. */
export const sameRef = (a: DatabaseRef, b: DatabaseRef) => refKey(a) === refKey(b);

function fromFound(found: Found): LinkResult {
  const ref: DatabaseRef = { kind: found.kind, id: found.id, ...(found.anchor ? { anchor: found.anchor } : {}) };
  const row = found.kind === "record" && found.anchor?.startsWith("row:");
  return {
    ref,
    title: found.title || "Untitled",
    detail: found.byline || (row ? found.detail ?? undefined : undefined) || found.where || (found.kind !== "source" && found.kind !== "file" ? found.detail ?? undefined : undefined),
    sourceKind: found.sourceKind ?? undefined,
    kind: found.anchor?.startsWith("highlight:") ? "highlight" : found.kind,
  };
}

export interface LinkSearchOptions {
  kinds?: readonly string[];
  targetDatabase?: string;
  allowAnchors?: boolean;
  limit?: number;
}

/** One search: the explicit kinds through `store_find`, or a target database's rows. */
export async function searchLinks(invoke: Invoke, workspaceId: string, query: string, options: LinkSearchOptions = {}): Promise<LinkResult[]> {
  const text = query.trim();
  const limit = options.limit ?? 24;
  if (options.targetDatabase) {
    if (options.kinds && !options.kinds.includes("record")) return [];
    const { titleColumn, window: page } = await databaseCommands(workspaceId).suggestions(options.targetDatabase, text);
    return page.rows.map(row => {
      const subject = row.subject && page.resolvedRefs.find(ref => ref.kind === row.subject!.kind && ref.id === row.subject!.id && (ref.anchor ?? null) === (row.subject!.anchor ?? null));
      return {
        ref: { kind: "record", id: options.targetDatabase!, anchor: `row:${row.id}` },
        title: subject?.exists ? subject.title : String(row.cells[titleColumn] ?? "") || "Untitled",
        kind: "record",
      };
    });
  }
  const kinds = options.kinds?.length ? [...options.kinds] : [...LINK_KINDS];
  // Search everywhere through its typed action (key-store find.rs), the seam between plugins.
  const found = await libraryAction("library.find", { workspaceId, text, kinds, titlesOnly: true, limit, phase: "titles", filters: [] });
  const seen = new Set<string>();
  return found.titles
    .map(fromFound)
    .filter(result => (options.allowAnchors ?? true) || !result.ref.anchor)
    .filter(result => kinds.includes(result.kind) || (result.kind === "highlight" && kinds.includes("source") && (options.allowAnchors ?? true)))
    .filter(result => !seen.has(refKey(result.ref)) && !!seen.add(refKey(result.ref)));
}

/** Searches as the query changes (titles are quick: a short debounce while typing). */
export function useLinkSearch(invoke: Invoke, workspaceId: string, query: string, options: LinkSearchOptions, enabled = true) {
  const [state, setState] = useState<{ results: LinkResult[]; loading: boolean; failed: boolean }>({ results: [], loading: true, failed: false });
  const request = useRef(0);
  const key = JSON.stringify([query.trim(), options.kinds, options.targetDatabase, options.allowAnchors, options.limit]);
  useEffect(() => {
    if (!enabled) return;
    const id = ++request.current;
    setState(current => ({ ...current, loading: true }));
    const timer = setTimeout(() => {
      searchLinks(invoke, workspaceId, query, options)
        .then(results => { if (id === request.current) setState({ results, loading: false, failed: false }); })
        .catch(() => { if (id === request.current) setState({ results: [], loading: false, failed: true }); });
    }, query.trim() ? 60 : 0);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [invoke, workspaceId, key, enabled]);
  return state;
}

/** The kind as one word, telling rows and databases from pages. */
export function kindLabel(ref: { kind: string; anchor?: string | null }, detail?: string | null) {
  if (ref.kind === "record" && ref.anchor?.startsWith("row:")) return "Row";
  if (ref.kind === "record" && detail === "database") return "Database";
  return LINK_KIND_ONE[ref.kind] ?? ref.kind;
}
