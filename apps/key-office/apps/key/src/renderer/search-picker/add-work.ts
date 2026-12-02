// The picker's one way to bring a work found online into the library (cite mode's "add and
// cite"): the source move (source-move.ts) takes the work whole (abstract, links, identifiers),
// fills in a source the library has rather than adding it again, and its PDF follows in the
// background. Search mode adds through useWebAdd (WebAddButton.tsx), the same source move.
import type { Invoke, Source } from "../library-api";
import type { WebHit } from "../../../../../../../plugins/org.key.web/ui/api";
import { pdfFinder } from "../pdf-finder";
import { addWorkToLibrary } from "../source-move";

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
  const out = await addWorkToLibrary(invoke, workspaceId, hit as unknown as Record<string, unknown>, { collectionId: options.collectionId ?? null, origin: options.origin ?? { kind: "cite-finder" } });
  const source = out.source;
  const existed = out.existed;
  const sourceId = out.sourceId ?? source?.id;
  if (!sourceId) throw Error("The work could not be added");
  if (!existed && source) {
    if (hit.pdfUrl) void invoke("library_download_pdf", { url: hit.pdfUrl, sourceId: source.id }, workspaceId).catch(() => {});
    else void pdfFinder()?.findPdfAfterAdd(invoke, workspaceId, source.id).catch(() => {});
  }
  return { sourceId, source, existed };
}
