// App icons in the editor. The editor draws from its own set (glyphs.ts, generated from
// assets/icons/key-editor-icons.json), which also holds the app's icons its panes, dialogs and
// backstage show (assets/icons/key-icons.json) under the app's names. Where the editor set has
// the same drawing under another name, APP_ALIASES reaches it by the app's NAME, so one meaning
// has one drawing in both places. An app icon the editor needs and does not have goes into
// key-editor-icons.json, never here as a copy. app.test.ts keeps the aliases in step with the
// app set.
import type { IconName } from "./glyphs";

export const APP_ALIASES = {
  doc: "textFromFile",
  quote: "citation",
  sync: "repeat",
  swap: "replace",
  retry: "updateFields",
  arrowUp: "moveUp",
  arrowDown: "moveDown",
  arrowRight: "goTo",
  lock: "restrictEditing",
} satisfies Record<string, IconName>;

export type AppIconName = keyof typeof APP_ALIASES;
