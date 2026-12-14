// What PDF's main half and the app lend each other (types only: imported with `import type`, no
// runtime dependency). The app keeps the browser's tabs, their Find PDF banner and the workspace
// hosts; PDF keeps Find PDF's pages: what a publisher's page offers and its snapshot, kept for the
// attempt (find-pdf-pages.ts).
import type { FindPdfPages, Invoke } from "./find-pdf-pages";
import type { ReaderFileWatch } from "./reader-file-watch";

export type { FindPdfBanner, Kept, Landing, PdfFor } from "./find-pdf-pages";

/** The seam the app provides for PDF's main half. */
export const FIND_PDF_APP_SEAM = "org.key.shell.findPdf";
/** The seam PDF's main half provides while it is on. */
export const FIND_PDF_PAGES_SEAM = "org.key.pdf.findPages";

/** `org.key.shell.findPdf`: what the app lends Find PDF's pages. */
export interface FindPdfAppServices {
  /** The scratch folder the attempts' snapshots are kept in (the browser's cache). */
  directory: string;
  /** A workspace host's command. */
  invoke: Invoke;
  /** An attempt's snapshot was kept: the banners over its tabs say so. */
  changed(): void;
  /** The user's configured Read Aloud speech command (for host preludes). */
  readAloudCommand?: () => string;
}

/** `org.key.pdf.findPages`: Find PDF's pages while PDF is on. */
export type FindPdfPagesService = Pick<FindPdfPages, "landed" | "keep" | "kept" | "discard" | "fold" | "copyOut" | "saveAsFullText" | "cleanup">;

/** The seam PDF's main half provides while it is on: the files open PDF readers show, watched
 *  while they are open (reader-file-watch.ts, R16). */
export const READER_FILES_SEAM = "org.key.pdf.readerFiles";

/** `org.key.pdf.readerFiles`: watch a reader's file, and stop watching it. */
export type ReaderFilesService = Pick<ReaderFileWatch, "watch" | "forget">;
