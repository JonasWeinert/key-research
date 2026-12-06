// Format-independent citation model. The refresh pipeline (session.ts) works against a
// `CitationTarget` — the document's citations and a way to rewrite them — so the same logic can
// serve DOCX today and the shared key-text-model later (notes, LaTeX). `CiteItemRef` is Key's
// note `CiteItem`; the address is the notes' `key://source/<id>?cite=<items>`.
import type { BibliographyUpdate, CitationPiece, CiteData, CiteItemRef, DocCitation, RoundTripInfo } from "@key/office-kit/engine/protocol";

export type { CitationPiece, CiteItemRef, DocCitation };
/** A citation written again: its text, and its pieces (one link per work) or one address. */
export type CitationUpdate = { id: string; text: string; href?: string; pieces?: CitationPiece[] };
export type NotePlacement = 0 | 1 | 2;

/** Key's per-document citation data (style, language, CSL-JSON of the works cited). */
export type CitationData = CiteData;

/** A document holding citations. Every call reaches the document's owner (the host for DOCX). */
export interface CitationTarget {
  /** Changes whenever the document changes; results computed at an older revision are dropped. */
  revision(): number;
  list(): Promise<DocCitation[]>;
  /** Rewrites texts (and optionally addresses) and the bibliography in one undo step
   *  (`merge`: joined to the previous one). */
  apply(updates: CitationUpdate[], bibliography?: BibliographyUpdate, options?: { merge?: boolean }): Promise<void>;
  insert(href: string, text: string, note: NotePlacement): Promise<string>;
  insertBibliography(bibliography: BibliographyUpdate): Promise<void>;
  /** Returns the ids it left as they were (no text to give them), if any. */
  convert(conversions: { id: string; href: string; text: string; pieces?: CitationPiece[] }[]): Promise<string[] | void>;
  /** Moves citations into notes (1 footnote, 2 endnote) or back into the text (0). */
  place(ids: string[], note: NotePlacement): Promise<void>;
  select(id: string): Promise<void>;
  remove(id: string, options?: { merge?: boolean }): Promise<void>;
  /** The citation at the caret, when the target can tell. */
  at(): Promise<DocCitation | null>;
  getData(): Promise<CitationData | null>;
  setData(data: CitationData): Promise<void>;
  /** Text around the selection, for the finder's header. */
  context?(): Promise<{ before: string; after: string }>;
  /** Round-trip mode off: the document saves its citations as Key's (DOCX). */
  useKeyFormat?(): Promise<void>;
  /** The document's citation format (DOCX): Key's links, or Zotero's or EndNote's fields, which
   *  the citations already there are converted to on save. Answers the round-trip state now. */
  setFormat?(format: CitationFormat): Promise<{ changed: boolean; roundTrip?: RoundTripInfo }>;
}

/** A document's citation format: Key's (one link per work), Zotero's or EndNote's. */
export type CitationFormat = "key" | "zotero" | "endnote";

export const SOURCE_HREF_PREFIX = "key://source/";
export const PLACEHOLDER = "(…)";
export const LOCATOR_LABELS = ["page", "chapter", "section", "paragraph", "figure", "table", "line", "volume", "note"] as const;

const encode = (text: string) => encodeURIComponent(text).replace(/[()'!*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** Only what is set, so plain citations stay short (as notes write them). */
export function compactItem(item: CiteItemRef): CiteItemRef {
  const out: CiteItemRef = { id: item.id };
  for (const key of ["locator", "label", "prefix", "suffix"] as const) {
    const value = item[key]?.trim();
    if (value && !(key === "label" && value === "page")) out[key] = value;
  }
  if (item.suppressAuthor) out.suppressAuthor = true;
  if (item.authorOnly) out.authorOnly = true;
  if (item.narrative) out.narrative = true;
  return out;
}

/** The address notes use for a citation of these works (fallback when a provider has none). */
export function citeHref(items: CiteItemRef[]): string {
  const list = items.filter((i) => i.id).map(compactItem);
  if (!list.length) throw Error("A citation needs a source");
  return `${SOURCE_HREF_PREFIX}${encodeURIComponent(list[0].id)}?cite=${encode(JSON.stringify(list))}`;
}

/** The works a citation address's `cite` parameter names; null without one (a plain source
 *  link). Every writing surface reads citations with this: notes, documents and decks. */
export function citeParamItems(href: string | null | undefined): CiteItemRef[] | null {
  const query = href?.split("#")[0].split("?")[1];
  const raw = query?.split("&").find((p) => p.startsWith("cite="))?.slice(5);
  if (!raw) return null;
  try {
    const items = JSON.parse(decodeURIComponent(raw)) as CiteItemRef[];
    const valid = Array.isArray(items) ? items.filter((i) => i && typeof i.id === "string" && i.id) : [];
    return valid.length ? valid : null;
  } catch {
    return null;
  }
}

/** Recognise the public wire envelope without treating arbitrary web links as sources.
 * Full metadata validation and URL construction belong to the Rust host. The host may be
 * configured by another Key installation, so recognition is independent of this app's host. */
export function publicCitationSource(href: string | null | undefined): string | null {
  if (!href || href.length > 16000) return null;
  try {
    const u = new URL(href);
    if (u.protocol !== "https:" || u.username || u.password || !/^\/r\/[^/]+$/.test(u.pathname)) return null;
    for (const key of ["k", "w", "m"]) if (u.searchParams.getAll(key).length !== 1 || !u.searchParams.get(key)) return null;
    if (!/^[A-Za-z0-9_-]{1,2048}$/.test(u.searchParams.get("m")!)) return null;
    const publicId = decodeURIComponent(u.pathname.slice(3));
    if (!(publicId === "-" || /^(doi|isbn|arxiv|pmid|pmcid|url):.+$/s.test(publicId))) return null;
    const cited = citeParamItems(href);
    // One link per work: `n` names the works it stands for, its source the first (default 0).
    const own = linkWorks(href);
    if (u.searchParams.getAll("cite").length > 1 || (u.searchParams.has("cite") && !cited) || own === null || (cited && cited[own[0]]?.id !== u.searchParams.get("k"))) return null;
    if (cited && (cited.length > 64 || cited.some(item =>
      (["locator", "label", "prefix", "suffix"] as const).some(key => item[key] != null && typeof item[key] !== "string") ||
      (["suppressAuthor", "authorOnly", "narrative"] as const).some(key => item[key] != null && typeof item[key] !== "boolean")))) return null;
    return u.searchParams.get("k");
  } catch { return null; }
}

/** The works a per-work link stands for (`n=0,2`; default the first); null when malformed. */
export function linkWorks(href: string): number[] | null {
  const query = href.split("#")[0].split("?")[1] ?? "";
  const all = query.split("&").filter((p) => p.startsWith("n="));
  if (!all.length) return [0];
  if (all.length > 1) return null;
  const out = decodeURIComponent(all[0].slice(2)).split(",").map((s) => (/^\d{1,2}$/.test(s) ? Number(s) : NaN));
  return out.some((n) => Number.isNaN(n)) ? null : out;
}

/** The group id a citation link carries (one link per work), if any. */
export function linkGroup(href: string | null | undefined): string | undefined {
  const query = (href ?? "").split("#")[0].split("?")[1] ?? "";
  const all = query.split("&").filter((p) => p.startsWith("g="));
  const g = all.length === 1 ? decodeURIComponent(all[0].slice(2)) : "";
  return /^[A-Za-z0-9_-]{1,64}$/.test(g) ? g : undefined;
}

/** The works a Key citation address names (its `cite` parameter, or the source and page). */
export function parseCiteHref(href: string | null | undefined): CiteItemRef[] | null {
  const publicId = publicCitationSource(href);
  if (publicId) return citeParamItems(href) ?? [{ id: publicId }];
  if (!href?.startsWith(SOURCE_HREF_PREFIX)) return null;
  const cited = citeParamItems(href);
  if (cited) return cited;
  const [path, query = ""] = href.split("#")[0].split("?");
  const params = query.split("&");
  const id = decodeURIComponent(path.slice(SOURCE_HREF_PREFIX.length));
  if (!id) return null;
  const page = params.find((p) => p.startsWith("page="))?.slice(5);
  return [{ id, ...(page && Number(page) >= 0 ? { locator: String(Number(page) + 1) } : {}) }];
}

/** A Key citation's works: what the provider parses, else what the host found. */
export function itemsOf(citation: DocCitation, parse?: (href: string) => CiteItemRef[] | null): CiteItemRef[] {
  if (citation.kind !== "key") return citation.items ?? [];
  // One link per work: the host read the citation from all its links (a deleted work's link gone).
  if (citation.group && citation.items?.length) return citation.items;
  const parsed = citation.href ? (parse?.(citation.href) ?? parseCiteHref(citation.href)) : null;
  return parsed ?? citation.items ?? [];
}

/** Every work cited, in order of first mention. */
export function citedIds(citations: { items: CiteItemRef[] }[]): string[] {
  const ids: string[] = [];
  for (const c of citations) for (const i of c.items) if (i.id && !ids.includes(i.id)) ids.push(i.id);
  return ids;
}

/** "Narang 2021 p. 12" → query "Narang 2021", locator 12 (the `@` menu, like notes' “p. 12”). */
export function splitLocator(query: string): { query: string; locator?: string; label?: string } {
  const m = /^(.*?)[\s,]+(p{1,2}\.?|pages?|ch\.?|chapter|§|sec\.?|section)\s*(\d[\w–-]*)\s*$/i.exec(query);
  if (!m) return { query: query.trim() };
  const word = m[2].toLowerCase();
  const label = word.startsWith("ch") ? "chapter" : word === "§" || word.startsWith("sec") ? "section" : undefined;
  return { query: m[1].trim(), locator: m[3], ...(label ? { label } : {}) };
}

/** Citation texts can be compared without a host's whitespace differences. */
export const sameText = (a: string, b: string) => a.replace(/\s+/g, " ").trim() === b.replace(/\s+/g, " ").trim();

export const FOREIGN_NAMES: Record<Exclude<DocCitation["kind"], "key">, string> = {
  zotero: "Zotero",
  mendeley: "Mendeley",
  endnote: "EndNote",
  citavi: "Citavi",
  word: "Word",
  other: "Other",
};

/** "12 Zotero citations and 3 Mendeley citations". */
export function describeForeign(citations: DocCitation[]): string {
  const counts = new Map<string, number>();
  for (const c of citations) if (c.kind !== "key") counts.set(FOREIGN_NAMES[c.kind], (counts.get(FOREIGN_NAMES[c.kind]) ?? 0) + 1);
  const parts = [...counts].map(([name, n]) => `${n} ${name} citation${n === 1 ? "" : "s"}`);
  return parts.length <= 1 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/** The id a CSL-JSON item carries. */
export const cslId = (item: unknown): string | undefined => {
  const id = (item as { id?: unknown } | null)?.id;
  return typeof id === "string" ? id : typeof id === "number" ? String(id) : undefined;
};

/** How many citations cite each work, in order of first mention (the finder's “Cited in this document”). */
export function citedCounts(citations: { items: CiteItemRef[] }[]): { id: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const c of citations) for (const id of new Set(c.items.map((i) => i.id))) counts.set(id, (counts.get(id) ?? 0) + 1);
  return [...counts].map(([id, count]) => ({ id, count }));
}

/** "p. 12", "ch. 3", "§ 4" for a work's locator. */
export function locatorLabel(item: CiteItemRef): string {
  if (!item.locator) return "";
  const short: Record<string, string> = { page: "p.", chapter: "ch.", section: "§", paragraph: "para.", figure: "fig.", table: "tbl.", line: "l.", volume: "vol.", note: "n." };
  return `${short[item.label ?? "page"] ?? item.label} ${item.locator}`;
}

/** Same works, locators, prefixes… (order matters). */
export function sameItems(a: CiteItemRef[], b: CiteItemRef[]): boolean {
  return JSON.stringify(a.map(compactItem)) === JSON.stringify(b.map(compactItem));
}

// ── Origins and works the document carries ──────────────────────────────

export type Origin = DocCitation["kind"];
/** The order origins are listed in (the Citations pane's chips). */
export const ORIGINS: Origin[] = ["key", "zotero", "mendeley", "endnote", "citavi", "word", "other"];

/** "Zotero", "Key", or the manager an "other" citation names ("RefWorks"). */
export function originName(c: { kind: Origin; manager?: string }): string {
  if (c.kind === "key") return "Key";
  if (c.kind === "other") return c.manager || "Other";
  return FOREIGN_NAMES[c.kind];
}

/** A document-only work: a Key citation of a work that isn't in the library (its CSL-JSON is in
 *  the document's citation data). */
export const DOC_PREFIX = "doc:";
export const isDocId = (id: string | undefined): boolean => !!id?.startsWith(DOC_PREFIX);

type CslName = { family?: string; literal?: string; given?: string };
type Csl = { id?: unknown; title?: unknown; DOI?: unknown; author?: CslName[]; editor?: CslName[]; translator?: CslName[]; issued?: { "date-parts"?: unknown[][]; literal?: string } };

/** The names a style would cite the work by: its authors, else (as CSL substitutes) its editors,
 *  else its translators — an edited volume is "Halperin & Hoppe", not nameless. */
function creators(item: unknown): CslName[] {
  const csl = item as Csl | null;
  for (const list of [csl?.author, csl?.editor, csl?.translator]) if (list?.length) return list;
  return [];
}

const norm = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/<[^>]+>/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

export function cslYear(item: unknown): string | undefined {
  const d = (item as Csl | null)?.issued;
  const y = d?.["date-parts"]?.[0]?.[0];
  if (typeof y === "number" || (typeof y === "string" && y)) return String(y);
  return /\b(\d{4})\b/.exec(d?.literal ?? "")?.[1];
}
export function cslFirstAuthor(item: unknown): string {
  const a = creators(item)[0];
  return a?.family ?? a?.literal?.split(",")[0]?.trim() ?? "";
}

/** What makes two CSL-JSON items the same work across managers: the DOI, else title, first
 *  author and year. Null without a title or DOI. */
export function workIdentity(item: unknown): string | null {
  const csl = item as Csl | null;
  if (!csl) return null;
  const doi = typeof csl.DOI === "string" ? csl.DOI.trim().toLowerCase().replace(/^https?:\/\/(dx\.)?doi\.org\//, "") : "";
  if (doi) return `doi:${doi}`;
  const title = typeof csl.title === "string" ? norm(csl.title) : "";
  if (!title) return null;
  return `t:${title}|${norm(cslFirstAuthor(csl))}|${cslYear(csl) ?? ""}`;
}

/** FNV-1a, base 36. */
function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  let g = 0x01000193;
  for (let i = text.length - 1; i >= 0; i--) {
    g ^= text.charCodeAt(i);
    g = Math.imul(g, 0x811c9dc5);
  }
  return (h >>> 0).toString(36) + (g >>> 0).toString(36);
}

/** The document-only id for a work: the same work gets the same id wherever it is cited. */
export function docIdFor(item: unknown): string {
  return `${DOC_PREFIX}${hash(workIdentity(item) ?? JSON.stringify(item))}`;
}

/** "Doe & Lee", "Doe et al." from CSL-JSON. */
export function cslAuthors(item: unknown): string {
  const a = creators(item);
  // EndNote and Word write names as one literal "Family, Given".
  const name = (x: { family?: string; literal?: string }) => x.family ?? x.literal?.split(",")[0]?.trim() ?? "";
  if (a.length > 2) return `${name(a[0])} et al.`;
  return a.map(name).filter(Boolean).join(" & ");
}
export function cslTitle(item: unknown): string {
  const t = (item as Csl | null)?.title;
  return typeof t === "string" ? t.replace(/<[^>]+>/g, "") : "";
}

/** "Doe 2020 — Title" from CSL-JSON. */
export function describeCsl(item: unknown): string | null {
  const title = cslTitle(item);
  if (!title) return null;
  const head = [cslAuthors(item), cslYear(item)].filter(Boolean).join(" ");
  return head ? `${head} — ${title}` : title;
}
