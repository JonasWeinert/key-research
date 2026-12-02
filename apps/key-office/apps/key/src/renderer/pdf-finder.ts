// Find PDF is org.key.pdf's (`org.key.pdf.find`): the library's pages, panels and bulk actions
// reach it here. While PDF is off there is no finder, no run and no Find PDF button.
import { useEffect, useState, useSyncExternalStore } from "react";
import { seam, useSeam } from "./contributions/seams";
import type { FindPdfRun, PdfFinder } from "../../../../../../plugins/org.key.pdf/ui/api";

const PDF_FIND = "org.key.pdf.find";
const none = () => () => {};
const noRun = (): FindPdfRun | undefined => undefined;

/** The finder while PDF is on. */
export const usePdfFinder = () => useSeam<PdfFinder>(PDF_FIND);
/** The finder now, for a call outside rendering (after an add). */
export const pdfFinder = () => seam<PdfFinder>(PDF_FIND);

/** The library's bulk Find PDF run, while one goes. */
export function useFindPdfRun() {
  const finder = usePdfFinder();
  return useSyncExternalStore(finder?.subscribe ?? none, finder?.currentRun ?? noRun);
}

/** The browser with Key's extension Find PDF goes through, if one is connected. */
export function useAccessBrowser(workspaceId: string) {
  const finder = usePdfFinder();
  const [browser, setBrowser] = useState<string>();
  useEffect(() => {
    setBrowser(undefined);
    return finder?.watchAccessBrowser(workspaceId, setBrowser);
  }, [finder, workspaceId]);
  return browser;
}
