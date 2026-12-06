/** Narrow authenticated API; never accept arbitrary host commands or filesystem paths. */
export interface Clip {
  kind: "page" | "selection" | "pdf" | "image" | "video" | "link";
  url: string; pageUrl: string; title: string; html: string; anchor?: unknown; workspaceId?: string;
  /** The page's icon candidates (capture.js `iconCandidates`); Rust ranks and fetches them. */
  icons?: IconCandidate[];
}
export interface IconCandidate { url: string; rel: "icon" | "apple-touch-icon" | "mask-icon" | "manifest" | "browser"; sizes?: string; type?: string }
export function iconsInput(raw: unknown): IconCandidate[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw) || raw.length > 32) throw Error("Invalid page icons");
  return raw.map(value => {
    const v = value as Record<string, unknown> | null;
    const rel = text(v?.rel, 20, "icon relation") as IconCandidate["rel"];
    if (!["icon", "apple-touch-icon", "mask-icon", "manifest", "browser"].includes(rel)) throw Error("Invalid icon relation");
    const raw = text(v?.url, 1_400_000, "icon URL");
    const url = /^data:image\/[a-z0-9.+-]+[;,]/i.test(raw) ? raw : web(raw);
    return { url, rel, ...(v?.sizes === undefined ? {} : { sizes: text(v.sizes, 200, "icon sizes") }), ...(v?.type === undefined ? {} : { type: text(v.type, 100, "icon type") }) };
  });
}
export interface PreviewInput extends Clip { enrich: boolean }
import { PAGE_CAPABILITIES, type ContributeInput } from "../../../apps/key-office/apps/key/src/main/plugin-runtime/browser-contributions";
export interface ExtensionApi {
  save?(clip: Clip & { draft: SaveDraft }): Promise<unknown>;
  preview?(clip: PreviewInput): Promise<unknown>;
  targets?(workspaceId?: string): Promise<unknown>;
  /** `theme`: the colours of the plugin theme Key shows (K10), for the add-on's panel. */
  info(): Promise<{ workspace?: { id: string; name: string }; canClip: boolean; canCite: boolean; /** The reading list is on (org.key.reading); absent from older Key: on. */ readingList?: boolean; theme?: { id: string; colors: Partial<Record<"light" | "dark", Record<string, string>>> } }>;
  pdf?(path: string, url: string, workspaceId?: string, sourceId?: string): Promise<{ id: string; title: string }>;
  clip(clip: Clip): Promise<{ id: string; title: string }>;
  search(query: string, workspaceId?: string): Promise<unknown>;
  /** Key's citation finder, opened in Key over the browser (office.citation.pick): the works
   *  picked there, each with its options and its source's details, or `items: null` when closed. */
  pick?(input: PickInput): Promise<unknown>;
  /** The citation at the cursor's works, for the panel to show (PickInput's `at`). */
  cited?(input: PickInput): Promise<unknown>;
  /** The library works with these citation keys, in order (null: none). */
  keySources?(keys: string[], workspaceId?: string): Promise<(string | null)[]>;
  bibliography?(existing: string, incoming: string, workspaceId?: string): Promise<{ text: string }>;
  cite(ids: string[], workspaceId?: string, options?: CitationOptions): Promise<unknown>;
  styles?(workspaceId?: string): Promise<unknown>;
  document?(input: DocumentInput): Promise<unknown>;
  /** A source's full text as the browser captured it: its PDF (a file Key received) or its page. */
  fullText?(input: FullTextInput & { path?: string }): Promise<unknown>;
  /** A video's captions as its page offered them, parsed by Key. */
  transcript?(input: TranscriptInput): Promise<unknown>;
  /** Plugins' declared contributions for a page (K8, browser-bridge/contributions.ts). */
  contributions?(url: string): Promise<unknown>;
  /** A contribution's grant check or run. */
  contribute?(input: ContributeInput): Promise<unknown>;
  /** The entries of a document's own .bib text with the given citation keys, into the library. */
  importBibliography?(input: BibImportInput): Promise<unknown>;
  /** A work by its DOI (a bot-check page whose address names it), looked up and added. */
  addDoi?(input: DoiInput): Promise<unknown>;
}
export interface BibImportInput { text: string; keys: string[]; fileName?: string; workspaceId?: string }
export interface DoiInput { doi: string; url: string; workspaceId?: string; collectionId?: string; tags?: string[] }
/** A document's .bib text (at most 8 MB) and the 1–500 cite keys wanted from it. */
export function bibImportInput(raw: unknown): BibImportInput {
  const v = raw as Record<string, unknown> | null;
  const bib = text(v?.text, 8 * 1024 * 1024, "bibliography");
  if (!bib.trim()) throw Error("The .bib file is empty");
  if (!Array.isArray(v?.keys) || !v.keys.length || v.keys.length > 500) throw Error("Choose 1 to 500 citation keys");
  const keys = [...new Set(v.keys.map(k => { const key = text(k, 200, "citation key").trim(); if (!key || /[\s{},]/.test(key)) throw Error("Invalid citation key"); return key; }))];
  return { text: bib, keys, ...(v?.fileName === undefined ? {} : { fileName: text(v.fileName, 512, "file name") }), ...(v?.workspaceId === undefined ? {} : { workspaceId: text(v.workspaceId, 200, "workspace") }) };
}
/** A DOI as the extension read it from a page address: `10.<registrant>/<suffix>`. */
export function doiInput(raw: unknown): DoiInput {
  const v = raw as Record<string, unknown> | null;
  const doi = text(v?.doi, 300, "DOI").trim();
  if (!/^10\.\d{4,9}\/\S+$/.test(doi)) throw Error("Invalid DOI");
  const tags = v?.tags === undefined ? undefined : Array.isArray(v.tags) && v.tags.length <= 50 ? v.tags.map(t => text(t, 200, "tag")).filter(t => t.trim()) : fail("Invalid tags");
  return { doi, url: web(v?.url), ...(v?.workspaceId === undefined ? {} : { workspaceId: text(v.workspaceId, 200, "workspace") }),
    ...(v?.collectionId === undefined || v.collectionId === "" ? {} : { collectionId: text(v.collectionId, 200, "collection") }), ...(tags?.length ? { tags } : {}) };
}
/** The add-on's request about a plugin contribution; everything else it might send is dropped. */
export function contributeInput(raw: unknown): ContributeInput {
  const v = raw as Record<string, unknown> | null;
  const phase = v?.phase === "run" ? "run" : v?.phase === "grant" ? "grant" : fail("Invalid phase");
  const kind = ["pageAction", "panelSection", "saveField"].includes(v?.kind as string) ? (v!.kind as ContributeInput["kind"]) : fail("Invalid contribution");
  const results: ContributeInput["results"] = {};
  const raw2 = (v?.results ?? {}) as Record<string, unknown>;
  for (const c of PAGE_CAPABILITIES) if (raw2[c] !== undefined && JSON.stringify(raw2[c]).length <= 1024 * 1024) results[c] = raw2[c];
  return {
    phase, kind, pluginId: text(v?.pluginId, 200, "plugin"), id: text(v?.id, 200, "contribution"), url: web(v?.url), results,
    ...(v?.value === undefined ? {} : { value: typeof v.value === "string" ? v.value.slice(0, 4000) : typeof v.value === "boolean" ? v.value : null }),
    ...(v?.sourceId === undefined ? {} : { sourceId: text(v.sourceId, 200, "source") }),
    ...(v?.workspaceId === undefined ? {} : { workspaceId: text(v.workspaceId, 200, "workspace") }),
  };
}
function fail(message: string): never { throw Error(message); }
export interface FullTextInput { sourceId: string; workspaceId?: string; kind: "pdf" | "page"; url: string; html?: string; reason?: string }
/** Why the PDF did not come, as the extension's full-text job says it. */
export const FULL_TEXT_REASONS = ["no-pdf", "refused", "check", "sign-in", "not-pdf", "timeout", "closed", "failed", "off"] as const;
export function fullTextInput(raw: unknown): FullTextInput {
  const v = raw as Record<string, unknown> | null;
  const sourceId = text(v?.sourceId, 200, "source"); if (!sourceId.trim()) throw Error("Invalid source");
  const html = v?.html === undefined ? undefined : text(v.html, 8 * 1024 * 1024, "page HTML");
  if (html !== undefined && Buffer.byteLength(html) > 8 * 1024 * 1024) throw Error("Page HTML exceeds 8 MB");
  const reason = v?.reason === undefined ? undefined : text(v.reason, 40, "reason");
  if (reason !== undefined && !(FULL_TEXT_REASONS as readonly string[]).includes(reason)) throw Error("Invalid reason");
  return { sourceId, kind: "page", url: web(v?.url), ...(html === undefined ? {} : { html }), ...(reason ? { reason } : {}), ...(v?.workspaceId === undefined ? {} : { workspaceId: text(v.workspaceId, 200, "workspace") }) };
}
export interface TranscriptInput { sourceId: string; workspaceId?: string; text: string; format: string; provider: string; language?: string; label?: string; autoGenerated?: boolean; url?: string; via?: "track" | "panel" }
export function transcriptInput(raw: unknown): TranscriptInput {
  const v = raw as Record<string, unknown> | null;
  const sourceId = text(v?.sourceId, 200, "source"); if (!sourceId.trim()) throw Error("Invalid source");
  const body = text(v?.text, 4 * 1024 * 1024, "captions");
  const format = text(v?.format, 20, "caption format");
  if (!["webvtt", "srt", "youtube-json3", "youtube-srv3", "youtube-xml", "ted", "segments"].includes(format)) throw Error("Invalid caption format");
  const provider = text(v?.provider, 20, "caption provider");
  if (!["youtube", "vimeo", "ted", "html5"].includes(provider)) throw Error("Invalid caption provider");
  const language = v?.language === undefined || v.language === "" ? undefined : text(v.language, 40, "caption language");
  if (language && !/^[a-z0-9_-]{1,40}$/i.test(language)) throw Error("Invalid caption language");
  if (v?.autoGenerated !== undefined && typeof v.autoGenerated !== "boolean") throw Error("Invalid auto-generated flag");
  const via = v?.via === undefined ? undefined : text(v.via, 10, "caption origin");
  if (via !== undefined && via !== "track" && via !== "panel") throw Error("Invalid caption origin");
  return { sourceId, text: body, format, provider, ...(language ? { language } : {}), ...(v?.label === undefined || v.label === "" ? {} : { label: text(v.label, 200, "caption label") }),
    ...(v?.autoGenerated === undefined ? {} : { autoGenerated: v.autoGenerated as boolean }), ...(v?.url === undefined ? {} : { url: web(v.url) }), ...(via ? { via: via as "track" | "panel" } : {}),
    ...(v?.workspaceId === undefined ? {} : { workspaceId: text(v.workspaceId, 200, "workspace") }) };
}
function text(value: unknown, max: number, label: string): string {
  if (typeof value !== "string" || value.length > max) throw Error(`Invalid ${label}`);
  return value;
}
export function web(value: unknown) {
  const u = new URL(text(value, 16000, "page URL"));
  if (!["http:", "https:"].includes(u.protocol) || u.username || u.password) throw Error("Use an HTTP or HTTPS URL without credentials");
  return u.href;
}
export function clipInput(raw: unknown): Clip {
  const v = raw as Partial<Clip> | null;
  if (!v || !["page", "selection", "pdf", "image", "video", "link"].includes(v.kind ?? "")) throw Error("Invalid clip type");
  const html = text(v.html, 8 * 1024 * 1024, "page HTML");
  if (Buffer.byteLength(html) > 8 * 1024 * 1024) throw Error("Page HTML exceeds 8 MB");
  if (v.kind === "selection") {
    const a = v.anchor as { version?: number; kind?: string; selectors?: { type?: string; exact?: string; prefix?: string; suffix?: string; start?: number; end?: number }[] } | undefined;
    const q = a?.selectors?.[0], p = a?.selectors?.[1];
    if (a?.version !== 1 || a.kind !== "web" || !Array.isArray(a.selectors) || a.selectors?.length !== 2 || q?.type !== "TextQuoteSelector" || p?.type !== "TextPositionSelector" ||
      !q.exact?.trim() || q.exact.length > 100000 || typeof q.prefix !== "string" || q.prefix.length > 32 || typeof q.suffix !== "string" || q.suffix.length > 32 ||
      !Number.isInteger(p.start) || !Number.isInteger(p.end) || p.start! < 0 || p.end! < p.start! || p.end! - p.start! !== q.exact.length) throw Error("Invalid selection anchor");
  }
  return { kind: v.kind!, url: web(v.url), pageUrl: web(v.pageUrl), title: text(v.title, 300, "page title"), html,
    ...(v.kind === "selection" ? { anchor: v.anchor } : {}), ...(v.icons === undefined ? {} : { icons: iconsInput(v.icons) }), ...(v.workspaceId === undefined ? {} : { workspaceId: text(v.workspaceId, 200, "workspace") }) };
}
export function searchInput(raw: unknown) {
  const v = raw as Record<string, unknown> | null;
  return { query: text(v?.query, 500, "search"), workspaceId: v?.workspaceId === undefined ? undefined : text(v.workspaceId, 200, "workspace") };
}
/** `at`: the citation the cursor is in, to edit in the finder: its LaTeX or Pandoc keys, or
 *  the works of Key's links with their options. */
export interface PickInput { workspaceId?: string; query?: string; at?: { keys?: string[]; items?: CitationItem[] } }
export function pickInput(raw: unknown): PickInput {
  const v = raw as Record<string, unknown> | null;
  const at = v?.at as Record<string, unknown> | undefined | null;
  let edit: PickInput["at"];
  if (at !== undefined && at !== null) {
    if (Array.isArray(at.keys) && at.keys.length) {
      if (at.keys.length > 64) throw Error("A citation can group up to 64 sources");
      edit = { keys: at.keys.map((k) => text(k, 200, "citation key")) };
    } else if (Array.isArray(at.items) && at.items.length) {
      if (at.items.length > 64) throw Error("A citation can group up to 64 sources");
      edit = { items: at.items.map(citationItem) };
    }
  }
  return { ...(v?.workspaceId === undefined ? {} : { workspaceId: text(v.workspaceId, 200, "workspace") }), ...(v?.query === undefined || v.query === "" ? {} : { query: text(v.query, 500, "search") }), ...(edit ? { at: edit } : {}) };
}
function citationItem(raw: unknown): CitationItem {
  const item = raw as Record<string, unknown> | null;
  const id = text(item?.id, 200, "source ID"); if (!id.trim()) throw Error("Invalid source ID");
  const result: CitationItem = { id };
  for (const key of ["locator","label","prefix","suffix"] as const) if (item?.[key] !== undefined) result[key] = text(item[key], key === "label" ? 40 : 500, key);
  if (item?.suppressAuthor !== undefined) { if (typeof item.suppressAuthor !== "boolean") throw Error("Invalid suppress-author option"); result.suppressAuthor = item.suppressAuthor; }
  return result;
}
export interface CitationItem { id: string; locator?: string; label?: string; prefix?: string; suffix?: string; suppressAuthor?: boolean }
export interface CitationOptions { items?: CitationItem[]; style?: string; locale?: string }
export function citeInput(raw: unknown) {
  const v = raw as Record<string, unknown> | null;
  let items: CitationItem[] | undefined;
  if (v?.items !== undefined) {
    if (!Array.isArray(v.items) || !v.items.length || v.items.length > 64) throw Error("Choose 1 to 64 sources");
    items = v.items.map(citationItem);
    if (new Set(items.map(i=>i.id)).size !== items.length) throw Error("Choose each source once per citation group");
  }
  const given = v?.ids ?? items?.map(i=>i.id);
  if (!Array.isArray(given) || !given.length || given.length > 64) throw Error("Choose 1 to 64 sources");
  const ids = [...new Set(given.map(id => { const value=text(id,200,"source ID"); if (!value.trim()) throw Error("Invalid source ID"); return value; }))];
  if (items && JSON.stringify(ids) !== JSON.stringify(items.map(i=>i.id))) throw Error("Citation sources and options must agree in order");
  const style = v?.style === undefined || v.style === "" ? undefined : text(v.style, 500, "citation style");
  const locale = v?.locale === undefined || v.locale === "" ? undefined : text(v.locale, 40, "citation locale");
  if (locale && !/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i.test(locale)) throw Error("Invalid citation locale");
  return { ids, workspaceId: v?.workspaceId === undefined ? undefined : text(v.workspaceId, 200, "workspace"), ...(items ? { items } : {}), ...(style ? { style } : {}), ...(locale ? { locale } : {}) };
}

export function bibliographyInput(raw: unknown) {
  const v = raw as Record<string, unknown> | null;
  return { existing: text(v?.existing, 6 * 1024 * 1024, "bibliography"), incoming: text(v?.incoming, 1024 * 1024, "BibTeX entries"), workspaceId: v?.workspaceId === undefined ? undefined : text(v.workspaceId, 200, "workspace") };
}

export function previewInput(raw: unknown): PreviewInput {
  const value = raw as Record<string, unknown> | null;
  if (value?.enrich !== undefined && typeof value.enrich !== "boolean") throw Error("Invalid registry lookup setting");
  return { ...clipInput(raw), enrich: value?.enrich !== false };
}

export interface SaveDraft { patch: Record<string, string>; authors?: string[]; tags: string[]; note: string; collectionId?: string; updateId?: string; savePdf: boolean; fullText?: boolean; transcript?: boolean; readingList?: boolean }
export function draftInput(raw: unknown): SaveDraft {
  const v = raw as Record<string, unknown> | null;
  if (!v || typeof v !== "object" || Array.isArray(v)) throw Error("Invalid save draft");
  const patch: Record<string, string> = {};
  if (v.patch !== undefined && (!v.patch || typeof v.patch !== "object" || Array.isArray(v.patch))) throw Error("Invalid metadata edits");
  for (const [key, value] of Object.entries((v.patch ?? {}) as Record<string, unknown>)) {
    if (!["itemType","title","containerTitle","date","volume","issue","pages","doi","isbn","issn","pmid","pmcid","arxivId","publisher","abstract","language","edition","series","place","institution","genre","url"].includes(key)) throw Error(`Unknown metadata field: ${key}`);
    patch[key] = text(value, key === "abstract" ? 20000 : 2000, key);
  }
  const list = (value: unknown, label: string, max: number) => {
    if (!Array.isArray(value) || value.length > max) throw Error(`Invalid ${label}`);
    return [...new Set(value.map(v => text(v, 500, label).trim()).filter(Boolean))];
  };
  if (v.savePdf !== undefined && typeof v.savePdf !== "boolean") throw Error("Invalid PDF selection");
  for (const key of ["fullText", "transcript", "readingList"] as const) if (v[key] !== undefined && typeof v[key] !== "boolean") throw Error(`Invalid ${key === "fullText" ? "full-text" : key === "transcript" ? "transcript" : "reading-list"} choice`);
  return { patch, ...(v.authors === undefined ? {} : { authors: list(v.authors, "authors", 200) }), tags: v.tags === undefined ? [] : list(v.tags, "tags", 100), note: text(v.note ?? "", 10000, "note"), savePdf: v.savePdf === true,
    ...(typeof v.fullText === "boolean" ? { fullText: v.fullText } : {}), ...(typeof v.transcript === "boolean" ? { transcript: v.transcript } : {}), ...(v.readingList === true ? { readingList: true } : {}),
    ...(v.collectionId === undefined ? {} : { collectionId: text(v.collectionId, 200, "collection") }), ...(v.updateId === undefined ? {} : { updateId: text(v.updateId, 200, "source") }) };
}

/** A scanned document: citation groups naming sources by Key id or by cite key. */
export interface DocumentItem extends Omit<CitationItem, "id"> { id?: string; key?: string }
export interface DocumentInput { workspaceId?: string; service: "overleaf" | "google-docs" | "editor"; citations: { id: string; text: string; items: DocumentItem[]; href?: string; between?: string }[]; bibliography: string[]; style?: string; locale?: string }
export function documentInput(raw: unknown): DocumentInput {
  const v = raw as Record<string, unknown> | null;
  if (!v || typeof v !== "object") throw Error("Invalid document");
  const service = v.service === "overleaf" || v.service === "google-docs" ? v.service : "editor";
  if (!Array.isArray(v.citations) || v.citations.length > 5000) throw Error("A document can have up to 5000 citations");
  const citations = v.citations.map(raw => {
    const c = raw as Record<string, unknown> | null;
    if (!Array.isArray(c?.items) || !c.items.length || c.items.length > 64) throw Error("Each citation needs 1 to 64 sources");
    const items = c.items.map(raw => {
      const i = raw as Record<string, unknown> | null, item: DocumentItem = {};
      if (i?.id !== undefined) item.id = text(i.id, 200, "source ID");
      if (i?.key !== undefined) item.key = text(i.key, 200, "cite key");
      if (!item.id?.trim() && !item.key?.trim()) throw Error("Each cited item needs a source ID or cite key");
      for (const key of ["locator", "label", "prefix", "suffix"] as const) if (i?.[key] !== undefined) item[key] = text(i[key], key === "label" ? 40 : 500, key);
      if (i?.suppressAuthor === true) item.suppressAuthor = true;
      return item;
    });
    // A linked citation's address and the text since the link before (one link per work: Key
    // joins a group's links back into one citation).
    const href = c?.href === undefined ? undefined : text(c.href, 16000, "citation link");
    const between = typeof c?.between === "string" ? text(c.between, 200, "text between citations") : undefined;
    return { id: text(c?.id, 200, "citation ID"), text: text(c?.text ?? "", 2000, "citation text"), items, ...(href ? { href } : {}), ...(between !== undefined ? { between } : {}) };
  });
  if (!Array.isArray(v.bibliography ?? []) || ((v.bibliography ?? []) as unknown[]).length > 5000) throw Error("Invalid bibliography");
  const bibliography = ((v.bibliography ?? []) as unknown[]).map(e => text(e, 4000, "bibliography entry"));
  const style = v.style === undefined || v.style === "" ? undefined : text(v.style, 500, "citation style");
  const locale = v.locale === undefined || v.locale === "" ? undefined : text(v.locale, 40, "citation locale");
  if (locale && !/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i.test(locale)) throw Error("Invalid citation locale");
  return { service, citations, bibliography, ...(v.workspaceId === undefined ? {} : { workspaceId: text(v.workspaceId, 200, "workspace") }), ...(style ? { style } : {}), ...(locale ? { locale } : {}) };
}
