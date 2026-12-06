// The citations of any writing surface (a DOCX document, a PPTX deck, a note…) as a host reads
// and drives them: a typed, read-only snapshot (every citation in order, every work once with its
// library status) and the verbs a Citations pane, a citation card and a status item use. The
// office editors build it from their citation controller (api.ts); Key's notes from their TipTap
// editor (renderer/note-editor/citations-api.ts). Nothing here depends on an editor: it is the
// seam the shared key-text-model will implement too.
import type { CiteItemRef, RoundTripInfo } from "@key/office-kit/engine/protocol";
import type { CiteStatus, LibStatus } from "@key/office-kit/citations/library";
import type { Origin } from "./model";
import type { StyleInfo } from "@key/office-kit/citations/session";

/** A citation in the document, Key's or another manager's. */
export interface CitationInfo {
  id: string;
  /** Another manager's citation (Zotero, EndNote…), kept as it is until converted. */
  foreign: boolean;
  origin: Origin;
  /** "Key", "Zotero", "RefWorks"… */
  originName: string;
  /** The formatted in-text form ("(Doe 2020)", "[5]"). */
  text: string;
  /** Words around it, for a snippet. */
  before?: string;
  after?: string;
  /** Page it is on (0-based), if laid out. */
  page?: number;
  /** Decks: the slide it is on (0-based), and whether it is in that slide's notes. */
  slide?: number;
  inNotes?: boolean;
  /** Footnote number (note styles), 0 in the text. */
  noteIndex: number;
  /** The works it cites, in order: their `WorkInfo.key` (null: a work without details). */
  works: (string | null)[];
  /** The works as cited (locator, prefix…). */
  items: CiteItemRef[];
  status: CiteStatus;
  reason: string;
  /** The reference checker's findings for its works, one per line. */
  flag?: string;
  /** Some of its works are kept only in this document. */
  docOnly: boolean;
}

/** A work the document cites, once across citations and managers. */
export interface WorkInfo {
  /** Stable while the document is open. */
  key: string;
  /** 1-based, in order of first citation. */
  number: number;
  title: string;
  /** "Doe & Lee", "Doe et al." */
  authors: string;
  /** Full names, when the document carries them ("Jane Doe"). */
  authorList: string[];
  year?: string;
  container?: string;
  /** CSL type ("article-journal", "book"…). */
  type?: string;
  doi?: string;
  url?: string;
  /** The abstract the document carries for it, if any. */
  abstract?: string;
  /** CSL-JSON the document carries for it. */
  csl?: unknown;
  /** Its library work (cited from the library, matched for sure, confirmed or just added). */
  libraryId?: string;
  /** The document-only id Key citations cite it by. */
  docId?: string;
  /** The id Key citations cite it by (library or document-only), if any. */
  citeId?: string;
  status: LibStatus;
  reason: string;
  /** A likely match's library work, for the user to confirm or reject. */
  candidate?: { id: string; label: string };
  /** The user answered whether the likely match is the same work. */
  decided: boolean;
  origins: Origin[];
  originNames: string[];
  /** Citations that cite it. */
  count: number;
  /** Those citations' ids, in document order. */
  citations: string[];
  /** The in-text forms it is cited in ("(Doe 2020)", "(Doe 2020, p. 4)"), in order, once each. */
  inText: string[];
  /** Cited by at least one Key citation (it can be replaced or removed there). */
  keyCited: boolean;
  /** Other managers' citations of it (to convert). */
  foreignCitations: string[];
  /** The reference checker's finding (retracted, missing details…). */
  flag?: string;
}

export interface CitationsSnapshot {
  /** The document's citation data was read. */
  ready: boolean;
  citations: CitationInfo[];
  works: WorkInfo[];
  /** Where the document's citations come from, with counts. */
  origins: { origin: Origin; label: string; count: number }[];
  /** Document-only works that are in the library now (their citations can cite the library work). */
  linkable: { citations: number; works: number };
  /** "" is the style chosen in the host's settings. */
  style: string;
  styles: StyleInfo[];
  styleClass: "in-text" | "note";
  rendering: boolean;
  checking: boolean;
  /** Formatting failed (the host's citation engine is unavailable). */
  failed?: string;
  /** Warnings and errors the reference checker found. */
  problems: number;
  /** The host can add works to the library or Inbox / check references. */
  canAdd: boolean;
  canCheck: boolean;
  /** The citation selected in the document (clicked, jumped to, or its bubble open). */
  selected: string | null;
  /** The work whose citations are highlighted, and which of them is current. */
  focus: { work: string; index: number; total: number } | null;
  /** The document came with another manager's citations: they are Key's while it is open and
   *  are saved back in that manager's format (`useKeyFormat` stops that). */
  roundTrip?: RoundTripInfo;
}

export type ConvertMode = "keep" | "library" | "inbox";

export interface CitationsApi {
  subscribe(listener: () => void): () => void;
  /** The same object until something changed. */
  snapshot(): CitationsSnapshot;
  work(key: string): WorkInfo | undefined;
  citation(id: string): CitationInfo | undefined;
  /** Screen rect of a citation (null when its page isn't laid out). */
  rectOf(citationId: string): DOMRect | null;

  /** Jumps to a citation and selects it (as one unit; with the host's card the bubble opens only
   *  to edit); `edit` opens the bubble with its editor focused. `focus: false` leaves the
   *  keyboard where it is (a pane's keyboard navigation). */
  showCitation(id: string, options?: { edit?: boolean; focus?: boolean }): Promise<void>;
  /** Highlights every citation of a work and scrolls to one; again (step ±1): the next. */
  focusWork(key: string, step?: number): void;
  clearFocus(): void;
  /** Opens a library work in the host (a document-only work isn't there: the host is told);
   *  from a citation, at the place it cites (V8: its page, chapter, figure …). `placement`:
   *  a tab, or beside the pane it is opened from; without it ⌥ decides (S10). */
  openWork(key: string, from?: { citationId?: string; placement?: "tab" | "split" }): void;
  /** Adds works to the library or the Inbox (citations stay); resolves with their library ids by
   *  index (null: not added, or kept in the Inbox until accepted). */
  addWorks(keys: string[], to: "library" | "inbox"): Promise<(string | null)[]>;
  /** Makes other managers' citations Key citations. */
  convert(citationIds: string[], mode: ConvertMode): Promise<void>;
  /** Answers whether a likely match is the same work (kept in the document); `null` forgets. */
  decide(key: string, same: boolean | null): Promise<void>;
  /** Key citations of document-only works now in the library cite the library work. */
  linkToLibrary(): Promise<number>;
  /** Cites the work again at the caret. */
  citeAgain(key: string): Promise<void>;
  /** Swaps the work for one picked in the finder, in every Key citation. */
  replaceWork(key: string, anchor: DOMRect | null): Promise<void>;
  /** Takes the work out of every Key citation. */
  removeWork(key: string): Promise<void>;
  insertCitation(): Promise<void>;
  /** Changes the style; while other managers' citations aren't Key citations, the convert sheet
   *  asks to convert them first (the style changes after, or not at all). */
  setStyle(style: string): Promise<void>;
  /** Round-trip mode off: the document's citations are saved as Key's from now on. */
  useKeyFormat(): Promise<void>;
  insertBibliography(): Promise<void>;
  refresh(): Promise<void>;
  check(): Promise<void>;
}

/** The pane, card and status item's shortcut: ⌃⌘⇧C shows or hides the Citations pane. */
export const CITATIONS_PANE_SHORTCUT = "⌃⌘⇧C";
export const isCitationsPaneKey = (e: { code: string; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }) =>
  e.code === "KeyC" && e.metaKey && e.ctrlKey && e.shiftKey && !e.altKey;

/** The status item's label: "Citations" until the surface's citations are read, then "1 citation",
 *  "1,204 citations". */
export function citationCountLabel(snapshot: { ready: boolean; citations: ArrayLike<unknown> }): string {
  const count = snapshot.citations.length;
  return !snapshot.ready ? "Citations" : count === 1 ? "1 citation" : `${count.toLocaleString()} citations`;
}
export const citationsPaneTip = (open: boolean) => `${open ? "Hide" : "Show"} the Citations pane (${CITATIONS_PANE_SHORTCUT})`;

/** Where a surface's citations come from, with counts, in the panes' order. */
export function originsOf(citations: Pick<CitationInfo, "origin" | "originName">[], order: Origin[]): CitationsSnapshot["origins"] {
  const counts = new Map<Origin, number>();
  for (const x of citations) counts.set(x.origin, (counts.get(x.origin) ?? 0) + 1);
  const otherNames = [...new Set(citations.filter((x) => x.origin === "other").map((x) => x.originName))];
  return order
    .filter((o) => counts.has(o))
    .map((origin) => ({
      origin,
      label: origin === "other" ? (otherNames.length === 1 ? otherNames[0] : "Other") : origin === "key" ? "Key" : (citations.find((x) => x.origin === origin)?.originName ?? origin),
      count: counts.get(origin)!,
    }));
}

/** Full names from CSL-JSON ("Jane Doe"): its authors, else its editors. */
export function cslNames(csl: unknown): string[] {
  const c = csl as { author?: unknown; editor?: unknown } | undefined;
  const list = Array.isArray(c?.author) ? c.author : Array.isArray(c?.editor) ? c.editor : [];
  return (list as { family?: string; given?: string; literal?: string }[]).map((n) => n.literal ?? [n.given, n.family].filter(Boolean).join(" ")).filter(Boolean);
}
