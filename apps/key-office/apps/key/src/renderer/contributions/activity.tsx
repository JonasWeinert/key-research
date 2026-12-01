// The `activityItems` contribution point (key-plugin-api `ActivityItem`): the icons of the
// activity bar, a column at the window's edge like VS Code's (Settings › Appearance › Layout).
// Each item opens a part of Key: a view, the search, a panel, a section of the sidebar. The
// person reorders and hides items (kept by the kernel with the layout, ids `<pluginId>/<id>`);
// a plugin switched off takes its items with it, and they come back where they were.
import type { ActivityItem } from "@key/plugin-api";
import type { Invoke } from "../library-api";
import { ContributionPoint, type Contributed, type PluginId } from "./registry";
import type { WhenContext } from "./when";
import type { ActivityChoice } from "../../shared/shell-layout";

/** What the bar tells an item about the window. */
export interface ActivityContext {
  invoke: Invoke;
  workspaceId?: string;
  /** The focused tab's content section (`sources`, `inbox`, `note`, …). */
  section?: string;
  openContent(payload: Record<string, unknown>): void;
  /** Shows the sidebar (when it is collapsed) and brings one of its sections into view. */
  revealSidebar(sectionId: string): void;
  /** Whether a contributed edge panel is open, and opening or closing it. */
  panelOpen(id: string): boolean;
  togglePanel(id: string): void;
  openSettings(): void;
}

export interface ActivityBinding {
  /** The item is what the window shows (drawn selected). */
  current?(cx: ActivityContext): boolean;
  run(cx: ActivityContext): void;
  /** A count on the icon (a hook, so it can follow its data). */
  useBadge?(cx: ActivityContext): number;
  /** What the count means, for VoiceOver ("3 unread"). */
  badgeLabel?(count: number): string;
  /** A title and icon in place of the item's own while something else is on (the library's Pages
   *  is Notes while org.key.notes is on). The bar and Settings › Layout redraw when plugins switch. */
  look?(): { title?: string; icon?: string } | undefined;
}

export type ActivityContributionData = ActivityItem & { order: number };
export const activityItems = new ContributionPoint<ActivityContributionData, ActivityBinding>("activityItems", (d) => d.id, (d) => d.order);

/** Adds an item owned by `owner`; returns the function that takes it away. The item's action
 *  is `<owner>/<id>`, which is also its id in the person's order. */
export const contributeActivityItem = (owner: PluginId, item: { id: string; title: string; icon: string; order: number; when?: string }, binding: ActivityBinding) =>
  activityItems.contribute(owner, { ...item, action: `${owner}/${item.id}` }, binding);

export type ActivityEntry = Contributed<ActivityContributionData, ActivityBinding>;
/** An entry's id in the person's order and hidden list. */
export const activityId = (entry: ActivityEntry) => `${entry.owner}/${entry.data.id}`;
/** The title and icon an entry shows now. */
export function activityLook(entry: ActivityEntry): { title: string; icon: string } {
  const look = entry.native.look?.();
  return { title: look?.title ?? entry.data.title, icon: look?.icon ?? entry.data.icon };
}
/** Items that moved to another owner, by their old id: the person's order and hidden choice
 *  follow them (the activity bar's Notes became the library's Pages). */
export const RENAMED_ACTIVITY: Readonly<Record<string, string>> = { "org.key.notes/notes": "org.key.library/pages" };
export const currentActivityId = (id: string) => RENAMED_ACTIVITY[id] ?? id;

/** The items in the person's order (those they never moved keep their place by `order`), and
 *  whether each is hidden. */
export function arrangeActivity(entries: readonly ActivityEntry[], choice: ActivityChoice = {}): { entry: ActivityEntry; id: string; hidden: boolean }[] {
  const order = (choice.order ?? []).map(currentActivityId);
  const hidden = new Set((choice.hidden ?? []).map(currentActivityId));
  const rank = (id: string) => {
    const at = order.indexOf(id);
    return at < 0 ? Number.POSITIVE_INFINITY : at;
  };
  return entries
    .map((entry, index) => ({ entry, id: activityId(entry), index }))
    .sort((a, b) => {
      const ra = rank(a.id), rb = rank(b.id);
      if (ra !== rb) return ra === Number.POSITIVE_INFINITY ? 1 : rb === Number.POSITIVE_INFINITY ? -1 : ra - rb;
      return a.index - b.index;
    })
    .map(({ entry, id }) => ({ entry, id, hidden: hidden.has(id) }));
}

/** `ids` with `id` moved by `step` places (the person's new order, every item listed). */
export function moveActivity(ids: string[], id: string, step: number): string[] {
  const from = ids.indexOf(id);
  const to = Math.max(0, Math.min(ids.length - 1, from + step));
  if (from < 0 || from === to) return ids;
  const next = ids.filter((x) => x !== id);
  next.splice(to, 0, id);
  return next;
}

/** The context keys an item's when-condition sees. */
export const activityWhenContext = (cx: ActivityContext): WhenContext => ({ "workspace.open": !!cx.workspaceId, view: cx.section ?? "home" });
