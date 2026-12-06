// What an empty Citations pane says to do. Key's editors cite with `@` and ⌃⌘C; a host whose
// text has neither (Key Cite in Word) gives its own when it registers the citations.
import type { EditorRegistry } from "../state/editor";

const hints = new WeakMap<EditorRegistry, string>();
export const setInsertHint = (registry: EditorRegistry, hint: string): void => void hints.set(registry, hint);
export const insertHint = (registry: EditorRegistry): string => hints.get(registry) ?? "Type @ in the text or press ⌃⌘C to cite a source.";
