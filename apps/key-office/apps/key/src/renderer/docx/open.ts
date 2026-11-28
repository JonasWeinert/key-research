// Where files open: Word, OpenDocument and RTF documents in Key's DOCX editor (a document tab),
// everything else in its default app. Light on purpose: it never loads the editor itself.
import { bridge } from "../library-api";

/** The files the DOCX editor opens (main/docx-host.ts has the same list). */
export const DOCUMENT_FILE = /\.(docx|dotx|docm|dotm|doc|odt|rtf)$/i;
export const isDocumentFile = (path: string) => DOCUMENT_FILE.test(path);

/** Opens a document in a tab (a copy of Key without the editor opens it in its default app). */
export async function openDocumentFile(path: string, workspaceId?: string) {
  try {
    await bridge().tabAction("open-document", { path, workspaceId });
  } catch {
    await bridge().openPath(path);
  }
}

/** Opens a file the way Key opens it: a document in the editor, anything else in its default app. */
export const openFile = (path: string, workspaceId?: string) => (isDocumentFile(path) ? openDocumentFile(path, workspaceId) : bridge().openPath(path));
