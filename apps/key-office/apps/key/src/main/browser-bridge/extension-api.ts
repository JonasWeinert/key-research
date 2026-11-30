/** Narrow authenticated API; never accept arbitrary host commands or filesystem paths. */
export interface Clip {
  kind: "page" | "selection" | "pdf" | "image" | "video" | "link";
  url: string; pageUrl: string; title: string; html: string; anchor?: unknown; workspaceId?: string;
}
export interface PreviewInput extends Clip { enrich: boolean }
export interface ExtensionApi {
  save?(clip: Clip & { draft: SaveDraft }): Promise<unknown>;
  preview?(clip: PreviewInput): Promise<unknown>;
  targets?(workspaceId?: string): Promise<unknown>;
  info(): Promise<{ workspace?: { id: string; name: string }; canClip: boolean; canCite: boolean }>;
  pdf?(path: string, url: string, workspaceId?: string, sourceId?: string): Promise<{ id: string; title: string }>;
  clip(clip: Clip): Promise<{ id: string; title: string }>;
  search(query: string, workspaceId?: string): Promise<unknown>;
  bibliography?(existing: string, incoming: string, workspaceId?: string): Promise<{ text: string }>;
  cite(ids: string[], workspaceId?: string): Promise<unknown>;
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
    ...(v.kind === "selection" ? { anchor: v.anchor } : {}), ...(v.workspaceId === undefined ? {} : { workspaceId: text(v.workspaceId, 200, "workspace") }) };
}
export function searchInput(raw: unknown) {
  const v = raw as Record<string, unknown> | null;
  return { query: text(v?.query, 500, "search"), workspaceId: v?.workspaceId === undefined ? undefined : text(v.workspaceId, 200, "workspace") };
}
export function citeInput(raw: unknown) {
  const v = raw as Record<string, unknown> | null;
  if (!Array.isArray(v?.ids) || !v.ids.length || v.ids.length > 100) throw Error("Choose 1 to 100 sources");
  return { ids: [...new Set(v.ids.map(id => text(id, 200, "source ID")))], workspaceId: v?.workspaceId === undefined ? undefined : text(v.workspaceId, 200, "workspace") };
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

export interface SaveDraft { patch: Record<string, string>; authors?: string[]; tags: string[]; note: string; collectionId?: string; updateId?: string; savePdf: boolean }
export function draftInput(raw: unknown): SaveDraft {
  const v = raw as Record<string, unknown> | null;
  if (!v || typeof v !== "object" || Array.isArray(v)) throw Error("Invalid save draft");
  const patch: Record<string, string> = {};
  if (v.patch !== undefined && (!v.patch || typeof v.patch !== "object" || Array.isArray(v.patch))) throw Error("Invalid metadata edits");
  for (const [key, value] of Object.entries((v.patch ?? {}) as Record<string, unknown>)) {
    if (!["itemType","title","containerTitle","date","volume","issue","pages","doi","isbn","issn","pmid","pmcid","arxivId","publisher","abstract","language"].includes(key)) throw Error(`Unknown metadata field: ${key}`);
    patch[key] = text(value, key === "abstract" ? 20000 : 2000, key);
  }
  const list = (value: unknown, label: string, max: number) => {
    if (!Array.isArray(value) || value.length > max) throw Error(`Invalid ${label}`);
    return [...new Set(value.map(v => text(v, 500, label).trim()).filter(Boolean))];
  };
  if (v.savePdf !== undefined && typeof v.savePdf !== "boolean") throw Error("Invalid PDF selection");
  return { patch, ...(v.authors === undefined ? {} : { authors: list(v.authors, "authors", 200) }), tags: v.tags === undefined ? [] : list(v.tags, "tags", 100), note: text(v.note ?? "", 10000, "note"), savePdf: v.savePdf === true,
    ...(v.collectionId === undefined ? {} : { collectionId: text(v.collectionId, 200, "collection") }), ...(v.updateId === undefined ? {} : { updateId: text(v.updateId, 200, "source") }) };
}
