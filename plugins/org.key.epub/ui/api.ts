// org.key.epub's renderer seam (`org.key.epub.reader`) and shapes, as other plugins' UI may import
// them (types only): the library's source page, notes and search open an EPUB book through it
// while this plugin is on; while it is off a book is a plain source.
export const EPUB_READER_SEAM = "org.key.epub.reader";

/** The anchor a highlight in a book keeps (`annotation.anchor`'s `epub-cfi` kind). */
export interface EpubAnchor {
  kind: "epub-cfi";
  version?: 1;
  cfi: string;
  chapter?: number;
  quote: string;
  prefix?: string;
  suffix?: string;
  selectors?: unknown[];
}

/** Where to open a book: at a highlight, a quoted passage or a section (`heading:<id>` as a search
 *  hit's anchor, or the element id). */
export interface EpubFocus {
  annotationId?: string;
  text?: string;
  fallback?: string[];
  keep?: boolean;
  target?: string;
}

export interface EpubReaderSeam {
  /** Opens the book in its reader tab (`where`: a placement beside the pane it is opened from). */
  open(workspaceId: string, sourceId: string, focus?: EpubFocus, title?: string, where?: Record<string, unknown>): Promise<unknown>;
}
