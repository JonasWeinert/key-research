// The library side of the readers' "Add to library" (see @key-reader/pdfjs/library-works): the
// library host's identifier matcher (`store_match_identifiers`, a title alone is "possibly in
// library"), and the add through the shared collection chooser (add-from-source.tsx) with the
// source being read as the origin. Without a chooser, the work goes in as a search result's
// Add does, with the DOI's OpenAlex record when there is one, into the source's collections.
// "Add to Inbox" keeps a cited work for later (`inbox_save`), saying which source it was in.
import { LibraryWorks, type CitedWork, type LibraryMatch } from "@key-reader/pdfjs/library-works";
import type { WebResult } from "../../org.key.web/ui/web-hits";
import type { AddWork } from "./add-from-source";
import { libraryAction } from "../../../apps/key-office/apps/key/src/renderer/actions-library";

type Invoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>;

const bareDoi = (doi?: string) => doi?.trim().toLowerCase().replace(/^(https?:\/\/(dx\.)?doi\.org\/|doi:)/, "") || undefined;
const yearOf = (year: CitedWork["year"]) => {
  const n = typeof year === "number" ? year : Number.parseInt(String(year ?? ""), 10);
  return Number.isFinite(n) ? n : undefined;
};

/** The work as a web result, for when no catalogue has a fuller record. */
export function webResultOf(work: CitedWork): WebResult {
  const doi = bareDoi(work.doi);
  return {
    provider: "reader",
    providerId: doi ?? work.url ?? work.title,
    title: work.title.trim(),
    authors: work.authors ?? [],
    year: yearOf(work.year),
    venue: work.venue,
    doi,
    ids: {},
    landingUrl: work.url ?? (doi ? `https://doi.org/${doi}` : undefined),
    abstract: work.abstract,
    pdfUrl: work.pdfUrl,
  };
}

/** The work as the collection chooser adds it. */
export function addWorkOf(work: CitedWork): AddWork {
  const doi = bareDoi(work.doi);
  return {
    title: work.title.trim(),
    doi: doi ?? null,
    year: yearOf(work.year) ?? null,
    url: work.url ?? null,
    authors: work.authors ?? [],
    byline: work.authors?.slice(0, 3).join(", ") || null,
    container: work.venue ?? null,
    abstract: work.abstract ?? null,
    pdfUrl: work.pdfUrl ?? null,
    from: { kind: "reader", label: "a cited work" },
  };
}

export function readerLibraryWorks({
  invoke,
  workspaceId,
  open,
  collections,
  addFrom,
  origin,
}: {
  invoke: Invoke;
  /** The reader's workspace, for the Inbox's typed actions; a reader without one keeps `invoke`. */
  workspaceId?: string;
  open: (sourceId: string) => void;
  /** The collections of the source being read: a work added from it goes there too. */
  collections: () => Promise<string[]>;
  /** Adds through the collection chooser (null: cancelled). */
  addFrom?: (work: AddWork) => Promise<{ id: string } | null>;
  /** The source being read, which a work saved to the Inbox is noted as found in. */
  origin?: () => Promise<{ sourceId?: string | null; kind?: string } | null>;
}) {
  const inboxWork = (work: CitedWork) => {
    const result = webResultOf(work);
    return { ...result, landingUrl: work.url ?? null };
  };
  const inboxSave = (args: { work: object; origin: object }) =>
    workspaceId ? libraryAction("library.inbox.save", { workspaceId, ...args }) : invoke<{ state: "inbox" | "library" }>("inbox_save", args);
  const inboxState = (works: object[]) => (workspaceId ? libraryAction("library.inbox.state", { workspaceId, works }) : invoke<{ state: string }[]>("inbox_state", { works }));
  return new LibraryWorks({
    match: async (works) => {
      const hits = await invoke<{ key: string; sourceId: string; certain: boolean }[]>("store_match_identifiers", {
        works: works.map((w) => ({ key: w.key, doi: bareDoi(w.doi), url: w.url, title: w.title, year: yearOf(w.year), firstAuthor: w.authors?.[0] })),
      });
      return Object.fromEntries((hits ?? []).map((h) => [h.key, { sourceId: h.sourceId, certain: h.certain } satisfies LibraryMatch]));
    },
    add: async (work) => {
      if (addFrom) {
        const source = await addFrom(addWorkOf(work));
        return source ? { sourceId: source.id } : null;
      }
      const into = await collections().catch(() => [] as string[]);
      // The source move (web_add_to_library → source_ingest): the card's record goes in whole, a
      // source the library has is filled in from it, and the DOI's OpenAlex record fills the rest.
      const from = await origin?.().catch(() => null);
      const { source, existed } = await invoke<{ source: { id: string }; existed: boolean }>("web_add_to_library", {
        work: webResultOf(work),
        collectionId: into[0] ?? null,
        lookup: true,
        origin: { kind: from?.kind ?? "reader", label: "a cited work", sourceId: from?.sourceId ?? null },
      });
      if (!existed)
        for (const collectionId of into.slice(1))
          await invoke("store_membership", { collectionId, ids: [source.id] }).catch(() => undefined);
      return { sourceId: source.id, existed };
    },
    open,
    saveToInbox: async (work) => {
      const from = await origin?.().catch(() => null);
      const source = from?.sourceId ? await invoke<{ title?: string } | null>("store_source", { id: from.sourceId }).catch(() => null) : null;
      const out = await inboxSave({
        work: inboxWork(work),
        origin: { kind: from?.kind ?? "reader", label: source?.title || "a source you were reading", sourceId: from?.sourceId ?? null },
      });
      window.dispatchEvent(new Event("key:feeds-changed"));
      return out.state as "inbox" | "library";
    },
    inInbox: async (works) => {
      const states = await inboxState(works.map(inboxWork));
      return works.filter((_, i) => states[i]?.state === "inbox").map((w) => w.key);
    },
  });
}
