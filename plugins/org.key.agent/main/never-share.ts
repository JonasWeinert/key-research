// Settings › AI & agents › Never share: tags and collections whose items the agent is never shown.
// Kept as JSON in the plugin's data folder so main enforces it on the agent's own Key tools (the
// renderer also drops such items from the context chips). Reads of the library drop withheld items
// and say how many; a get or an edit naming one is refused.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { AgentActionReply, AgentCatalogueSource } from "./tools";

export type NeverShare = { tags: string[]; collections: { id: string; name: string }[] };
export type Labels = { tags: string[]; collections: string[] };

export function cleanNeverShare(value: unknown): NeverShare {
  const v = (value && typeof value === "object" ? value : {}) as Partial<Record<keyof NeverShare, unknown>>;
  const tags = Array.isArray(v.tags) ? [...new Set(v.tags.filter((t): t is string => typeof t === "string" && !!t.trim()).map((t) => t.trim().replace(/^#/, "").slice(0, 200)))] : [];
  const collections = Array.isArray(v.collections)
    ? v.collections.filter((c): c is { id: string; name: string } => !!c && typeof c === "object" && typeof (c as { id?: unknown }).id === "string")
      .map((c) => ({ id: c.id.slice(0, 200), name: typeof c.name === "string" ? c.name.slice(0, 200) : c.id }))
    : [];
  return { tags: tags.slice(0, 500), collections: collections.slice(0, 500) };
}

export class NeverShareStore {
  private value: NeverShare = { tags: [], collections: [] };
  constructor(private readonly file: string | null) {
    if (file && existsSync(file)) {
      try { this.value = cleanNeverShare(JSON.parse(readFileSync(file, "utf8"))); } catch { /* starts empty */ }
    }
  }
  static at(directory: string) { return new NeverShareStore(join(directory, "never-share.json")); }
  get(): NeverShare { return { tags: [...this.value.tags], collections: this.value.collections.map((c) => ({ ...c })) }; }
  set(value: unknown): NeverShare {
    this.value = cleanNeverShare(value);
    if (this.file) {
      try {
        mkdirSync(dirname(this.file), { recursive: true });
        writeFileSync(`${this.file}.tmp`, JSON.stringify(this.value, null, 1));
        renameSync(`${this.file}.tmp`, this.file);
      } catch { /* kept in memory for this run */ }
    }
    return this.get();
  }
}

const empty = (list: NeverShare) => !list.tags.length && !list.collections.length;
/** Whether an item's tags or collections put it on the list (collections by id or name). */
export function neverShared(labels: Labels | null, list: NeverShare): boolean {
  if (!labels || empty(list)) return false;
  const tags = new Set(list.tags.map((t) => t.toLowerCase()));
  const collections = new Set(list.collections.flatMap((c) => [c.id, c.name.toLowerCase()]));
  return labels.tags.some((t) => typeof t === "string" && tags.has(t.replace(/^#/, "").toLowerCase()))
    || labels.collections.some((c) => typeof c === "string" && (collections.has(c) || collections.has(c.toLowerCase())));
}

const strings = (value: unknown) => (Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : null);
/** The labels a reply row carries itself: a Source, or a search hit with its source. */
function ownLabels(row: unknown): Labels | null {
  if (!row || typeof row !== "object") return null;
  const record = row as Record<string, unknown>;
  const tags = strings(record.tags);
  const collections = strings(record.collections);
  if (tags || collections) return { tags: tags ?? [], collections: collections ?? [] };
  if (record.source && typeof record.source === "object") return ownLabels(record.source);
  return null;
}
const rowSourceId = (row: unknown) => {
  if (!row || typeof row !== "object") return null;
  const r = row as Record<string, unknown>;
  return typeof r.sourceId === "string" ? r.sourceId : null;
};

/** Arguments that name items: `id`, `sourceId`, and lists such as `ids` or `sourceIds`. */
function namedIds(input: Record<string, unknown>): string[] {
  const out: string[] = [];
  for (const [key, value] of Object.entries(input)) {
    if (/^(id|sourceId|itemId|resourceId)$/.test(key) && typeof value === "string") out.push(value);
    else if (/^(ids|items|sources|sourceIds|itemIds|resourceIds|targets)$/i.test(key) && Array.isArray(value)) out.push(...value.filter((v): v is string => typeof v === "string").slice(0, 500));
  }
  return out;
}
const LIST_KEYS = ["items", "hits", "sources", "results", "rows", "entries", "records"];
export const withheldNote = (n: number) => (n === 1 ? "1 item withheld by your settings" : `${n} items withheld by your settings`);

/** Wraps an agent session's Key tools: library reads leave out never-shared items (with a count),
 *  and a call naming one is refused before it runs or asks. */
export function withholding(inner: AgentCatalogueSource, lookup: AgentCatalogueSource, list: () => NeverShare): AgentCatalogueSource {
  const labelsById = async (clientId: string, workspaceId: string, id: string): Promise<Labels | null> => {
    const reply = await Promise.race([
      lookup.run(clientId, workspaceId, "library.source.get", { workspaceId, id }).catch(() => null),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 2000)),
    ]);
    return reply && reply.ok ? ownLabels(reply.result) : null;
  };
  return {
    list: (clientId, workspaceId) => inner.list(clientId, workspaceId),
    async run(clientId, workspaceId, name, input, signal): Promise<AgentActionReply> {
      const never = list();
      if (empty(never) || !/^(library|note|notes|document|review|history)\./.test(name)) return inner.run(clientId, workspaceId, name, input, signal);
      const args = input && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : {};
      const ids = /\.(list|search)$/.test(name) ? [] : namedIds(args);
      if (ids.length) {
        const labels = await Promise.all(ids.slice(0, 200).map((id) => labelsById(clientId, workspaceId, id)));
        const held = labels.filter((l) => neverShared(l, never)).length;
        if (held) {
          return { ok: false, error: { action: name, code: "execution_failed", message: `Refused: ${withheldNote(held)} (the never-share list in Settings › AI & agents).` } };
        }
      }
      const reply = await inner.run(clientId, workspaceId, name, input, signal);
      if (!reply.ok) return reply;
      return { ok: true, result: await filterResult(reply.result, never, (id) => labelsById(clientId, workspaceId, id)) };
    },
  };
}

/** Drops never-shared rows from a reply's lists and says how many; a single withheld item
 *  becomes null with the same note. */
export async function filterResult(result: unknown, never: NeverShare, labelsOf: (id: string) => Promise<Labels | null>): Promise<unknown> {
  const isHeld = async (row: unknown) => {
    const own = ownLabels(row);
    if (own) return neverShared(own, never);
    const id = rowSourceId(row);
    return id ? neverShared(await labelsOf(id), never) : false;
  };
  const filterList = async (rows: unknown[]) => {
    const held = await Promise.all(rows.map(isHeld));
    return { kept: rows.filter((_, i) => !held[i]), count: held.filter(Boolean).length };
  };
  if (Array.isArray(result)) {
    const { kept, count } = await filterList(result);
    return count ? { items: kept, withheld: count, keyNote: withheldNote(count) } : result;
  }
  if (!result || typeof result !== "object") return result;
  const record = result as Record<string, unknown>;
  if (ownLabels(record) && !LIST_KEYS.some((k) => Array.isArray(record[k]))) {
    return neverShared(ownLabels(record), never) ? { item: null, withheld: 1, keyNote: withheldNote(1) } : result;
  }
  let count = 0;
  const out: Record<string, unknown> = { ...record };
  for (const key of LIST_KEYS) {
    if (!Array.isArray(record[key])) continue;
    const filtered = await filterList(record[key] as unknown[]);
    out[key] = filtered.kept;
    count += filtered.count;
  }
  if (!count) return result;
  if (typeof record.total === "number") out.total = Math.max(0, record.total - count);
  out.withheld = count;
  out.keyNote = withheldNote(count);
  return out;
}
