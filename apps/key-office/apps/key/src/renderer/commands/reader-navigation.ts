import type { NavigationAdapter } from "./navigation";
/** Readers scroll through their real viewport; no synthetic browser default actions. */
export function readerNavigation(scroller: () => HTMLElement | null, search: () => void): NavigationAdapter {
  return { perform(intent) {
    if (intent.type === "search") { search(); return true; }
    const element = scroller(); if (!element) return false;
    if (intent.type === "move") {
      const distance = 48 * intent.count;
      element.scrollBy({ top: intent.direction === "down" ? distance : intent.direction === "up" ? -distance : 0, left: intent.direction === "right" ? distance : intent.direction === "left" ? -distance : 0, behavior: "instant" });
      return true;
    }
    if (intent.type === "edge") { element.scrollTo({ top: intent.end ? element.scrollHeight : 0, behavior: "instant" }); return true; }
    return false;
  } };
}
