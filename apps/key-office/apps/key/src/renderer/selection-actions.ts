// Actions on a selection that other features add: the library's "N sources selected" panel,
// the sources' context menu and the Inbox's "N works selected" panel render every
// `selection/context` menu contribution whose when-condition accepts the selection
// (contributions/menus.ts). A feature registers once at module load (or in an effect, using
// the returned function to take it away again):
//
//   registerSelectionAction("org.key.review", { id: "review.send", label: "Send to review…",
//     icon: "checklist", group: "organise", kinds: ["library", "inbox"], run: ({ workspaceId, sourceIds }) => … });
import type { IconName } from "./icons";
import { contributedMenu, contributeMenu, entryBinding, entryLabel } from "./contributions/menus";
import { useContributionPoint, type PluginId } from "./contributions/registry";
import { menus } from "./contributions/menus";
import type { WhenContext } from "./contributions/when";

/** What is selected: library sources, or Inbox works that are not in the library yet. */
export type SelectionKind = "library" | "inbox";

export interface SelectionContext {
  workspaceId: string;
  /** Library sources (default), or Inbox works. */
  kind?: SelectionKind;
  /** The selected sources; for Inbox works, the library sources some of them already are. */
  sourceIds: string[];
  /** The selected Inbox items (kind "inbox"). */
  itemIds?: string[];
}

/** Where an action shows among the panel's built-in ones. */
export type SelectionGroup = "organise" | "metadata" | "ai" | "cite" | "open" | "other";

export interface SelectionAction {
  /** Unique, namespaced by feature (`review.send`, `fill.run`). Registering an id again replaces it. */
  id: string;
  label: string;
  icon?: IconName;
  group?: SelectionGroup;
  /** Hover text. */
  title?: string;
  /** The selections it is offered for (default: library sources only). */
  kinds?: SelectionKind[];
  /** A when-condition over `selection.kind`, `selection.count` (sources) and `selection.items`
   *  (Inbox works); shown only when it holds (default: always). */
  when?: string;
  run: (ctx: SelectionContext) => void | Promise<unknown>;
}

/** The context keys a selection's when-conditions see. */
export const selectionWhenContext = (ctx: SelectionContext): WhenContext => ({
  "selection.kind": ctx.kind ?? "library",
  "selection.count": ctx.sourceIds.length,
  "selection.items": ctx.itemIds?.length ?? 0,
});

/** Adds (or replaces) an action owned by `owner`; the returned function removes it. */
export function registerSelectionAction(owner: PluginId, action: SelectionAction): () => void {
  const kinds = (action.kinds ?? ["library"]).map((k) => `selection.kind == '${k}'`).join(" || ");
  return contributeMenu<SelectionContext>(
    owner,
    { menu: "selection/context", action: action.id, title: action.label, icon: action.icon ?? null, group: action.group ?? "other", when: action.when ? `(${kinds}) && (${action.when})` : kinds },
    { run: action.run, hint: action.title, shortcut: false },
  );
}

const asAction = (entry: ReturnType<typeof contributedMenu>[number], ctx: SelectionContext): SelectionAction => {
  const binding = entryBinding<SelectionContext>(entry);
  return {
    id: entry.data.action,
    label: entryLabel(entry, ctx),
    ...(entry.data.icon ? { icon: entry.data.icon as IconName } : {}),
    group: (entry.data.group ?? "other") as SelectionGroup,
    ...(binding.hint ? { title: binding.hint } : {}),
    run: binding.run as SelectionAction["run"],
  };
};

/** Every registered action, in registration order. */
export function selectionActions(): SelectionAction[] {
  const ctx = { workspaceId: "", sourceIds: [] };
  return menus.all().filter((e) => e.data.menu === "selection/context").map((e) => asAction(e, ctx));
}

/** The actions that apply to this selection, optionally of one group. */
export function selectionActionsFor(ctx: SelectionContext, group?: SelectionGroup): SelectionAction[] {
  return contributedMenu("selection/context", selectionWhenContext(ctx), group ? { groups: [group] } : {}).map((e) => asAction(e, ctx));
}

/** The registered actions, re-rendering when one is added or removed. */
export function useSelectionActions() {
  return useContributionPoint(menus);
}
