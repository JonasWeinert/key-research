import { mkdir, open, readFile, rename } from "node:fs/promises";
import { writeFileSync, renameSync } from "node:fs";
import { dirname } from "node:path";
import type { TabHistoryEntry, TabRef } from "../shared/tab-ref";
import { TAG_COLORS, type TagGroup } from "../shared/tab-model";

/** Enough to open a view again: never its live content or drafts (the view's TabRef, F9). */
export type SavedView = TabRef;
export interface SavedTab {
  view: SavedView;
  pinned?: boolean;
  /** S7: the tab group (`SavedTabs.tagGroups`) it is in. */
  groupTag?: string;
  /** A reader's docked details-and-notes panel, and its share of the tab. */
  panel?: { view: SavedView; ratio: number };  /** S2: where the tab was before (oldest first) and after, so Back and Forward work after a restart. */
  back?: TabHistoryEntry[];
  forward?: TabHistoryEntry[];
}
export interface SavedGroup {
  tabs: SavedTab[];
  /** Which tab the group showed. */
  active: number;
  /** The group's share of the window's width. */
  size: number;
}
export interface SavedTabs {
  /** Editor groups, left to right. */
  groups: SavedGroup[];
  /** Which group had focus. */
  active: number;
  /** S7: the window's tab groups (name, colour, collapsed). */
  tagGroups?: TagGroup[];
}
export interface SavedWindow {
  workspaceId: string;
  bounds?: { x: number; y: number; width: number; height: number };
  maximized?: boolean;
  fullScreen?: boolean;
  sidebarWidth?: number;
  tabs: SavedTabs;
}
export interface WindowState {
  version: 2;
  /** Open windows, front-most first. */
  windows: SavedWindow[];
  /** The arrangement last left behind in each workspace, for switching back. */
  layouts: Record<string, SavedTabs>;
  /** Workspace ids, most recently used first. */
  recent: string[];
}

const empty = (): WindowState => ({ version: 2, windows: [], layouts: {}, recent: [] });
const MAX_DEPTH = 8;

const validView = (value: any): value is SavedView => !!value && typeof value === "object" && typeof value.type === "string";
/** S7: saved tab groups that can be read back; others are dropped (their tabs come back ungrouped). */
export function readTagGroups(value: any): TagGroup[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const groups: TagGroup[] = value
    .filter((g: any) => g && typeof g.id === "string" && g.id.length <= 64 && typeof g.name === "string" && TAG_COLORS.includes(g.color))
    .slice(0, 64)
    .map((g: any) => ({ id: g.id, name: g.name.slice(0, 80), color: g.color, ...(g.collapsed === true ? { collapsed: true } : {}) }));
  return groups.length ? groups : undefined;
}
const validTab = (t: any): t is SavedTab =>
  !!t && validView(t.view) && (t.panel === undefined || (validView(t.panel?.view) && Number.isFinite(t.panel.ratio)));
/** The views of a version 1 tab, which could hold a split of views, in reading order. */
function legacyViews(value: any, depth = 0): SavedView[] | undefined {
  if (!value || typeof value !== "object" || depth > MAX_DEPTH) return undefined;
  if ("view" in value) return validView(value.view) ? [value.view] : undefined;
  if (value.split !== "row" && value.split !== "column") return undefined;
  const a = legacyViews(value.a, depth + 1),
    b = legacyViews(value.b, depth + 1);
  return a && b ? [...a, ...b] : undefined;
}
/** A saved arrangement, or undefined when it is unreadable. A version 1 split tab comes back
 * as its views, each a tab of its own, in its place. */
export function readSavedTabs(value: any): SavedTabs | undefined {
  if (!value || typeof value !== "object") return undefined;
  if (Array.isArray(value.groups)) {
    const groups: SavedGroup[] = value.groups
      .filter((g: any) => g && Array.isArray(g.tabs) && g.tabs.length <= 200 && g.tabs.every(validTab))
      .slice(0, 16)
      .map((g: any) => ({
        tabs: g.tabs,
        active: Number.isInteger(g.active) ? g.active : 0,
        size: Number.isFinite(g.size) && g.size > 0 ? g.size : 1,
      }));
    if (!groups.length) return undefined;
    const tagGroups = readTagGroups(value.tagGroups);
    const known = new Set(tagGroups?.map((g) => g.id));
    for (const g of groups) g.tabs = g.tabs.map(({ groupTag, ...t }) => (typeof groupTag === "string" && known.has(groupTag) && !t.pinned ? { ...t, groupTag } : t));
    return { groups, active: Number.isInteger(value.active) ? value.active : 0, ...(tagGroups ? { tagGroups } : {}) };
  }
  if (!Array.isArray(value.tabs) || value.tabs.length > 200) return undefined;
  const tabs: SavedTab[] = [];
  let active = 0;
  for (const [index, t] of value.tabs.entries()) {
    const views = t && legacyViews(t.layout);
    if (!views) return undefined;
    if (index === value.active) active = tabs.length + Math.min(Math.max(0, Number(t.active) || 0), views.length - 1);
    for (const view of views) tabs.push({ view, ...(t.pinned === true ? { pinned: true } : {}) });
  }
  return { groups: [{ tabs, active, size: 1 }], active: 0 };
}

/** `window-state.json`: written atomically shortly after changes, and synchronously at quit. */
export class WindowStateStore {
  private state = empty();
  private timer?: ReturnType<typeof setTimeout>;
  private pending?: () => WindowState;
  constructor(private readonly file: string) {}
  async load(): Promise<WindowState> {
    try {
      const data = JSON.parse(await readFile(this.file, "utf8"));
      if (data?.version !== 1 && data?.version !== 2) throw Error("Unknown window state version");
      this.state = {
        version: 2,
        windows: (Array.isArray(data.windows) ? data.windows : [])
          .flatMap((w: any) => {
            const tabs = w && typeof w.workspaceId === "string" ? readSavedTabs(w.tabs) : undefined;
            return tabs ? [{ ...w, tabs }] : [];
          })
          .slice(0, 16),
        layouts: Object.fromEntries(
          Object.entries(data.layouts ?? {}).flatMap(([id, value]) => {
            const tabs = readSavedTabs(value);
            return tabs ? [[id, tabs]] : [];
          }),
        ) as Record<string, SavedTabs>,
        recent: (Array.isArray(data.recent) ? data.recent : []).filter((id: unknown) => typeof id === "string").slice(0, 32),
      };
    } catch {
      // A missing or unreadable file starts fresh; it is only a convenience.
      this.state = empty();
    }
    return this.get();
  }
  get(): WindowState {
    return structuredClone(this.state);
  }
  /** Replaces the state; `build` runs when the debounced write happens, so it sees the latest windows. */
  schedule(build: () => WindowState) {
    this.pending = build;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), 400);
  }
  async flush() {
    clearTimeout(this.timer);
    const build = this.pending;
    this.pending = undefined;
    if (!build) return;
    this.state = build();
    await mkdir(dirname(this.file), { recursive: true });
    const temp = `${this.file}.${process.pid}.tmp`;
    const handle = await open(temp, "w", 0o600);
    try {
      await handle.writeFile(JSON.stringify(this.state));
    } finally {
      await handle.close();
    }
    await rename(temp, this.file);
  }
  /** At quit there is no time for async work. */
  writeNow(state: WindowState) {
    clearTimeout(this.timer);
    this.pending = undefined;
    this.state = state;
    const temp = `${this.file}.${process.pid}.tmp`;
    try {
      writeFileSync(temp, JSON.stringify(state), { mode: 0o600 });
      renameSync(temp, this.file);
    } catch {
      // Losing the arrangement must never block quitting.
    }
  }
}
