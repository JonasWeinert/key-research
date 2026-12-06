// Look Up in Dictionary on every short text selection (text/selection), on macOS: the system's
// Dictionary service, through os.services.invoke (the kernel's NSPerformService, seam os.services).
import { contributeMenu, type TextSelectionContext } from "../contributions/menus";
import { shellUi } from "../actions-shell";

/** The macOS Services menu title of Dictionary's service. */
export const DICTIONARY_SERVICE = "Look Up in Dictionary";

export function registerDictionaryLookUp(platform: string = typeof navigator === "undefined" ? "" : navigator.platform): () => void {
  if (!/^Mac/i.test(platform)) return () => {};
  return contributeMenu<TextSelectionContext>(
    "org.key.shell",
    // Words and short phrases: Dictionary has nothing for a paragraph.
    { menu: "text/selection", action: "look-up-dictionary", title: "Look Up in Dictionary", group: "find", when: "selection.length <= 80" },
    { run: (cx) => shellUi.systemService(DICTIONARY_SERVICE, cx.text.replace(/\s+/g, " ").trim()) },
  );
}

registerDictionaryLookUp();
