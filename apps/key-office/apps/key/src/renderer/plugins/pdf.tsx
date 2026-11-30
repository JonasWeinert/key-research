// org.key.pdf in the renderer: a PDF reader's docked details panel and the Find PDF banner above
// a publisher's page.
import { chromeStyle, contributeHost } from "../contributions/hosts";
import { ReaderPanel, type ReaderPanelTab } from "../ReaderPanel";
import { FindPdfBanner } from "../FindPdfBanner";
import { shellUi } from "../actions-shell";
import { provideSeam } from "../contributions/seams";
import { findPdfs, type PdfFinder } from "../find-pdf";
import { WEB_BAR_HEIGHT } from "../../shared/browser-layout";
import type { WebBarState } from "../BrowserBar";
import ReadingMode, { useTypography } from "../ReadingMode";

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
// Finding PDFs for sources added from elsewhere (database search's results).
provideSeam<PdfFinder>(OWNER, "org.key.pdf.find", { findPdfs });

/** `org.key.pdf.reading`: the Find PDF banner and reading mode, for a full text shown inside
 *  another view (a review's full-text pane and reader). */
export interface PdfReading {
  FindPdfBanner: typeof FindPdfBanner;
  ReadingMode: typeof ReadingMode;
  useTypography: typeof useTypography;
}
provideSeam<PdfReading>(OWNER, "org.key.pdf.reading", { FindPdfBanner, ReadingMode, useTypography });
