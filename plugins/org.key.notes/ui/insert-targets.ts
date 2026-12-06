// Notes' places for the `documents.insertTargets` seam: the notes being edited in this window,
// the last edited first, at their cursor, as HTML with the `key://…` link-back on the block.
import { payloadHtml, type InsertPlace, type InsertTargetProvider } from "../../../apps/key-office/apps/key/src/renderer/contributions/insert-targets";
import { editorTargets, onEditorTargets } from "./note-editor/targets";

export const noteInsertTargets: InsertTargetProvider = {
  places: () =>
    editorTargets().flatMap((note, i): InsertPlace[] =>
      note.insertHtml
        ? [
            {
              id: `note:${i}`,
              label: i === 0 ? "The note you last edited" : `Open note ${i + 1}`,
              detail: "At the cursor, with a link back to the review",
              icon: "note",
              target: "note",
              run: async (p) => {
                if (note.insertHtml!(payloadHtml(p))) return "Inserted into the note";
                throw Error("The note did not take it. Click into it and try again.");
              },
            },
          ]
        : [],
    ),
  onChange: onEditorTargets,
};
