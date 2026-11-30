// The kinds of item a link, mention or database cell can name. Shell-level so every plugin
// can check a kind without depending on the note editor.
import type { ItemKind } from "./note-editor/types";

export const ITEM_KINDS: readonly ItemKind[] = ["source", "note", "canvas", "record", "file", "person", "venue", "topic", "tag"];
