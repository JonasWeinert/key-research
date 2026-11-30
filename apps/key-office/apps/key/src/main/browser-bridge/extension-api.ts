/** Narrow authenticated API; never accept arbitrary host commands or filesystem paths. */
export interface Clip {
  kind: "page" | "selection" | "pdf" | "image" | "video" | "link";
  url: string; pageUrl: string; title: string; html: string; anchor?: unknown; workspaceId?: string;
}
export interface PreviewInput extends Clip { enrich: boolean }
export interface ExtensionApi {
  preview?(clip: PreviewInput): Promise<unknown>;
  info(): Promise<{ workspace?: { id: string; name: string }; canClip: boolean; canCite: boolean }>;
  pdf?(path: string, url: string, workspaceId?: string): Promise<{ id: string; title: string }>;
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
