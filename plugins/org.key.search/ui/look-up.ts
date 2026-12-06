// "Look up 'x'": the built-in entry on every text selection's menu (text/selection), and
// ⌘⇧E for the shell's own: Search Everything with the selected text typed in.
import { contributeMenu, type TextSelectionContext } from "../../../apps/key-office/apps/key/src/renderer/contributions/menus";
import { shellUi } from "../../../apps/key-office/apps/key/src/renderer/actions-shell";

/** The entry's label: the selection, cut to a few words. */
export function lookUpLabel(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return `Look up “${flat.length > 24 ? `${flat.slice(0, 23).trimEnd()}…` : flat}”`;
}

export function registerLookUp(): () => void {
  return contributeMenu<TextSelectionContext>(
    "org.key.search",
    { menu: "text/selection", action: "look-up", title: "Look up", icon: "search", group: "find" },
    { label: (cx) => lookUpLabel(cx.text), run: (cx) => shellUi.openSearch(cx.text.trim().slice(0, 2000)) },
  );
}
