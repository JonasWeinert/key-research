// org.key.pdf in the renderer: a PDF reader's docked details panel and the Find PDF banner above
// a publisher's page.
import { chromeStyle, contributeHost } from "../../../apps/key-office/apps/key/src/renderer/contributions/hosts";
import { ReaderPanel, type ReaderPanelTab } from "./ReaderPanel";
import { FindPdfBanner } from "./FindPdfBanner";
import { shellUi } from "../../../apps/key-office/apps/key/src/renderer/actions-shell";
import { provideSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import * as find from "./find-pdf";
import { FindPdfResultsList } from "./find-pdf-results";
import { FindPdfProgressCard, FindPdfProgressView, useFindPdfStatus } from "./find-pdf-progress";
import { contributeStatusItem } from "../../../apps/key-office/apps/key/src/renderer/contributions/status";
import { PDF_FIND, PDF_READING, type PdfFinder, type PdfReading } from "./api";
import { WEB_BAR_HEIGHT } from "../../../apps/key-office/apps/key/src/shared/browser-layout";
import type { WebBarState } from "../../org.key.web/ui/BrowserBar";
import ReadingMode, { ContentsPopover, TypographyPopover, useTypography } from "./ReadingMode";
import { opensInReadingMode, rememberReadingMode } from "./reading-preference";
import { lazy } from "react";

// The whole reader is a PDF tab's own page (window.tsx); here it loads only when drawn.
const PdfReader = lazy(() => import("./PdfReader"));

const OWNER = "org.key.pdf";

// A reader's panel: the source's details and note, or the PDF's references (any reader that no
// other panel takes).
contributeHost(OWNER, { id: "reader-panel", slot: "pane.dock", order: 100 }, {
  render: (cx) => (
    <ReaderPanel readerId={cx.readerId} tab={(cx.tab as ReaderPanelTab) ?? "details"} details={cx.details} onTab={cx.onTab} onPopOut={cx.onPopOut} onClose={cx.onClose} />
  ),
});
// Find PDF on a publisher's page: what happened and the ways on, above the page.
contributeHost(OWNER, { id: "find-pdf-banner", slot: "web.chrome", order: 20 }, {
  render: ({ viewId, web, rect, task }) => {
    const state = (web as unknown as WebBarState).findPdf;
    return state && <FindPdfBanner state={state} style={chromeStyle(rect, WEB_BAR_HEIGHT)} onOp={(op, url, at) => task(() => shellUi.findPdfBanner(viewId, op, url, at))} />;
  },
});
// Find PDF for the library's pages, panels and bulk actions and other plugins (a database
// search's results, web results).
provideSeam<PdfFinder>(OWNER, PDF_FIND, {
  findPdfs: find.findPdfs,
  findPdfAfterAdd: find.findPdfAfterAdd,
  findPdf: find.findPdf,
  browseForPdf: find.browseForPdf,
  cancelFindPdfs: find.cancelFindPdfs,
  wantsPdf: find.wantsPdf,
  findPdfMessage: find.findPdfMessage,
  findingPdfLabel: find.findingPdfLabel,
  findPdfStages: find.findPdfStages,
  needsExtension: find.needsExtension,
  EXTENSION_HINT: find.EXTENSION_HINT,
  extensionAction: find.extensionAction,
  subscribe: find.subscribe,
  currentRun: find.currentRun,
  watchAccessBrowser: find.watchAccessBrowser,
  FindPdfResultsList,
  FindPdfProgressView,
});
// A bulk Find PDFs run once no panel shows it: a card under the content, minimised into the
// status bar's item (a click opens the card again).
contributeHost(OWNER, { id: "find-pdf-progress", slot: "content.tray", order: 10 }, { render: () => <FindPdfProgressCard /> });
contributeStatusItem(OWNER, { id: "find-pdfs", order: 350 }, { use: useFindPdfStatus });

// The Find PDF banner and reading mode, for a full text shown inside another view.
// The reader's stylesheets load with the first view that shows it, not with the package.
const loadReaderStyles = () => import("./reader-styles").then(() => undefined);
provideSeam<PdfReading>(OWNER, PDF_READING, { FindPdfBanner, ReadingMode, useTypography, ContentsPopover, TypographyPopover, opensInReadingMode, rememberReadingMode, PdfReader, loadReaderStyles });
