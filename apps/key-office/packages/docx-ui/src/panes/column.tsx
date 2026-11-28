import type { EditorController } from "../state/editor";
import { paneFor, useEditorState } from "../state/editor";

/** The open panes on one side of the document (DocxEditor places one left and one right of the canvas). */
export function PaneColumn({ side, editor }: { side: "left" | "right"; editor: EditorController }) {
  const open = useEditorState((s) => s.panes);
  const defs = open.map((id) => paneFor(id)).filter((d) => d && d.side === side);
  if (!defs.length) return null;
  return (
    <div className="kdx-pane-column" data-side={side}>
      {defs.map((d) => {
        const Body = d!.component;
        return <Body key={d!.id} editor={editor} close={() => editor.togglePane(d!.id, false)} />;
      })}
    </div>
  );
}
