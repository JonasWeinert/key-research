// The source move: the one way a work Key already holds a description of (a document's
// citation, a web or database result, a cited work in a reader, a Quick Look item, a captured
// link) goes to the library or the Inbox. The host (`source_ingest`, key-store ingest.rs) finds
// the library source it is (identifier, link, or the same title, year and first author), fills
// that source's empty fields from what is sent, keeps the fuller of two values (an abstract, a
// full date, a page range), joins identifiers, tags and collections, records each field's origin
// and keeps disagreements for the source's review instead of writing over them; a new work
// becomes a source with everything that was sent. So send everything the caller shows: the
// abstract, link, PDF address, identifiers, container, date, pages, language, keywords, ORCIDs.
import type { Invoke, Source } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { libraryChanged } from "../../../apps/key-office/apps/key/src/renderer/library-nav";
import "./actions-files";
import { libraryAction } from "../../../apps/key-office/apps/key/src/renderer/actions-library";

import { seam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import type { InboxSignals } from "./inbox-events";

type Name = { family?: string | null; given?: string | null; literal?: string | null; role?: string; orcid?: string | null };

/** A work to move: Key's fields (camelCase), and/or the record as another format has it. */
export interface SourceCandidate {
  kind?: "reference" | "web" | string;
  itemType?: string | null;
  title?: string | null;
  creators?: Name[] | null;
  /** Display names, when there are no `creators`. */
  authors?: string[] | null;
  year?: number | string | null;
  date?: string | null;
  containerTitle?: string | null;
  volume?: string | null;
  issue?: string | null;
  pages?: string | null;
  publisher?: string | null;
  abstract?: string | null;
  doi?: string | null;
  isbn?: string | null;
  issn?: string | null;
  pmid?: string | null;
  pmcid?: string | null;
  arxivId?: string | null;
  openalexId?: string | null;
  url?: string | null;
  oaUrl?: string | null;
  language?: string | null;
  keywords?: string[] | null;
  tags?: string[] | null;
  attachments?: { kind: "pdf" | "link" | "file"; url?: string | null; path?: string | null }[];
  /** A CSL-JSON item (a document's citation, Zotero, Mendeley, EndNote): read by the host. */
  csl?: Record<string, unknown> | null;
  /** A web or database search result (`WebResult`): read by the host. */
  work?: Record<string, unknown> | null;
  [field: string]: unknown;
}

/** Where it was found: kept with every field it gave. */
export interface SourceOrigin {
  /** citation-panel | web-search | database | reader | cite-finder | quicklook | capture | link | inbox … */
  kind: string;
  label?: string | null;
  query?: string | null;
  url?: string | null;
  sourceId?: string | null;
  [key: string]: unknown;
}

export interface MoveConflict {
  field: string;
  label: string;
  existing: unknown;
  incoming: unknown;
  edited: boolean;
}

export interface MoveResult {
  state: "library" | "inbox";
  source: Source | null;
  sourceId: string | null;
  /** The Inbox item, when it went to the Inbox. */
  itemId?: string | null;
  created: boolean;
  /** The library (or the Inbox) had the work already. */
  existed: boolean;
  matched: { id: string; by: string; certain: boolean } | null;
  /** Fields filled in on a source the library had. */
  changed: string[];
  /** Values that disagree with the library's, kept for the source's review. */
  conflicts: MoveConflict[];
  possible?: { id: string; title: string; reason: string } | null;
}

export interface MoveOptions {
  to?: "library" | "inbox";
  collectionId?: string | null;
  collections?: string[];
  /** "auto" (default), "new", or a source id to reconcile into. */
  match?: string;
}

const blank = (v: unknown) => v === undefined || v === null || (typeof v === "string" && !v.trim()) || (Array.isArray(v) && !v.length);

/** The candidate without empty values (smaller to send, and nothing blank is kept). */
export function cleanCandidate(candidate: SourceCandidate): SourceCandidate {
  return Object.fromEntries(Object.entries(candidate).filter(([, v]) => !blank(v))) as SourceCandidate;
}

/** Moves a work to the library or the Inbox; see the top of this file. */
/** `org.key.library.sourceMove`: the source move, for other plugins (a database search's records). */
export interface SourceMover {
  moveSource: typeof moveSource;
  /** A work found online (a web result) into the library, as the source move. */
  addWorkToLibrary: typeof addWorkToLibrary;
  /** How a web result looks as a source (its link, the look entry for previews). */
  webLookEntry: typeof import("./source-move-look").webLookEntry;
  /** A CSL-JSON item as a source the move takes (a document's cited works). */
  candidateFromCsl: typeof candidateFromCsl;
}

export async function moveSource(workspaceId: string, candidate: SourceCandidate, origin: SourceOrigin, options: MoveOptions = {}): Promise<MoveResult> {
  const to = options.to ?? "library";
  const out: MoveResult = await libraryAction("library.source.ingest", {
    workspaceId,
    candidate: cleanCandidate(candidate) as Record<string, unknown>,
    origin: origin as unknown as Record<string, unknown>,
    target: { to, collectionId: options.collectionId ?? null, collections: options.collections ?? [] },
    match: options.match ?? "auto",
  });
  if (out.state === "library" && (out.created || out.changed.length)) libraryChanged();
  if (out.state === "inbox" || to === "inbox") seam<InboxSignals>("org.key.library.inbox")?.changed();
  return out;
}

/** A web or database search hit as a candidate (the host reads its fields). */
export function candidateFromWork(hit: Record<string, unknown>, more: SourceCandidate = {}): SourceCandidate {
  const { key: _key, foundBy: _foundBy, inLibrary: _inLibrary, ...work } = hit;
  return { ...more, work };
}

/** A CSL-JSON item as a candidate; `more` wins over the item (a looked-up abstract, say). */
export function candidateFromCsl(item: Record<string, unknown>, more: SourceCandidate = {}): SourceCandidate {
  return { ...more, csl: item };
}

/** "Add to library" / "Add to Inbox" for a web search hit (the picker, web results, the
 *  citation finder): one call; `lookup` asks OpenAlex for the DOI's record after the add. */
export async function addWorkToLibrary(
  invoke: Invoke,
  workspaceId: string,
  hit: Record<string, unknown>,
  options: { collectionId?: string | null; inbox?: boolean; origin?: SourceOrigin; lookup?: boolean; more?: SourceCandidate } = {},
): Promise<MoveResult> {
  const origin = options.origin ?? { kind: "web-search" };
  if (options.inbox) return moveSource(workspaceId, candidateFromWork(hit, options.more), origin, { to: "inbox" });
  const out = await invoke<MoveResult & { work?: unknown }>(
    "web_add_to_library",
    { work: hit, collectionId: options.collectionId ?? null, lookup: !!options.lookup, origin, candidate: options.more ? cleanCandidate(options.more) : null },
    workspaceId,
  );
  if (out.created || out.changed?.length) libraryChanged();
  return { ...out, changed: out.changed ?? [], conflicts: out.conflicts ?? [], sourceId: out.sourceId ?? out.source?.id ?? null, state: "library" };
}

/** A source's open conflicts, as the metadata update sheet shows a proposal. */
export interface ConflictProposal {
  id: string;
  title: string;
  via: string | null;
  changes: { field: string; label: string; old: unknown; new: unknown; edited: boolean; selected: boolean }[];
}

export const sourceConflicts = (workspaceId: string, id: string) => libraryAction("library.source.conflicts", { workspaceId, id });

/** Takes the chosen values (as the user's own) and sets the other conflicts aside. */
export async function resolveConflicts(workspaceId: string, id: string, apply: Record<string, unknown>, dismiss: string[]) {
  const op = await libraryAction("library.source.resolveConflicts", { workspaceId, id, apply, dismiss });
  libraryChanged();
  return op;
}
