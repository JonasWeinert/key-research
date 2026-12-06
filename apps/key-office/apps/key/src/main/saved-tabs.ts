// Whether a saved tab's item is still there when a window restores its tabs, asked through the
// item's typed read (never a raw host command); which read each kind uses is its TabRef recipe's
// (shared/tab-ref.ts, F9). A tab of a plugin that is turned off (its read is refused with
// plugin_disabled) is kept: the window draws it as "turned off" with a way to turn the plugin on
// (contributions/views.tsx, PluginOffView), and its content returns with it.
import { ActionRunError } from "../shared/actions";
import { TAB_REF_ITEMS, type TabRefItemField, type TabRefKind } from "../shared/tab-ref";

/** The typed read that says whether a saved tab's item exists, the saved field naming it, and the
 *  read's id parameter, for every kind that has an item. */
export const SAVED_TAB_READS: Readonly<Record<string, readonly [action: string, id: TabRefItemField, param: "id" | "reviewId"]>> = Object.fromEntries(
  Object.entries(TAB_REF_ITEMS).flatMap(([kind, item]) => ("read" in item ? [[kind, [item.read, item.field, item.param ?? "id"] as const]] : [])),
);

type Run = (name: string, params: Record<string, unknown>) => Promise<unknown>;

/** "there", "gone", "off" (its plugin is turned off), or "unchecked" for a kind with no item read
 *  (a list, a file on disk, a view that resolves its own). */
export async function savedTabItem(run: Run, saved: { section: string; workspaceId?: string } & Partial<Record<TabRefItemField, string>>): Promise<"there" | "gone" | "off" | "unchecked"> {
  const read = (SAVED_TAB_READS as Partial<Record<TabRefKind | string, (typeof SAVED_TAB_READS)[string]>>)[saved.section];
  if (!read) return "unchecked";
  const id = saved[read[1]];
  if (typeof id !== "string" || !id) return "gone";
  return run(read[0], { workspaceId: saved.workspaceId, [read[2]]: id }).then(
    (item) => (item != null ? "there" : "gone"),
    (error) => (error instanceof ActionRunError && error.failure.code === "plugin_disabled" ? "off" : "gone"),
  );
}
