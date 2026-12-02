// Opening documents in Key's DOCX and PPTX editors (`org.key.office.documents`; the shell's
// renderer/open-file.ts asks for it, and opens them in their default app while Office is off).
// Light on purpose: it never loads the editor itself.
import { bridge } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { shellUi } from "../../../apps/key-office/apps/key/src/renderer/actions-shell";
import { isDocumentFile, isPresentationFile } from "../../../apps/key-office/apps/key/src/renderer/open-file";
export { isDocumentFile, isPresentationFile };

/** Opens a document in a tab (a copy of Key without the editor opens it in its default app),
 *  at `place` when given: a heading's anchor (`heading:<slug>`) or a passage to find. */
export async function openDocumentFile(path: string, workspaceId?: string, place: { anchor?: string; text?: string } = {}, where: Record<string, unknown> = {}) {
  try {
    await shellUi.openDocument({ path, workspaceId, ...where, ...(place.anchor ? { anchor: place.anchor } : {}), ...(place.text ? { text: place.text } : {}) });
  } catch {
    await shellUi.openPath(path);
  }
}

// Where a document should open (ui/reveal.ts acts on it). Listened for here, with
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
