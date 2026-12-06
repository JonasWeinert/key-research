// Reading lists (org.key.reading, roadmap L3) in the renderer: the types the plugin's
// `reading.list.*` actions answer, the workspace's lists kept for the library's tab and the item
// menu, and the small pure helpers the lists view uses. The lists and their order are the
// plugin's records, written by its Rust actions; nothing here decides an order on its own.
import type { Source } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { readingAction } from "./actions";

type Creator = Source["creators"][number];

export type ListPreset = "added" | "year" | "citations" | "metadata";
/** The sort presets, as the Sort menu names them. */
export const PRESETS: [ListPreset, string][] = [
  ["added", "Date added"],
  ["year", "Year"],
  ["citations", "Citations"],
  ["metadata", "Author, year and title"],
];

export interface ReadingListSummary {
  id: string;
  name: string;
  count: number;
}

export interface ReadingListEntry {
  id: string;
  title: string;
  creators: Creator[];
  year?: number | null;
  status: "unread" | "reading" | "read";
  pageCount?: number | null;
  pagesRead: number;
  /** Pages seen over the page count, 0 to 1. */
  progress?: number | null;
  citations?: number | null;
  addedAt: number;
}

export interface ReadingListView {
  id: string;
  name: string;
  items: ReadingListEntry[];
}

/** "4 of 10 pages · 40%"; empty when the page count is unknown. */
export function progressText(pagesRead: number | null | undefined, pageCount: number | null | undefined): string {
  if (!pageCount || pageCount <= 0) return "";
  const read = Math.min(Math.max(0, pagesRead ?? 0), pageCount);
  return `${read} of ${pageCount} pages · ${Math.round((read / pageCount) * 100)}%`;
}

/** The order after moving the item at `from` to `to`. */
export function moved<T>(items: readonly T[], from: number, to: number): T[] {
  const next = [...items];
  if (from < 0 || from >= next.length) return next;
  const [item] = next.splice(from, 1);
  next.splice(Math.max(0, Math.min(to, next.length)), 0, item);
  return next;
}

// ── The workspace's lists, shared by the library's tab and the item menu ─────

const lists = new Map<string, ReadingListSummary[]>();
const loading = new Map<string, Promise<ReadingListSummary[]>>();
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

/** The workspace's lists (read again from the plugin). */
export function loadLists(workspaceId: string): Promise<ReadingListSummary[]> {
  const pending = loading.get(workspaceId);
  if (pending) return pending;
  const next = readingAction("reading.list.list", { workspaceId })
    .then(({ lists: found }) => {
      lists.set(workspaceId, found);
      notify();
      return found;
    })
    .finally(() => loading.delete(workspaceId));
  loading.set(workspaceId, next);
  return next;
}

/** The lists last read for this workspace (none until loaded). */
export function knownLists(workspaceId: string): ReadingListSummary[] | undefined {
  return lists.get(workspaceId);
}

/** How many lists the workspace has; 0 until they are loaded (they are loaded on first ask). */
export function listCount(workspaceId: string): number {
  if (!lists.has(workspaceId) && !loading.has(workspaceId)) void loadLists(workspaceId).catch(() => {});
  return lists.get(workspaceId)?.length ?? 0;
}

/** Calls `listener` when any workspace's lists change. */
export function onListsChanged(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** For tests: forget every workspace's lists. */
export function resetLists() {
  lists.clear();
  loading.clear();
  notify();
}
