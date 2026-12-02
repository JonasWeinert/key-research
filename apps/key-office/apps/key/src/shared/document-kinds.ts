// Which files are documents: Word, OpenDocument and RTF documents and PowerPoint decks. The
// library, linked folders, drops and tabs know them whether or not org.key.office (the editors that
// open them) is on: while it is off they stay in the library and open in their default app.

/** Files the DOCX editor opens (`host.engines` lists the same for kind "docx"). */
export const WORD_EXTENSIONS = ["docx", "dotx", "docm", "dotm", "doc", "odt", "rtf"];
/** Decks the PPTX editor opens (kind "pptx"; DeckCraft reads .ppt, writes the others). */
export const PRESENTATION_EXTENSIONS = ["pptx", "potx", "ppsx", "pptm", "ppt"];
/** Every file a document tab opens. */
export const DOCUMENT_EXTENSIONS = [...WORD_EXTENSIONS, ...PRESENTATION_EXTENSIONS];
export type OfficeKind = "docx" | "pptx";
const extensionOf = (path: string) => path.split(/[\\/]/).pop()?.split(".").pop()?.toLowerCase() ?? "";
/** The engine a file opens in; undefined for files no document tab opens. */
export function officeKind(path: string): OfficeKind | undefined {
  const ext = extensionOf(path);
  return WORD_EXTENSIONS.includes(ext) ? "docx" : PRESENTATION_EXTENSIONS.includes(ext) ? "pptx" : undefined;
}
export const isDocumentPath = (path: string) => officeKind(path) !== undefined;
export const isPresentationPath = (path: string) => officeKind(path) === "pptx";
/** Formats Key reads but does not write: Save asks where to keep the document as DOCX or PPTX. */
export const READ_ONLY_DOCUMENT = /\.(doc|ppt)$/i;
