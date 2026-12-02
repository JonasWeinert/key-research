// What Key knows about a work a document cites, as the reader's card reads a work
// (ScholarlyMetadata): the library's record for library works (store_source: abstract, DOI,
// venue, links), the document's CSL-JSON for the others, and — for works with a DOI and no
// abstract — the readers' scholarly lookup (`scholarly_lookup_resource`: OpenAlex, Crossref,
// Semantic Scholar), which the host caches in the library and shares between callers. Lookups
// never block: the card shows what is known at once and fills in; the Citations pane asks for
// the rest in the background (priority class "background", two at a time) so cards open ready.
import { libraryAction } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
import { useEffect, useState } from "react";
import type { WorkInfo } from "@key/docx-ui";
import type { ScholarlyMetadata } from "@key-reader/engines/types";
import { useRetryingLookup, type RetryingLookup } from "@key-reader/pdfjs/use-retrying-lookup";
import type { Invoke, Source } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { onLibraryChanged } from "../../../apps/key-office/apps/key/src/renderer/library-nav";

type PriorityClass = "interactive" | "foreground" | "visible" | "background" | "idle";

const bareDoi = (doi?: string) => doi?.trim().toLowerCase().replace(/^(https?:\/\/(dx\.)?doi\.org\/|doi:)/, "") || undefined;
/** A document's abstract that lost its typography on the way (Word's “smart” quotes and dashes
 *  turned into "?" by an export, U+FFFD): the lookup's copy reads better. */
export const damagedText = (text: string) => /\uFFFD|(^|\s)\?[\p{L}\p{N}]|\s\?\s/u.test(text);
/** The abstract the document carries, when it reads well. */
const documentAbstract = (work: Pick<WorkInfo, "abstract">) => (work.abstract && !damagedText(work.abstract) ? work.abstract : undefined);
const creatorName = (c: { family?: string; given?: string; literal?: string; name?: string }) => c.literal ?? c.name ?? [c.given, c.family].filter(Boolean).join(" ");

// ── the library's record ─────────────────────────────────────────────────
const sources = new Map<string, Promise<Source | null>>();
let watching = false;
/** A library source, read once until the library changes. */
export function librarySource(invoke: Invoke, workspaceId: string, id: string): Promise<Source | null> {
  if (!watching && typeof window !== "undefined") {
    watching = true;
    onLibraryChanged(() => sources.clear());
  }
  const key = `${workspaceId}\u0000${id}`;
  let found = sources.get(key);
  if (!found) {
    found = invoke<Source | null>("store_source", { id }, workspaceId).catch(() => null);
    sources.set(key, found);
  }
  return found;
}

// ── the scholarly lookup by DOI ──────────────────────────────────────────
const lookups = new Map<string, Promise<ScholarlyMetadata>>();
const found = new Map<string, ScholarlyMetadata>();
/** The readers' lookup for a DOI, one request per DOI per window (failures are asked again). */
export function lookupDoi(workspaceId: string, doi: string, priority: PriorityClass): Promise<ScholarlyMetadata> {
  const key = bareDoi(doi)!;
  const known = found.get(key);
  if (known) return Promise.resolve(known);
  let pending = lookups.get(key);
  if (!pending) {
    pending = libraryAction("library.scholarly.lookup", { workspaceId, resource: `https://doi.org/${key}` }, { priority }).then(
      (metadata) => {
        found.set(key, metadata);
        lookups.delete(key);
        return metadata;
      },
      (error) => {
        lookups.delete(key);
        throw error;
      },
    );
    lookups.set(key, pending);
  }
  return pending;
}
/** What a lookup found for this DOI already (no request). */
export const lookedUp = (doi?: string) => (doi ? found.get(bareDoi(doi)!) : undefined);

const queue: { run: () => Promise<unknown> }[] = [];
let running = 0;
function drain() {
  while (running < 2 && queue.length) {
    const next = queue.shift()!;
    running++;
    void next.run().finally(() => {
      running--;
      drain();
    });
  }
}
const queued = new Set<string>();
/** Looks up, in the background, the works with a DOI the library has no abstract for. */
export function prefetchAbstracts(invoke: Invoke, workspaceId: string, works: WorkInfo[]): void {
  for (const work of works) {
    const doi = bareDoi(work.doi);
    if (!doi || documentAbstract(work) || found.has(doi) || queued.has(doi)) continue;
    queued.add(doi);
    queue.push({
      run: async () => {
        // Library works keep their abstract: ask only when the record has none.
        const source = work.libraryId && work.status === "certain" ? await librarySource(invoke, workspaceId, work.libraryId) : null;
        if (source?.abstract?.trim()) return;
        await lookupDoi(workspaceId, doi, "background").catch(() => queued.delete(doi));
      },
    });
  }
  drain();
}

// ── one work as the card reads it ────────────────────────────────────────
/** The work as the card shows it: what the document and the library say, then the lookup's
 *  abstract, summary and links where they say nothing. */
export function metadataOf(work: WorkInfo, source: Source | null | undefined, lookup: ScholarlyMetadata | undefined): ScholarlyMetadata {
  const authors = source?.creators?.length ? source.creators.map(creatorName).filter(Boolean) : work.authorList.length ? work.authorList : lookup?.authors?.length ? lookup.authors : work.authors ? [work.authors] : [];
  const year = source?.year ?? (work.year ? Number.parseInt(work.year, 10) : undefined) ?? lookup?.year;
  const doi = bareDoi(source?.doi ?? work.doi ?? lookup?.doi);
  return {
    ...(lookup ?? {}),
    // "Found in": the lookup's providers; what the library or document says needs no credit.
    source: lookup?.source ?? "",
    sources: lookup ? (lookup.sources?.length ? lookup.sources : [lookup.source]) : [],
    title: source?.title || work.title || lookup?.title || "A work without details",
    authors,
    year: Number.isFinite(year) ? year : undefined,
    journal: source?.containerTitle || work.container || lookup?.journal,
    journalShort: source?.containerShort || lookup?.journalShort,
    doi,
    abstractText: source?.abstract?.trim() || documentAbstract(work) || lookup?.abstractText || work.abstract,
    landingUrl: lookup?.landingUrl ?? (source?.url || work.url || undefined),
    fullTextUrl: lookup?.fullTextUrl ?? source?.oaUrl,
    openAccess: lookup?.openAccess,
    certainty: undefined,
  };
}

/** A work's metadata for the card: at once from the document and library, the lookup by DOI
 *  added when it answers (retried while its provider is rate limited). */
export function useWorkMetadata(invoke: Invoke, workspaceId: string, work: WorkInfo | undefined): { metadata?: ScholarlyMetadata; lookup: RetryingLookup<ScholarlyMetadata>; retry: () => void } {
  const libraryId = work?.status === "certain" ? work.libraryId : undefined;
  const [source, setSource] = useState<{ id: string; value: Source | null }>();
  useEffect(() => {
    if (!libraryId) return;
    let live = true;
    void librarySource(invoke, workspaceId, libraryId).then((value) => live && setSource({ id: libraryId, value }));
    return () => {
      live = false;
    };
  }, [invoke, workspaceId, libraryId]);
  const record = libraryId && source?.id === libraryId ? source.value : undefined;
  const doi = bareDoi(record?.doi ?? work?.doi);
  // Look up only what the library and the document don't say.
  const wants = !!doi && (libraryId ? source?.id === libraryId && !record?.abstract?.trim() : !(work && documentAbstract(work)));
  const [lookup, retry] = useRetryingLookup<ScholarlyMetadata>(wants ? doi! : null, () => lookupDoi(workspaceId, doi!, "foreground"), { channel: "scholarly" });
  if (!work) return { lookup, retry };
  const value = lookup.status === "ready" ? lookup.value : lookedUp(doi);
  return { metadata: metadataOf(work, record, value), lookup, retry };
}
