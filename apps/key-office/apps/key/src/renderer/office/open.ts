// Where files open: Word, OpenDocument and RTF documents in Key's DOCX editor and PowerPoint
// decks in its presentation editor (both a document tab), everything else in its default app.
// Light on purpose: it never loads the editor itself.
import { bridge } from "../library-api";
import { shellUi } from "../actions-shell";

/** The files a document tab opens (main/office-host.ts has the same lists). */
export const DOCUMENT_FILE = /\.(docx|dotx|docm|dotm|doc|odt|rtf|pptx|potx|ppsx|pptm|ppt)$/i;
/** Of those, the decks (the presentation editor's). */
export const PRESENTATION_FILE = /\.(pptx|potx|ppsx|pptm|ppt)$/i;
export const isDocumentFile = (path: string) => DOCUMENT_FILE.test(path);
export const isPresentationFile = (path: string) => PRESENTATION_FILE.test(path);

/** Opens a document in a tab (a copy of Key without the editor opens it in its default app),
 *  at `place` when given: a heading's anchor (`heading:<slug>`) or a passage to find. */
export async function openDocumentFile(path: string, workspaceId?: string, place: { anchor?: string; text?: string } = {}, where: Record<string, unknown> = {}) {
  try {
    await bridge().tabAction("open-document", { path, workspaceId, ...where, ...(place.anchor ? { anchor: place.anchor } : {}), ...(place.text ? { text: place.text } : {}) });
  } catch {
    await shellUi.openPath(path);
  }
}

/** Opens a file the way Key opens it: a document in the editor, anything else in its default app. */
export const openFile = (path: string, workspaceId?: string) => (isDocumentFile(path) ? openDocumentFile(path, workspaceId) : shellUi.openPath(path));

// Where a document should open (renderer/office/reveal.ts acts on it). Listened for here, with
// the app, because the editor loads only once its tab shows, after the announcement.
export interface DocumentPlace {
  /** `heading:<slug>` (the host's anchors, key-office-host's extract and query.outline),
   *  `bookmark:<name>`, or a deck's `slide:<key>` (its KEY_SLIDE id). */
  anchor?: string;
  /** A passage to find and select (a search hit's text). */
  text?: string;
}

export const DOCUMENT_REVEAL_EVENT = "key:document-reveal";
const pending = new Map<string, DocumentPlace>();
let listening = false;

function listen() {
  if (listening) return;
  listening = true;
  try {
    bridge().on("document-reveal", (value) => {
      const { path, anchor, text } = (value ?? {}) as { path?: string; anchor?: string; text?: string };
      if (!path || (!anchor && !text)) return;
      pending.set(path, { anchor, text });
      window.dispatchEvent(new CustomEvent(DOCUMENT_REVEAL_EVENT, { detail: path }));
    });
  } catch {
    /* outside the shell */
  }
}
listen();

/** Where a document should open, once. */
export function takeDocumentReveal(path: string | undefined): DocumentPlace | undefined {
  if (!path) return undefined;
  const place = pending.get(path);
  pending.delete(path);
  return place;
}
