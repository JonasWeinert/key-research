// S2: where a followed link opens, per kind of link. Each place links are followed from (a note's
// links, an embedded item's Open button, Linked from) is a link context, contributed by its
// owner, with one setting each in Settings › General › Tabs (`linkPlacement` in the app
// settings): in the tab (with Back), in a new tab, or beside. ⌥-click still opens beside.
import { ContributionPoint, type PluginId } from "./contributions/registry";
import { bridge } from "./library-api";
import type { Placement } from "./item-actions";

export interface LinkContext {
  id: string;
  label: string;
  order: number;
  /** Where its links open until the user chooses. */
  default: Placement;
}

export const linkContextsPoint = new ContributionPoint<LinkContext>("links.contexts", (d) => d.id, (d) => d.order);
export const contributeLinkContext = (owner: PluginId, context: LinkContext) => linkContextsPoint.contribute(owner, context, undefined);

contributeLinkContext("org.key.shell", { id: "notes", label: "Links in notes", order: 0, default: "here" });
contributeLinkContext("org.key.shell", { id: "embeds", label: "Embedded items", order: 1, default: "here" });
contributeLinkContext("org.key.shell", { id: "backlinks", label: "Linked from", order: 2, default: "here" });

export const LINK_PLACEMENTS: readonly (readonly [Placement, string])[] = [
  ["here", "In the same tab"],
  ["tab", "In a new tab"],
  ["split", "Beside"],
];

let chosen: Record<string, Placement> = {};
let loaded = false;
function load() {
  if (loaded) return;
  loaded = true;
  try {
    const api = bridge();
    void api.appSettings().then(({ settings }) => (chosen = { ...(settings.linkPlacement ?? {}), ...chosen })).catch(() => {});
    api.on("link-placement-changed", (value) => (chosen = value && typeof value === "object" ? { ...(value as Record<string, Placement>) } : {}));
  } catch {
    // No bridge (a test, a harness): every context keeps its default.
  }
}

/** Where a link followed from `context` opens: the user's choice, else the context's default. */
export function linkPlacement(context: string): Placement {
  load();
  const choice = chosen[context];
  if (choice === "here" || choice === "tab" || choice === "split") return choice;
  return linkContextsPoint.all().find((c) => c.data.id === context)?.data.default ?? "here";
}

/** Settings keeps the choices current in its own window at once. */
export function rememberLinkPlacement(choices: Record<string, Placement>) {
  chosen = { ...choices };
}
