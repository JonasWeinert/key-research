// What Key's store matcher (key-store matching.rs, `store_match_identifiers`) is asked for one
// CSL item: its identifiers, title, first author and year, its Key id or the Zotero item it comes
// from. Plain code with no app imports: the UI (works.ts) and the main process's
// office.citation.match both use it.
/** A work only the document has (its CSL-JSON is in the document's citation data). */
export const isDocumentWork = (id: string | undefined | null) => !!id?.startsWith("doc:");
export type Csl = Record<string, unknown>;
export const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : typeof value === "number" ? String(value) : undefined);
const first = (value: unknown) => (Array.isArray(value) ? text(value[0]) : text(value));

export function yearOf(item: Csl) {
  const issued = item.issued as { "date-parts"?: unknown[][]; raw?: string; literal?: string } | string | undefined;
  const part = typeof issued === "object" ? issued?.["date-parts"]?.[0]?.[0] : undefined;
  const raw = typeof issued === "string" ? issued : typeof issued === "object" ? (issued?.raw ?? issued?.literal) : undefined;
  const year = Number(part ?? /\b(1[5-9]|20)\d\d\b/.exec(raw ?? "")?.[0]);
  return Number.isFinite(year) && year > 0 ? year : undefined;
}

type Name = { family?: string; given?: string; literal?: string };
export const names = (item: Csl) => (Array.isArray(item.author) ? (item.author as Name[]) : Array.isArray(item.editor) ? (item.editor as Name[]) : []);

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

