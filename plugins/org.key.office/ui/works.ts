// Works a document carries (CSL-JSON from another manager's citations, or the document's own
// citation data) and the library: which library source each one is (`matchWorks`: certain by
// identifier, Key id or the Zotero item Key synced; likely by title, first author and year),
// and adding them to the library or the Inbox without duplicating what is there
// (`addWorks`). The store's matcher decides (key-store matching.rs, `store_match_identifiers`).
// Works only the document has are cited by "doc:" ids; they are never library works.
import type { LibraryMatch } from "@key/docx-ui";
import { libraryAction } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
import { citationsFinder } from "../../../apps/key-office/apps/key/src/renderer/contributions/citations";
import type { InboxWork } from "../../../apps/key-office/apps/key/src/renderer/inbox-save";
import type { SourceCandidate } from "../../../apps/key-office/apps/key/src/renderer/source-move";
import { candidateFromCsl, chooseCollections, moveSource } from "./deps";
import { damagedText, lookedUp } from "./work-details";
import type { AddWork } from "../../../apps/key-office/apps/key/src/renderer/add-from-source";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { toast } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import { libraryChanged, onLibraryChanged } from "../../../apps/key-office/apps/key/src/renderer/library-nav";

/** A work only the document has (its CSL-JSON is in the document's citation data). */
export const isDocumentWork = (id: string | undefined | null) => !!id?.startsWith("doc:");

type Csl = Record<string, unknown>;
const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : typeof value === "number" ? String(value) : undefined);
const first = (value: unknown) => (Array.isArray(value) ? text(value[0]) : text(value));

function yearOf(item: Csl) {
  const issued = item.issued as { "date-parts"?: unknown[][]; raw?: string; literal?: string } | string | undefined;
  const part = typeof issued === "object" ? issued?.["date-parts"]?.[0]?.[0] : undefined;
  const raw = typeof issued === "string" ? issued : typeof issued === "object" ? (issued?.raw ?? issued?.literal) : undefined;
  const year = Number(part ?? /\b(1[5-9]|20)\d\d\b/.exec(raw ?? "")?.[0]);
  return Number.isFinite(year) && year > 0 ? year : undefined;
}

type Name = { family?: string; given?: string; literal?: string };
const names = (item: Csl) => (Array.isArray(item.author) ? (item.author as Name[]) : Array.isArray(item.editor) ? (item.editor as Name[]) : []);

/** The Zotero item a CSL item comes from: Zotero puts its URI in `uris` (citation items) or `uri`. */
export function zoteroUri(item: Csl): string | undefined {
  const candidates = [...(Array.isArray(item.uris) ? item.uris : []), item.uri, item.id].map(text);
  return candidates.find((u) => !!u && /zotero\.org\/(?:users|groups)\/[^/]+\/items\/[A-Z0-9]{8}\b/.test(u));
}

/** What the store's matcher is asked for one CSL item. */
export function matchQuery(item: Csl, key: string) {
  const author = names(item)[0];
  const id = text(item.id);
  return {
    key,
    doi: text(item.DOI ?? item.doi),
    url: text(item.URL ?? item.url),
    pmid: text(item.PMID),
    pmcid: text(item.PMCID),
    isbn: first(item.ISBN),
    title: text(item.title),
    year: yearOf(item),
    firstAuthor: text(author?.family ?? author?.literal),
    // A Key id (a document written in Key); a Zotero URI is matched as the Zotero item.
    id: id && !id.includes("/") && !isDocumentWork(id) ? id : undefined,
    zotero: zoteroUri(item),
  };
}

type Hit = { key: string; sourceId: string; title: string; kind: string; certain: boolean };
const REASON: Record<string, string> = {
  id: "Same work in Key",
  zotero: "Synced from Zotero",
  doi: "Same DOI",
  pmid: "Same PMID",
  pmcid: "Same PMCID",
  isbn: "Same ISBN",
  arxiv: "Same arXiv id",
  openalex: "Same OpenAlex work",
  url: "Same link",
  title: "Title, author and year agree",
};

// Answers per workspace and work, until the library changes.
const matches = new Map<string, Map<string, LibraryMatch>>();
let watching = false;
function cacheFor(workspaceId: string) {
  if (!watching && typeof window !== "undefined") {
    watching = true;
    onLibraryChanged(() => matches.clear());
  }
  let cache = matches.get(workspaceId);
  if (!cache) matches.set(workspaceId, (cache = new Map()));
  return cache;
}

/** Whether each work is in the library, by index: one store call for those not asked before. */
export async function matchWorks(invoke: Invoke, workspaceId: string, items: unknown[]): Promise<LibraryMatch[]> {
  const cache = cacheFor(workspaceId);
  const keys = items.map((item) => JSON.stringify(item ?? null));
  const open = [...new Set(keys.filter((key) => !cache.has(key)))];
  if (open.length) {
    const queries = open.map((key, i) => matchQuery((JSON.parse(key) ?? {}) as Csl, String(i)));
    const hits = await invoke<Hit[]>("store_match_identifiers", { works: queries }, workspaceId);
    const works = new Map((await (citationsFinder()?.describeWorks(invoke, workspaceId, hits.map((h) => h.sourceId)) ?? Promise.resolve([])).catch(() => [])).map((w) => [w.id, w]));
    const found = new Map(hits.map((h) => [Number(h.key), h]));
    open.forEach((key, i) => {
      const hit = found.get(i);
      if (!hit) return cache.set(key, { status: "none" });
      const work = works.get(hit.sourceId);
      const who = [work?.authors, work?.year].filter(Boolean).join(" ");
      const title = work?.title ?? hit.title;
      cache.set(key, {
        status: hit.certain ? "certain" : "likely",
        id: hit.sourceId,
        reason: REASON[hit.kind] ?? "In your library",
        label: who && title ? `${who} — ${title}` : title || who,
      });
    });
  }
  return keys.map((key) => cache.get(key) ?? { status: "none" });
}

/** A CSL item as the Inbox keeps a work. */
export function inboxWork(item: Csl): InboxWork {
  const author = names(item).map((n) => n.literal ?? [n.given, n.family].filter(Boolean).join(" ")).filter(Boolean);
  return {
    title: text(item.title) ?? null,
    authors: author,
    year: yearOf(item) ?? null,
    venue: text(item["container-title"]) ?? null,
    abstract: text(item.abstract) ?? null,
    doi: text(item.DOI) ?? null,
    ids: { pmid: text(item.PMID) ?? null },
    landingUrl: text(item.URL) ?? null,
  };
}

/** A CSL item as the source move takes it: the item itself (abstract, DOI, URL, container,
 *  date, pages, language, keywords, ORCIDs), with the abstract and PDF link the Citations pane
 *  looked up when the document has none (or one that lost its typography). */
export function cslCandidate(item: Csl): SourceCandidate {
  const found = lookedUp(text(item.DOI ?? item.doi));
  const own = text(item.abstract);
  const abstract = found?.abstractText && (!own || damagedText(own)) ? found.abstractText : undefined;
  const pdf = found?.fullTextUrl;
  return candidateFromCsl(item, { ...(abstract ? { abstract } : {}), ...(pdf ? { attachments: [{ kind: "pdf" as const, url: pdf }] } : {}) });
}

/** Adds works to the library (or keeps them in the Inbox for review) through the source move:
 *  a work the library has is not added again, its source is filled in from what the document
 *  knows (and its id comes back). Ids by index; null where there is none (a work in the Inbox
 *  is not a library work yet, or adding failed). */
export async function addWorks(invoke: Invoke, workspaceId: string, items: unknown[], to: "library" | "inbox"): Promise<(string | null)[]> {
  if (!items.length) return [];
  const known = await matchWorks(invoke, workspaceId, items).catch(() => items.map((): LibraryMatch => ({ status: "none" })));
  const ids: (string | null)[] = known.map((m) => (m.status === "certain" && m.id ? m.id : null));
  const fresh = items.map((_, i) => i).filter((i) => !ids[i]);
  let where: { collections: string[]; names: string[] } | null = { collections: [], names: [] };
  // As the readers add a cited work: which collections (asked unless the workspace says not to).
  if (to === "library" && fresh.length)
    where = await chooseCollections(invoke, { workspaceId, sourceId: null }, describeForChooser(fresh.map((i) => (items[i] ?? {}) as Csl))).catch(() => ({ collections: [], names: [] }));
  if (!where) return ids;
  const origin = { kind: "citation-panel", label: "a document's citations" };
  let saved = 0;
  // One at a time: the same work twice in the document is the first one's source.
  for (let i = 0; i < items.length; i++) {
    const item = (items[i] ?? {}) as Csl;
    const out = await moveSource(workspaceId, cslCandidate(item), origin, {
      to,
      collections: ids[i] ? [] : where.collections,
      // A work the matcher knows (a Zotero item Key synced, a Key id) is reconciled into that source.
      match: ids[i] ?? "auto",
    }).catch(() => null);
    if (out?.state === "library" && out.sourceId) ids[i] = out.sourceId;
    else if (out?.state === "inbox" && !out.existed) saved++;
  }
  if (saved) toast(saved === 1 ? "Saved to your Inbox" : `Saved ${saved} works to your Inbox`);
  return ids;
}

/** What the collection chooser says it adds: the work, or how many. */
function describeForChooser(items: Csl[]): AddWork {
  if (items.length !== 1) return { title: `${items.length} works cited in this document` };
  const item = items[0];
  const people = names(item).map((n) => n.literal ?? [n.given, n.family].filter(Boolean).join(" ")).filter(Boolean);
  return { title: text(item.title) ?? null, doi: text(item.DOI) ?? null, year: yearOf(item) ?? null, authors: people, byline: people.slice(0, 3).join(", ") || null, container: text(item["container-title"]) ?? null };
}

type PreviewRow = { duplicate?: { sourceId: string; kind: "exact" | "possible" } | null };

/** Works embedded in another manager's citations (Zotero, Mendeley) join the library, the same
 *  work once: a work the library has (by DOI and the library's other exact matches) is that
 *  source. Answers each item's source id, by index. */
export async function importEmbedded(invoke: Invoke, workspaceId: string, items: unknown[]): Promise<(string | null)[]> {
  if (!items.length) return [];
  const text = JSON.stringify(items);
  const preview = (await libraryAction("library.bibliography.preview", { workspaceId, text, fileName: "citations.json", format: "csl-json" })) as { rows: PreviewRow[] };
  const ids: (string | null)[] = items.map(() => null);
  const fresh: number[] = [];
  preview.rows.forEach((row, i) => {
    const match = row.duplicate;
    if (match?.kind === "exact" && !match.sourceId.startsWith("#")) ids[i] = match.sourceId;
    else if (!(match?.kind === "exact" && match.sourceId.startsWith("#"))) fresh.push(i);
  });
  if (fresh.length) {
    const report = (await libraryAction("library.bibliography.import", { workspaceId, text: JSON.stringify(fresh.map((i) => items[i])), fileName: "Citations in a document", format: "csl-json", options: { duplicates: "skip" } })) as { createdIds: string[] };
    if (report.createdIds.length === fresh.length) fresh.forEach((i, n) => (ids[i] = report.createdIds[n]));
  }
  // The same work twice in the document: the later one is the earlier one's source.
  preview.rows.forEach((row, i) => {
    const earlier = row.duplicate?.kind === "exact" && row.duplicate.sourceId.startsWith("#") ? Number(row.duplicate.sourceId.slice(1)) : NaN;
    if (Number.isInteger(earlier)) ids[i] = ids[earlier] ?? null;
  });
  if (fresh.length) libraryChanged();
  return ids;
}

