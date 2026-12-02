// What org.key.pdf's reader draws and calls of other areas, reached through their seams (never
// their files): the search's analysis status, the library's cited works, its references beside
// the reader's list, adding a cited work and a highlight's uses. Each draws nothing (or does
// nothing) while its provider is turned off; the reader itself keeps working.
import type { ComponentProps } from "react";
import { seam, useSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import type { SearchText } from "../../../apps/key-office/apps/key/src/renderer/plugins/search";
import type { LibraryAnnotations } from "../../../apps/key-office/apps/key/src/renderer/plugins/library";
import type { LibraryWorks } from "../../../apps/key-office/apps/key/src/renderer/source-list";

const SEARCH = "org.key.search.text";
const WORKS = "org.key.library.works";
const ANNOTATIONS = "org.key.library.annotations";

// Search: a reader's reference analysis, how far it got.
export function AnalysisStatus(props: ComponentProps<SearchText["AnalysisStatus"]>) {
  const search = useSeam<SearchText>(SEARCH);
  return search ? <search.AnalysisStatus {...props} /> : null;
}
export const working: SearchText["working"] = (report) => seam<SearchText>(SEARCH)?.working(report) ?? false;

// The library: which cited works it has, what it knows of a reference, adding one, a highlight's uses.
/** The cited works' library state for a reader's references, while the library is on. */
export const useReaderLibraryWorks = () => useSeam<LibraryWorks>(WORKS)?.readerLibraryWorks;
export function ReferenceAside(props: ComponentProps<LibraryWorks["ReferenceAside"]>) {
  const library = useSeam<LibraryWorks>(WORKS);
  return library ? <library.ReferenceAside {...props} /> : null;
}
export const addFromSource: LibraryWorks["addFromSource"] = (...args) => {
  const library = seam<LibraryWorks>(WORKS);
  if (!library) throw Error("The library is turned off in Settings › Plugins");
  return library.addFromSource(...args);
};
export const highlightUsage: LibraryAnnotations["highlightUsage"] = (...args) => seam<LibraryAnnotations>(ANNOTATIONS)?.highlightUsage(...args) ?? Promise.resolve([]);
