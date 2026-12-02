// The shell's way to org.key.citations (plugins/org.key.citations/ui/api.ts): the seams it
// provides, read when used, so a copy command, a menu or a button works while the plugin is on
// and draws nothing (or says it is off) while it is off. Hooks re-render when it comes or goes.
import { seam, useSeam } from "./seams";
import type { CitationsCopy, CitationsExport, CitationsFinder } from "../../../../../../../plugins/org.key.citations/ui/api";

export const CITATIONS_OFF = "Citations is turned off in Settings › Plugins";

/** Citations, references and public links in the window's style; `undefined` while off. */
export const citationsCopy = () => seam<CitationsCopy>("org.key.citations.copy");
/** The bibliography import and export sheets; `undefined` while off. */
export const citationsExport = () => seam<CitationsExport>("org.key.citations.export");
/** The citation finder and the cite query; `undefined` while off. */
export const citationsFinder = () => seam<CitationsFinder>("org.key.citations.finder");

export const useCitationsCopy = () => useSeam<CitationsCopy>("org.key.citations.copy");
export const useCitationsExport = () => useSeam<CitationsExport>("org.key.citations.export");
export const useCitationsFinder = () => useSeam<CitationsFinder>("org.key.citations.finder");

/** The seam, or an error that says Citations is off (for a command already under way). */
export function requireCitations(): CitationsCopy {
  const copy = citationsCopy();
  if (!copy) throw new Error(CITATIONS_OFF);
  return copy;
}
