// What org.key.web draws and calls of other areas, reached through their seams (never their
// files): the search's text highlighting, the library's Inbox, matches and highlights, the
// citations' clipboard and cards, the notes' reveal, the files' source move and the PDF finder.
// Each part draws nothing (or does nothing) while its provider is turned off.
import type { ComponentProps } from "react";
import { seam, useSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import type { SearchText } from "../../../apps/key-office/apps/key/src/renderer/plugins/search";
import type { LibraryAnnotations } from "../../../apps/key-office/apps/key/src/renderer/plugins/library";
import type { LibraryWorks } from "../../../apps/key-office/apps/key/src/renderer/source-list";
import type { CitationsCopy } from "../../../apps/key-office/apps/key/src/renderer/plugins/citations";
import type { NotesEditing } from "../../../apps/key-office/apps/key/src/renderer/plugins/notes";
import type { SourceMover } from "../../../apps/key-office/apps/key/src/renderer/source-move";
import type { PdfFinder } from "../../../apps/key-office/apps/key/src/renderer/find-pdf";

const SEARCH = "org.key.search.text";
const WORKS = "org.key.library.works";
const ANNOTATIONS = "org.key.library.annotations";
const CITATIONS = "org.key.citations.copy";
const NOTES = "org.key.notes.editing";
const FILES = "org.key.files.sourceMove";
const PDF_FIND = "org.key.pdf.find";

const off = (area: string): never => {
  throw Error(`${area} is turned off in Settings › Plugins`);
};
const need = <T extends object>(id: string, area: string) => seam<T>(id) ?? off(area);

// Search: words lit up in a result, a reader's analysis.
export function Highlight(props: ComponentProps<SearchText["Highlight"]>) {
  const search = useSeam<SearchText>(SEARCH);
  if (search) return <search.Highlight {...props} />;
  return props.text ? <>{props.text}</> : null;
}
export function AnalysisStatus(props: ComponentProps<SearchText["AnalysisStatus"]>) {
  const search = useSeam<SearchText>(SEARCH);
  return search ? <search.AnalysisStatus {...props} /> : null;
}
export const working: SearchText["working"] = (report) => seam<SearchText>(SEARCH)?.working(report) ?? false;

// The library: a highlight's text and uses, Add to Inbox, which works it has, adding a cited work.
export function AnnotationText(props: ComponentProps<LibraryAnnotations["AnnotationText"]>) {
  const library = useSeam<LibraryAnnotations>(ANNOTATIONS);
  return library ? <library.AnnotationText {...props} /> : null;
}
export const highlightUsage: LibraryAnnotations["highlightUsage"] = (...args) => seam<LibraryAnnotations>(ANNOTATIONS)?.highlightUsage(...args) ?? Promise.resolve([]);
export function AddToInboxButton(props: ComponentProps<LibraryWorks["AddToInboxButton"]>) {
  const library = useSeam<LibraryWorks>(WORKS);
  return library ? <library.AddToInboxButton {...props} /> : null;
}
export const matchLibrary: LibraryWorks["matchLibrary"] = (...args) => seam<LibraryWorks>(WORKS)?.matchLibrary(...args) ?? Promise.resolve({});
export const addFromSource: LibraryWorks["addFromSource"] = (...args) => need<LibraryWorks>(WORKS, "The library").addFromSource(...args);
/** The cited works' library state for a reader's cards, while the library is on. */
export const useReaderLibraryWorks = () => useSeam<LibraryWorks>(WORKS)?.readerLibraryWorks;

// Citations: references and quotes to the clipboard, a cited work's card.
export const bibliography: CitationsCopy["bibliography"] = (...args) => need<CitationsCopy>(CITATIONS, "Citations").bibliography(...args);
export const rtfDocument: CitationsCopy["rtfDocument"] = (...args) => need<CitationsCopy>(CITATIONS, "Citations").rtfDocument(...args);
export const writeRichClipboard: CitationsCopy["writeRichClipboard"] = (...args) => need<CitationsCopy>(CITATIONS, "Citations").writeRichClipboard(...args);
export const quoteAttribution: CitationsCopy["quoteAttribution"] = (...args) => need<CitationsCopy>(CITATIONS, "Citations").quoteAttribution(...args);
export const writeQuoteClipboard: CitationsCopy["writeQuoteClipboard"] = (...args) => need<CitationsCopy>(CITATIONS, "Citations").writeQuoteClipboard(...args);
export function FloatingWorkCard(props: ComponentProps<CitationsCopy["FloatingWorkCard"]>) {
  const citations = useSeam<CitationsCopy>(CITATIONS);
  return citations ? <citations.FloatingWorkCard {...props} /> : null;
}

// Notes: a note opened at the passage that uses a highlight.
export const openNoteAt: NotesEditing["openNoteAt"] = (...args) => need<NotesEditing>(NOTES, "Notes").openNoteAt(...args);

// Files: a web result into the library (the source move), and how it looks as a source.
export const addWorkToLibrary: SourceMover["addWorkToLibrary"] = (...args) => need<SourceMover>(FILES, "Files").addWorkToLibrary(...args);
export const webLookEntry: SourceMover["webLookEntry"] = (...args) => need<SourceMover>(FILES, "Files").webLookEntry(...args);

// PDF: Find PDF for a source just added.
export const findPdfAfterAdd: PdfFinder["findPdfAfterAdd"] = async (...args) => seam<PdfFinder>(PDF_FIND)?.findPdfAfterAdd(...args);
