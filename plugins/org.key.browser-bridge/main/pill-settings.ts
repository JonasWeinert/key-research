// The extension's floating button settings, mirrored in Key (Settings › Library access): one
// copy the bridge keeps beside the paired browsers. The extension sends its copy when it
// changes there and takes Key's when Key's is newer (`changedAt`); a change made in Key is
// told to every connected browser over its job channel. The shapes and defaults are the
// extension's own (extensions/key-browser/src/model.js `K.settings`, `K.sitePattern`).

export const PILL_CATEGORIES = ["academic", "preprint", "book", "video", "news", "editors"] as const;
export type PillCategory = (typeof PILL_CATEGORIES)[number];
export interface PillSettings {
  enabled: boolean;
  categories: Record<PillCategory, boolean>;
  /** Sites it always shows on; `block` wins over everything. */
  allow: string[];
  block: string[];
}
export interface PillState {
  settings: PillSettings;
  /** When it last changed, in the browser or in Key (ms); 0 when neither has said yet. */
  changedAt: number;
}

/** A site pattern: "nature.com" (and its subdomains), "*.ac.uk", or a host with a path
 * prefix ("example.org/journals"). Lower case, no scheme; "" when it names no site. */
export function sitePattern(raw: unknown): string {
  const value = String(raw ?? "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/+$/, "");
  if (!value || value.length > 200) return "";
  const [host, ...path] = value.split("/");
  if (!/^(\*\.)?([a-z0-9-]+\.)*[a-z0-9-]+$/.test(host) || (!host.includes(".") && host !== "localhost")) return "";
  return [host, ...path].join("/");
}

/** Settings as the extension reads them: unknown fields dropped, defaults filled in. */
export function pillSettings(raw: unknown): PillSettings {
  const value = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const given = (value.categories && typeof value.categories === "object" ? value.categories : {}) as Record<string, unknown>;
  const categories = Object.fromEntries(PILL_CATEGORIES.map((c) => [c, typeof given[c] === "boolean" ? given[c] : c !== "news"])) as Record<PillCategory, boolean>;
  const list = (items: unknown) => [...new Set((Array.isArray(items) ? items : []).map(sitePattern).filter(Boolean))].slice(0, 200);
  return { enabled: value.enabled !== false, categories, allow: list(value.allow), block: list(value.block) };
}
