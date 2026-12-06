// Annotation model v2 (roadmap F2): the one TypeScript shape of an annotation, as
// org.key.annotations stores it (crates/key-store/src/annotations.rs). Every reader's
// annotation is this type, narrowed to its own anchor and fields: the PDF reader's
// (`ReaderAnnotation`), the media reader's (`MediaAnnotation`), the web reader's
// (`WebAnnotation`) and an item's highlight as the shell describes it (`Highlight`).
//
// Older (v1) payloads are upgraded when read: `v`, `kind`, `color` as a palette entry's id
// (yellow read as orange), the anchor's `kind`, `tags` and `mergedFrom`. Fields a reader wrote
// are kept, so a v1 PDF highlight with no anchor is anchored by its top-level `range`.

/** What an annotation is. */
export type AnnotationKind = "highlight" | "underline" | "strike" | "ink" | "region" | "bookmark";

/** A rectangle on a PDF page, in PDFium's page units. */
export interface AnnotationBounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Text on PDF pages: each page's rectangles (the PDF reader's first form had no `kind`). */
export interface PdfTextAnchor {
  kind?: "pdf-text";
  version?: 1;
  pages: Array<{ page: number; bounds?: AnnotationBounds[] }>;
  /** The quote and the text around it, kept when Key anchors it again (`annotation.reanchor`). */
  quote?: string;
  prefix?: string;
  suffix?: string;
  /** Anchored again by the quote's start and end only: a word in between differs. */
  approximate?: boolean;
}
/** A rectangle, as fractions of the page, image or frame (`page` on a PDF). */
export interface RegionAnchor {
  kind: "region";
  x: number;
  y: number;
  width: number;
  height: number;
  page?: number;
}
/** Freehand strokes. */
export interface InkAnchor {
  kind: "ink";
  page?: number;
  strokes: Array<{ points: Array<[number, number]>; width?: number }>;
}
/** Quoted text with its context; the web reader's `web` anchor is its form of it. */
export interface TextQuoteAnchor {
  kind: "text-quote" | "web";
  version?: 1;
  quote?: string;
  prefix?: string;
  suffix?: string;
  selectors?: unknown[];
}
/** A stretch of audio or video, in seconds. */
export interface TimeAnchor {
  kind: "time";
  start: number;
  end?: number;
}
/** A kind a reader contributes through the `annotation.anchor` seam. */
export interface ContributedAnchor {
  kind: string;
  [field: string]: unknown;
}
export type AnnotationAnchor = PdfTextAnchor | RegionAnchor | InkAnchor | TextQuoteAnchor | TimeAnchor;

/** PDFium character positions: a PDF highlight's older anchor. */
export interface AnnotationTextRange {
  start: { page: number; index: number };
  end: { page: number; index: number };
}

/** A review mark kept as a highlight: where it comes from (the review opens there). */
export interface AnnotationReviewLink {
  reviewId: string;
  reviewName?: string;
  recordId?: string;
  stage?: string;
  page?: number;
  quote?: string;
  markId?: string;
  label?: string;
}

/**
 * An annotation. `A` is the anchor a reader writes and `C` its colours (a palette entry's id;
 * Key's entries are the readers' colour names).
 */
export interface Annotation<A = AnnotationAnchor | ContributedAnchor, C extends string = string> {
  id: string;
  /** 2 once stored or read through Key. */
  v?: 2;
  kind?: AnnotationKind;
  color?: C;
  anchor?: A;
  text?: string;
  comment?: string;
  tags?: string[];
  /** The annotations merged into this one. */
  mergedFrom?: string[];
  documentId?: string;
  range?: AnnotationTextRange;
  createdAt?: string | number;
  updatedAt?: string | number;
  reviewLink?: AnnotationReviewLink;
}

/** A palette entry (`annotation.palette.list`). */
export interface PaletteEntry {
  id: string;
  name: string;
  meaning?: string;
  /** A theme token (`--annotation-orange`); the colour then follows the theme. */
  token?: string;
  /** The colour as picked, kept exactly (`#rrggbb` or `#rrggbbaa`). */
  hex?: string;
  shortcut?: string;
  order: number;
  /** Removed: its annotations keep its last colour. */
  deleted?: boolean;
}

/** The page an annotation starts on (zero-based), where it has one. */
export function annotationPage(a: Pick<Annotation, "anchor" | "range">): number | undefined {
  const anchor = a.anchor as { pages?: Array<{ page?: number }>; page?: number } | undefined;
  return anchor?.pages?.[0]?.page ?? anchor?.page ?? a.range?.start?.page;
}
