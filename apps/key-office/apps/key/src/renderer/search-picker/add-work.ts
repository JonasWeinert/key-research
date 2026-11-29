// The picker's one way to bring a work found online into the library (cite mode's "add and
// cite"): the work's abstract, links and identifiers travel with it, its PDF follows in the
// background. Search mode adds through useWebAdd (WebAddButton.tsx), which does the same.
import type { Invoke, Source } from "../library-api";
import type { WebHit } from "../web-search";
import { findPdfAfterAdd } from "../find-pdf";
import { libraryChanged } from "../library-nav";

export interface AddedWork {
  sourceId: string;
  source: Source | null;
  /** It was in the library already (its details were reconciled, nothing was added). */
  existed: boolean;
}

export interface AddWorkOptions {
  collectionId?: string | null;
  /** What the work was found by, kept with it. */
  origin?: { kind: string; label?: string; query?: string | null };
}

export async function addWork(invoke: Invoke, workspaceId: string, hit: WebHit, options: AddWorkOptions = {}): Promise<AddedWork> {
  const { source, existed } = await invoke<{ source: Source; existed: boolean }>("web_add_to_library", { work: hit, collectionId: options.collectionId ?? null }, workspaceId);
  if (!existed) {
    libraryChanged();
    if (hit.pdfUrl) void invoke("library_download_pdf", { url: hit.pdfUrl, sourceId: source.id }, workspaceId).catch(() => {});
    else void findPdfAfterAdd(invoke, workspaceId, source.id).catch(() => {});
  }
  return { sourceId: source.id, source, existed };
}
