// What files uses from other plugins, through their renderer seams (never by importing them):
// the notes' editor and source opener (a Markdown file's formatted view, a linked PDF opened as a
// source), Key's document editors (a linked folder's documents), and the library's item drags and
// Finder drops (a linked folder's rows). Types only are imported.
import { seam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import type { NotesEditing } from "../../../apps/key-office/apps/key/src/renderer/plugins/notes";
import type { OfficeDocuments } from "../../../apps/key-office/apps/key/src/renderer/plugins/office";
import type { LibraryFiles, LibraryItems } from "../../../apps/key-office/apps/key/src/renderer/plugins/library";
export type { FileTarget } from "../../../apps/key-office/apps/key/src/renderer/workspace-files";

export const notesEditing = () => seam<NotesEditing>("org.key.notes.editing");
export const officeDocuments = () => seam<OfficeDocuments>("org.key.office.documents");
export const libraryItems = () => seam<LibraryItems>("org.key.library.items");
export const libraryFiles = () => seam<LibraryFiles>("org.key.library.files");

/** A file Key's document or presentation editor opens (none while documents are unavailable). */
export const isDocumentFile = (name: string) => !!officeDocuments()?.isDocumentFile(name);
export const isPresentationFile = (name: string) => !!officeDocuments()?.isPresentationFile(name);
export const openDocumentFile: OfficeDocuments["openDocumentFile"] = (...args) => officeDocuments()?.openDocumentFile(...args) ?? Promise.resolve();
