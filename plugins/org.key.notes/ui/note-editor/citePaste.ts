// V7: pasting a citation copied with Copy reference or Copy in-text citation (renderer
// cite-clipboard.ts) puts a live citation of its works where the cursor is, rendered in the
// note's style and linked like one the picker places. A citation copied in another workspace,
// and anything else, pastes as before.
import { Extension, type Editor } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { readCite, type CitePayload } from "../../../../apps/key-office/apps/key/src/renderer/cite-clipboard";
import { shellContext } from "../../../../apps/key-office/apps/key/src/renderer/item-actions";
import { placeCitation } from "./citations";
import type { NoteCiteItem } from "./types";

/** The note's citation items for a pasted citation, in its order. */
export function citeItems(payload: CitePayload): NoteCiteItem[] {
  return payload.items.map((item) => (item.locator ? { id: item.sourceId, locator: item.locator } : { id: item.sourceId }));
}

export const CitePaste = Extension.create({
  name: "citePaste",
  addProseMirrorPlugins() {
    const editor = this.editor as Editor;
    return [
      new Plugin({
        key: new PluginKey("citePaste"),
        props: {
          handlePaste: (view, event) => {
            if (!view.editable) return false;
            const payload = readCite(event.clipboardData, shellContext().workspaceId);
            if (!payload) return false;
            const { from, to } = view.state.selection;
            void placeCitation(editor, { from, to }, citeItems(payload));
            return true;
          },
        },
      }),
    ];
  },
});
