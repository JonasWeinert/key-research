// The workspace's change history (history v2, key-store journal/history.rs) as the History
// section of a source page, the History view and Settings › This workspace › History read and change
// it. Everything goes through the journal's actions: history.list (newest first, a page at a time
// with the values each change wrote; `next` reads the page after), history.undoEntry (one change on
// its own), history.revert (an undone change applied again) and history.rollback (every later
// change undone in one step that one Undo reverses).
// Pinning, the retention settings and the history's size are asked for by name and offered
// only while the window's catalogue has them (history.pin, history.settings.get/set,
// history.stats).
import { libraryAction, type HistorySettings, type HistoryStats } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
import { shellUi } from "../../../apps/key-office/apps/key/src/renderer/actions-shell";
import { bridge } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import type { JournalEntry as Entry } from "./library-hygiene";

/** One value a change wrote (key-store FieldChange): a source's field, or a column of another
 *  table's row. Long values come shortened (`truncated`). */
export interface FieldChange {
  sourceId?: string;
  table?: string;
  field: string;
  /** The field's name as the inspector shows it. */
  label: string;
  before: unknown;
  after: unknown;
  truncated?: boolean;
}
/** A history entry with the values it changed (history.list; other actions leave them out). */
export interface JournalEntry extends Entry {
  changes?: FieldChange[];
  /** Changes past the ones listed. */
  moreChanges?: number;
}
/** Rows a page shows before "Show older changes". */
export const PAGE = 50;
/** The most history.list returns in one page (and items whose titles are asked for at once). */
export const MOST = 200;
export const CHECKPOINT = "checkpoint";

export type { HistorySettings, HistoryStats };
/** What history v2 keeps when nothing was chosen (key-store HistorySettings::default). */
export const DEFAULT_SETTINGS: HistorySettings = { keepDays: 365, maxBytes: 1 << 30, compactAfterDays: 30 };

/** Opens the workspace's History view (one per workspace). */
export function openHistory(workspaceId: string) {
  return shellUi.openContent({ section: "view", view: "history", key: workspaceId, workspaceId, title: "History" });
}

export interface HistoryPage {
  entries: JournalEntry[];
  /** Where the page after this one starts (history.list's `before`); null at the end. */
  next: number | null;
}

/** Changes newest first, the workspace's or one item's: `limit` of them (read a page at most
 *  `MOST` at a time), older than `before` when given. */
export async function loadHistory(workspaceId: string, options: { sourceId?: string; limit?: number; before?: number | null } = {}): Promise<HistoryPage> {
  const want = options.limit ?? PAGE;
  const entries: JournalEntry[] = [];
  let before = options.before ?? null;
  for (;;) {
    const journal = await libraryAction("history.list", { workspaceId, limit: Math.min(want - entries.length, MOST), sourceId: options.sourceId ?? null, ...(before != null ? { before } : {}) });
    entries.push(...((journal?.entries ?? []) as JournalEntry[]));
    before = journal?.next ?? null;
    if (before == null || entries.length >= want) return { entries, next: before };
  }
}

/** Undoes one change on its own; later changes keep theirs. */
export async function undoOne(workspaceId: string, seq: number): Promise<void> {
  await libraryAction("history.undoEntry", { workspaceId, seq });
}

/** Applies an undone change again, as a new change. Values changed since come back as
 *  conflicts and nothing is written, unless `force`. */
export async function applyAgain(workspaceId: string, seq: number, force = false): Promise<number> {
  const result = await libraryAction("history.revert", { workspaceId, seq, force });
  return result.entry ? 0 : result.conflicts.length;
}

const live = (entry: JournalEntry) => !entry.undone && entry.kind !== CHECKPOINT;

/** What rolling back to `target` undoes: every later change still in effect, newest first, and
 *  how many of them also changed items other than `sourceId`. The loaded entries hold every
 *  change newer than any of them (pages are read newest first). */
export function rollBackPlan(entries: JournalEntry[], target: JournalEntry, sourceId?: string) {
  const later = entries.filter((e) => e.seq > target.seq && live(e)).sort((a, b) => b.seq - a.seq);
  const elsewhere = sourceId ? later.filter((e) => e.ids.some((id) => id !== sourceId)).length : 0;
  return { seqs: later.map((e) => e.seq), elsewhere };
}

/** Rolls back to `seq` in one step (history.rollback): every later change still in effect, or
 *  with `sourceId` the later changes to that item, undone together or not at all. Values changed
 *  since come back as conflicts and nothing is written, unless `force`. */
export async function rollBack(workspaceId: string, seq: number, options: { sourceId?: string; force?: boolean } = {}): Promise<{ undone: number; conflicts: number; outside: number }> {
  const result = await libraryAction("history.rollback", { workspaceId, seq, sourceId: options.sourceId ?? null, force: options.force ?? false });
  return { undone: result.entry ? result.undone.length : 0, conflicts: result.entry ? 0 : result.conflicts.length, outside: result.outside.length };
}

/** A value a change wrote, in words: empty, yes or no, a list joined, a person's name. With
 *  `truncated` (one of the change's values was shortened) a long one ends in an ellipsis. */
export function valueText(value: unknown, truncated = false): string {
  const text = (v: unknown): string => {
    if (v == null || v === "") return "";
    if (typeof v === "boolean") return v ? "yes" : "no";
    if (typeof v === "string") return v;
    if (typeof v === "number") return String(v);
    if (Array.isArray(v)) return v.map(text).filter(Boolean).join(", ");
    if (typeof v === "object") {
      const o = v as Record<string, unknown>;
      const name = o.literal ?? o.name ?? [o.firstName ?? o.given, o.lastName ?? o.family].filter(Boolean).join(" ");
      if (typeof name === "string" && name) return name;
      return Object.entries(o)
        .map(([k, x]) => `${k}: ${text(x) || "empty"}`)
        .join(", ");
    }
    return String(v);
  };
  const said = text(value);
  return said ? (truncated && JSON.stringify(value).length > 100 ? `${said}…` : said) : "empty";
}
/** A field's name with a capital first letter. */
export const fieldText = (change: FieldChange) => (change.label ? change.label[0].toUpperCase() + change.label.slice(1) : change.field);

export interface Optional {
  pin: boolean;
  settings: boolean;
  stats: boolean;
}
const NONE: Optional = { pin: false, settings: false, stats: false };
const offered = new Map<string, Promise<Optional>>();
/** Which of the optional history actions this window offers for the workspace. */
export function optionalActions(workspaceId: string): Promise<Optional> {
  let found = offered.get(workspaceId);
  if (!found) {
    found = Promise.resolve()
      .then(() => bridge().actions(workspaceId))
      .then((catalogue) => {
        const names = new Set((catalogue?.actions ?? []).map((a) => a.name));
        return { pin: names.has("history.pin"), settings: names.has("history.settings.get") && names.has("history.settings.set"), stats: names.has("history.stats") };
      })
      .catch(() => NONE);
    offered.set(workspaceId, found);
  }
  return found;
}
/** Forgets what the catalogue offered (tests, and a plugin turned on or off). */
export function forgetOptional() {
  offered.clear();
}

export async function pinEntry(workspaceId: string, seq: number, pinned: boolean): Promise<void> {
  await libraryAction("history.pin", { workspaceId, seq, pinned });
}
export const readSettings = (workspaceId: string) => libraryAction("history.settings.get", { workspaceId });
export const saveSettings = (workspaceId: string, settings: HistorySettings) => libraryAction("history.settings.set", { workspaceId, ...settings });
export const readStats = (workspaceId: string) => libraryAction("history.stats", { workspaceId });

export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
export const changes = (n: number) => plural(n, "change");

/** Who made a change, in a sentence's words. */
export function whoText(entry: JournalEntry, threads?: Map<string, string>): string {
  if (!entry.actor) return "You";
  const thread = threads?.get(entry.actor);
  return thread ? `The agent in ${thread}` : "The agent";
}
export const isAgent = (entry: JournalEntry) => !!entry.actor?.startsWith("agent:");

const KINDS: Record<string, string> = {
  edit: "Edit",
  trash: "Trash",
  membership: "Collections",
  collection: "Collections",
  "rename-files": "File names",
  note: "Notes",
  ingest: "Import",
  import: "Import",
  annotations: "Highlights",
  split: "Split",
  pairs: "Related",
  merge: "Merge",
  link: "Links",
  checkpoint: "Checkpoint",
  revert: "Revert",
  rollback: "Roll back",
};
export function kindText(kind: string): string {
  return KINDS[kind] ?? (kind ? kind[0].toUpperCase() + kind.slice(1).replace(/[-_.]/g, " ") : "Change");
}

/** "Today", "Past 7 days" and so on: the earliest time each date filter keeps. */
export const DATE_RANGES = [
  ["any", "Any time"],
  ["day", "Today"],
  ["week", "Past 7 days"],
  ["month", "Past 30 days"],
  ["year", "Past year"],
] as const;
export type DateRange = (typeof DATE_RANGES)[number][0];
const DAY = 24 * 60 * 60 * 1000;
export function since(range: DateRange, now = Date.now()): number {
  if (range === "day") {
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    return start.getTime();
  }
  return range === "week" ? now - 7 * DAY : range === "month" ? now - 30 * DAY : range === "year" ? now - 365 * DAY : 0;
}

export interface HistoryFilter {
  /** Words of an item's title. */
  item: string;
  kind: string;
  who: "anyone" | "person" | "agent";
  date: DateRange;
}
export const NO_FILTER: HistoryFilter = { item: "", kind: "", who: "anyone", date: "any" };

/** The entries that pass the filter; `titles` are the items' titles by id. */
export function filterHistory(entries: JournalEntry[], filter: HistoryFilter, titles: Map<string, string>, now = Date.now()): JournalEntry[] {
  const words = filter.item.trim().toLowerCase();
  const from = since(filter.date, now);
  return entries.filter(
    (e) =>
      (!filter.kind || e.kind === filter.kind) &&
      (filter.who === "anyone" || (filter.who === "agent") === isAgent(e)) &&
      e.createdAt >= from &&
      (!words || e.ids.some((id) => (titles.get(id) ?? "").toLowerCase().includes(words)) || e.label.toLowerCase().includes(words)),
  );
}

export function bytesText(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${Math.round(bytes / (1024 * 1024))} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1).replace(/\.0$/, "")} GB`;
}
