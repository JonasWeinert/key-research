import type { ReactNode, Ref } from "react";
import type { CitationsApi } from "../../../../apps/key-office/apps/key/src/renderer/citation-model/surface";
import type { CitedWork, WorkCardHandle, WorkCardRequest } from "@key/office-kit/host/integration";
import type { ItemKind, ItemLink } from "../../../../apps/key-office/apps/key/src/renderer/item-link";

export type { CitationsApi, CitedWork, WorkCardHandle, WorkCardRequest };
// Item links and drags are the shell's (../item-link.ts); the editor re-exports them.
export { CITE_DRAG_TYPE, ITEM_DRAG_TYPE, ITEM_HREF_PREFIX, ITEM_KINDS, QUOTE_DRAG_TYPE, SOURCE_HREF_PREFIX, hasItemDrag, itemFromHref, itemHref, readItemDrag, setItemDrag, sourceHref, sourceIdFromHref } from "../../../../apps/key-office/apps/key/src/renderer/item-link";
export type { DraggedItem, ItemKind, ItemLink } from "../../../../apps/key-office/apps/key/src/renderer/item-link";

export interface SourceRef {
  id: string;
  title: string;
  detail?: string;
  /** For a source, its kind (pdf, web, book …), used for the icon. */
  kind?: string;
  page?: number;
  /** Set when the picker offers something other than a whole source. */
  itemKind?: ItemKind;
  anchor?: string;
  /** A highlight's colour. */
  color?: string;
  /** "Retracted", "Withdrawn" or "Expression of concern": cited with a warning. */
  flag?: string;
  /** Which search section it came from: titles and details, the text, or related by meaning. */
  group?: "titles" | "text" | "meaning";
  /** Where it matched ("p. 4", "Abstract") and the passage, with `[[match]]` markers. */
  where?: string;
  snippet?: string;
}

/** Where a note's images live: the workspace stores files and shows them back. */
export interface NoteMediaHost {
  /** Stores an image file in the workspace; answers the `media/…` path the note keeps. */
  save(file: File): Promise<string>;
  /** A URL the editor can load for a stored path (other URLs pass through). */
  url(src: string): string;
}

/** A passage quoted from a source, with the page it is on and a highlight's colour. */
export interface QuoteInsert {
  source: string;
  page?: number | null;
  color?: string | null;
  text: string;
}

/** What a host can do with a mounted editor (the note's library panel). */
export interface NoteEditorHandle {
  /** A citation (sources and highlights) or a link at the cursor, or where it last was. */
  insertReference(ref: SourceRef, mode: "cite" | "link"): void;
  /** A quote block after the cursor's block (or in place of an empty line). */
  insertQuote(quote: QuoteInsert): void;
  focus(): void;
  /** Scrolls to the first place the words `text` appear and selects them; false when absent. */
  reveal(text: string): boolean;
  /** Explicit ProseMirror positions and selected text; reading it never changes selection. */
  selection(): { from: number; to: number; text: string } | null;
}

/** What a host's citation finder is asked: the citation's works (editing one) and the note around it. */
export interface CitationFinderRequest {
  mode: "insert" | "edit";
  initial: NoteCiteItem[];
  /** Works the note cites already, with how often. */
  cited: { id: string; count: number }[];
  context: { before: string; after: string };
  /** The note's own style and language, for the preview (empty: Settings'). */
  style?: string;
  locale?: string;
  /** The works in order; [] removes the citation. */
  onCommit(items: NoteCiteItem[]): void;
  onCancel(): void;
}

/** One cited work in a citation: where in it, and the words around it. */
export interface NoteCiteItem {
  id: string;
  /** "12", "12–14" */
  locator?: string;
  /** page (default), chapter, section, paragraph, figure, … */
  label?: string;
  prefix?: string;
  suffix?: string;
  /** "(2021)": the author is named in the sentence. */
  suppressAuthor?: boolean;
  /** "Doe": the author alone; "Doe (2021)": named in the sentence (documents write these too). */
  authorOnly?: boolean;
  narrative?: boolean;
}
export interface NoteCiteStyle {
  style?: string;
  locale?: string;
}
export interface NoteCiteRequest extends NoteCiteStyle {
  /** `group`: the citation's group id (one link per work), kept when it is written again. */
  citations: { items: NoteCiteItem[]; group?: string }[];
  /** Listed in the reference list as well (quoted or embedded sources). */
  ids: string[];
  bibliography: boolean;
}
export interface NoteCiteResult {
  citations: string[];
  hrefs?: string[];
  /** Each citation as Key's citation module cut it: one link per work. */
  pieces?: { text: string; href?: string }[][];
  bibliography?: { entries: { id: string; html: string; text: string }[]; hangingIndent: boolean };
  /** The style used, for the Bibliography block's header. */
  style?: { id: string; title: string; shortTitle?: string; class?: string };
}
export interface NoteCheckRequest extends NoteCiteStyle {
  citations: { items: NoteCiteItem[] }[];
  /** What the Bibliography block lists; absent when the note has none. */
  bibliographyIds?: string[];
}
export type NoteCheckFix =
  | { action: "replace"; from: string; to: string; label: string }
  | { action: "locator"; citation: number; item: number; locator: string; locatorLabel: string; label: string }
  | { action: "insertBibliography"; label: string }
  | { action: "restore"; id: string; label: string };
export interface NoteCheckIssue {
  kind: string;
  severity: "error" | "warning" | "info";
  message: string;
  sourceId?: string;
  citations: number[];
  fix?: NoteCheckFix;
}

export interface NoteEditorProps {
  /** Markdown (GFM plus the note fences). */
  value: string;
  /** Called debounced (~400 ms) and on blur/unmount when there are unsaved edits. */
  onChange: (markdown: string) => void;
  searchSources: (query: string) => Promise<SourceRef[]>;
  /** Used by source cards, source quotes and mention chips. */
  resolveSource: (id: string) => Promise<SourceRef | undefined>;
  /** `quote`: a quoted passage to find and centre on that page. */
  /** `placement: "split"`: beside the note (a cited work opened from its citation, S10). */
  onOpenSource: (id: string, page?: number, annotationId?: string, quote?: string, placement?: "tab" | "split") => void;
  /** Without it, images can only be linked by URL. */
  media?: NoteMediaHost;
  /** The @ picker in link mode: any item (notes, highlights, canvases …). Falls back to searchSources. */
  searchItems?: (query: string) => Promise<SourceRef[]>;
  /** Opens a link to something other than a whole source. */
  onOpenItem?: (item: ItemLink) => void;
  /** The picker's slower sections (matches in the text and by meaning), after `searchItems`. */
  searchItemsMore?: (query: string) => Promise<SourceRef[]>;
  /** The "Relation map" block's picker: people, journals, topics and tags to centre a map on. */
  searchMapCenters?: (query: string) => Promise<SourceRef[]>;
  /** An in-text citation for a picked source or highlight, e.g. "(Palma et al., 2022, p. 4)". */
  citeLabel?: (ref: SourceRef, page?: number) => Promise<string | undefined>;
  /** All of a note's citations at once, so numbering and disambiguation hold (`page` 0-based). */
  formatCitations?: (cites: { id: string; page?: number }[]) => Promise<string[]>;
  /** The Bibliography block's entries for these sources. */
  formatBibliography?: (ids: string[]) => Promise<{ entries: { id: string; html: string; text: string }[]; hangingIndent: boolean } | undefined>;
  /** The note's citations and reference list in one call, in the note's style (one batch:
   *  numbering, ibid and disambiguation hold). Preferred over formatCitations/formatBibliography. */
  renderCitations?: (request: NoteCiteRequest) => Promise<NoteCiteResult>;
  /** The reference checker over the note's citations. */
  checkCitations?: (request: NoteCheckRequest) => Promise<NoteCheckIssue[]>;
  /** The note's own citation style and language (empty: Settings › Citations). */
  citationStyle?: NoteCiteStyle;
  /** Saves the note's own style; omitted where the note has no page to keep it on. */
  onCitationStyle?: (style: NoteCiteStyle) => void;
  /** Styles and languages to choose from. */
  listCitationStyles?: () => Promise<{ styles: { id: string; title: string; shortTitle?: string }[]; locales: { code: string; name: string }[]; style: string; locale?: string }>;
  /** Takes a source out of the trash (a checker fix). */
  restoreSource?: (id: string) => Promise<void>;
  /** The host's citation finder (Key's CiteFinder) in place of the built-in picker. */
  citationFinder?: (request: CitationFinderRequest) => ReactNode;
  /** Short details of the works cited (titles, authors, whether the library has them), for the
   *  Citations pane and the card over a citation. */
  describeWorks?: (ids: string[]) => Promise<CitedWork[]>;
  /** The host's card over a citation's works (Key: the readers' citation card, as in documents):
   *  shown on hover, and pinned on a click (Enter, ⌃⌘C or a double click then edit it). */
  showWork?: (request: WorkCardRequest) => WorkCardHandle | void;
  /** Receives the note's citations — every writing surface's one API (the office kit's
   *  CitationsApi): the Citations pane, the status item and the card drive the note with it. */
  onCitations?: (api: CitationsApi | null) => void;
  placeholder?: string;
  autoFocus?: boolean;
  /** Shows the note without editing it (a canvas card); links and media still work. */
  readOnly?: boolean;
  /** Narrow inspector panel: smaller type, gutter tucked closer. */
  compact?: boolean;
  /** `comment` (R21, `CommentEditor`): a compact toolbar, no block gutter, a shorter slash menu,
   *  ⌘↩ calls `onSubmit` and Escape `onCancel`. The text is note Markdown either way. */
  variant?: "note" | "comment";
  /** A comment's ⌘↩, with its Markdown. */
  onSubmit?: (markdown: string) => void;
  /** A comment's Escape. */
  onCancel?: () => void;
  className?: string;
  /** Receives the editor's handle once it is mounted. */
  apiRef?: Ref<NoteEditorHandle>;
}

export type CalloutTone = "info" | "tip" | "warning" | "note";
export const CALLOUT_TONES: readonly CalloutTone[] = ["info", "tip", "warning", "note"];


/** The link a picked entry makes. */
export function refItem(ref: SourceRef): ItemLink {
  return { kind: ref.itemKind ?? "source", id: ref.id, ...(ref.anchor ? { anchor: ref.anchor } : {}) };
}
