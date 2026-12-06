// What org.key.pdf offers other plugins' UI and the shell, as types (`import type` only: no
// runtime dependency). The services themselves are seams the package provides in index.tsx.
import type { FindPdfResultsList } from "./find-pdf-results";
import type { FindPdfProgressView } from "./find-pdf-progress";
import type * as find from "./find-pdf";
import type { FindPdfBanner } from "./FindPdfBanner";
import type ReadingMode from "./ReadingMode";
import type { ContentsPopover, TypographyPopover, useTypography } from "./ReadingMode";
import type { opensInReadingMode, rememberReadingMode } from "./reading-preference";
import type PdfReader from "./PdfReader";
import type { LazyExoticComponent } from "react";

export type { FindPdfBannerOp, FindPdfBannerState } from "./FindPdfBanner";
export type { ReadingModeHandle, ReadingModeState, ReadingReply, ReadingSelection, ReaderSelectionAction, Stretch, Typography, WebReadingBackend } from "./ReadingMode";
export type { FindPdfResult, FindPdfRun } from "./find-pdf";
export type { ReaderPanelTab } from "./ReaderPanel";

export const PDF_FIND = "org.key.pdf.find";
export const PDF_READING = "org.key.pdf.reading";

/** `org.key.pdf.find`: Find PDF for library sources, for the library's pages, panels and bulk
 *  actions and other plugins (a database search's results, web results). Gone while PDF is off,
 *  and with it every Find PDF button. */
export interface PdfFinder {
  findPdfs: typeof find.findPdfs;
  /** Find PDF for a source just added (a web result's), as the library does after adding. */
  findPdfAfterAdd: typeof find.findPdfAfterAdd;
  findPdf: typeof find.findPdf;
  browseForPdf: typeof find.browseForPdf;
  cancelFindPdfs: typeof find.cancelFindPdfs;
  wantsPdf: typeof find.wantsPdf;
  findPdfMessage: typeof find.findPdfMessage;
  findingPdfLabel: typeof find.findingPdfLabel;
  findPdfStages: typeof find.findPdfStages;
  needsExtension: typeof find.needsExtension;
  EXTENSION_HINT: typeof find.EXTENSION_HINT;
  extensionAction: typeof find.extensionAction;
  /** The bulk run's progress, as an external store. */
  subscribe(listener: () => void): () => void;
  currentRun(): find.FindPdfRun | undefined;
  /** The browser with Key's extension Find PDF goes through (its name), told on every change. */
  watchAccessBrowser(workspaceId: string, changed: (browser: string | undefined) => void): () => void;
  /** What the last bulk run left: the sources whose publisher's page it landed on. */
  FindPdfResultsList: typeof FindPdfResultsList;
  /** A bulk run's progress where it was started (the selection panel). */
  FindPdfProgressView: typeof FindPdfProgressView;
}

/** `org.key.pdf.reading`: the Find PDF banner and reading mode, for a full text shown inside
 *  another view (a review's full-text pane and reader, a saved web page's reader). */
export interface PdfReading {
  FindPdfBanner: typeof FindPdfBanner;
  ReadingMode: typeof ReadingMode;
  useTypography: typeof useTypography;
  ContentsPopover: typeof ContentsPopover;
  TypographyPopover: typeof TypographyPopover;
  opensInReadingMode: typeof opensInReadingMode;
  rememberReadingMode: typeof rememberReadingMode;
  /** The whole reader, as a PDF tab draws it (the specimens show its toolbar); loaded when
   *  drawn, so it needs a Suspense boundary. */
  PdfReader: LazyExoticComponent<typeof PdfReader>;
  /** Loads the reader's stylesheets (their root rules scoped to the reader), for a view that
   *  shows the reader itself (a review's full text): resolves once they apply. */
  loadReaderStyles(): Promise<void>;
}
