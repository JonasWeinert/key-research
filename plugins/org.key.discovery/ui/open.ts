// Opening the discovery map: one tab per set of starting points, named by their ids (the
// tab's `key`), so the same sources bring the same map forward.
import { shellUi } from "../../../apps/key-office/apps/key/src/renderer/actions-shell";

/** At most this many starting points (library.source.network takes 200). */
export const MAX_SEEDS = 200;

export const seedsOf = (key?: string) => (key && key !== "new" ? key.split(",").filter(Boolean) : []);

/** Opens (or brings forward) the map that starts from these library sources; none: the empty map. */
export function openDiscoveryMap(workspaceId: string, seeds: string[]) {
  const key = [...new Set(seeds)].slice(0, MAX_SEEDS).join(",");
  return shellUi.openContent({ section: "view", view: "discovery", workspaceId, title: "Discovery map", ...(key ? { key } : { key: "new" }) });
}
