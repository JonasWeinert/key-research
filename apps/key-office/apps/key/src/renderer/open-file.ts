// Where files open: Word, OpenDocument and RTF documents and PowerPoint decks in a document tab
// while org.key.office is on (its `org.key.office.documents` seam), in their default app while it
// is off; everything else in its default app. Which files are documents is the shell's
// (shared/document-kinds.ts): the library and linked folders know them either way.
import { DOCUMENT_EXTENSIONS, PRESENTATION_EXTENSIONS } from "../shared/document-kinds";
import { shellUi } from "./actions-shell";
import { seam } from "./contributions/seams";
import type { OfficeDocuments } from "../../../../../../plugins/org.key.office/ui/index";

/** The files a document tab opens. */
export const DOCUMENT_FILE = new RegExp(`\\.(${DOCUMENT_EXTENSIONS.join("|")})$`, "i");
/** Of those, the decks (the presentation editor's). */
export const PRESENTATION_FILE = new RegExp(`\\.(${PRESENTATION_EXTENSIONS.join("|")})$`, "i");
export const isDocumentFile = (path: string) => DOCUMENT_FILE.test(path);
export const isPresentationFile = (path: string) => PRESENTATION_FILE.test(path);

/** Opens a document in a tab, at `place` when given (a heading's anchor `heading:<slug>` or a
 *  passage to find); in its default app while Office is off. */
export function openDocumentFile(path: string, workspaceId?: string, place: { anchor?: string; text?: string } = {}, where: Record<string, unknown> = {}): Promise<unknown> {
  const office = seam<OfficeDocuments>("org.key.office.documents");
  return office ? office.openDocumentFile(path, workspaceId, place, where) : shellUi.openPath(path);
}

/** Opens a file the way Key opens it: a document in the editor, anything else in its default app. */
export const openFile = (path: string, workspaceId?: string, where: Record<string, unknown> = {}): Promise<unknown> => (isDocumentFile(path) ? openDocumentFile(path, workspaceId, {}, where) : shellUi.openPath(path));
