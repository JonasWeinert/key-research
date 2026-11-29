// Shape Format › Text › Create Link (`ui.linkTextBox` → `linkTextBox`): Word waits for a click on
// the empty text box the text should continue in; here the other text boxes are listed (Selection
// Pane names) and OK runs `shape.link {target: index}`. The engine refuses a box that isn't empty.
import { useEffect, useState } from "react";
import { registerDialog, registerUiCommand, type DialogComponent, type EditorController } from "../../state/editor";
import { objectOffsets, paragraph } from "../../panes/selected-object";
import { arr, ListBox, Note, num, obj, query, Section, Sheet, str } from "../shared";

/** Whether the text box at `pos` (a Selection Pane item's) has no text of its own. */
async function isEmpty(editor: EditorController, pos: unknown): Promise<boolean> {
  const at = obj(pos);
  const p = await paragraph(editor, at.story, arr(at.path).map(Number));
  const k = p ? objectOffsets(p.text).indexOf(num(at.off, -1) ?? -1) : -1;
  const story = k >= 0 ? obj(p!.objects?.[k]).story : undefined;
  if (typeof story !== "number") return false;
  const first = await paragraph(editor, { part: story }, [0]);
  const second = await paragraph(editor, { part: story }, [1]);
  return !!first && !first.text.replace(/\uFFFC/g, "").trim() && !second;
}

interface Box {
  index: number;
  name: string;
}

const LinkTextBox: DialogComponent = ({ editor, close }) => {
  const [boxes, setBoxes] = useState<Box[] | null>(null);
  const [picked, setPicked] = useState<number | null>(null);
  useEffect(() => {
    void (async () => {
      const sel = obj(await query(editor, "selection").catch(() => null));
      const here = JSON.stringify(sel.anchor ?? null);
      const items = arr(await query(editor, "arrange.selectionPane").catch(() => []))
        .map((x) => obj(x))
        .filter((x) => x.kind === "shape" && /text ?box/i.test(str(x.name)) && JSON.stringify(x.pos ?? null) !== here)
        .slice(0, 100);
      // Only an empty box can take the text (the engine refuses the others).
      const empty = await Promise.all(items.map((x) => isEmpty(editor, x.pos).catch(() => false)));
      const list = items.map((x) => ({ index: num(x.index, -1) ?? -1, name: str(x.name) })).filter((b, i) => b.index >= 0 && empty[i]);
      setBoxes(list);
      setPicked(list[0]?.index ?? null);
    })();
  }, [editor]);
  return (
    <Sheet
      title="Create Link"
      width={380}
      okLabel="Link"
      okDisabled={picked === null}
      onOk={async () => {
        await editor.run("shape.link", { target: picked });
        close();
      }}
      close={close}
      name="linkTextBox"
    >
      <Section title="Continue the text in" plain>
        {boxes && !boxes.length ? (
          <Note>There is no empty text box to continue in. Insert one first.</Note>
        ) : (
          <ListBox<number> label="Text boxes" items={(boxes ?? []).map((b) => ({ value: b.index, label: b.name }))} value={picked} onChange={setPicked} height={150} />
        )}
        {!!boxes?.length && <Note>The text box must be empty.</Note>}
      </Section>
    </Sheet>
  );
};

registerDialog("linkTextBox", LinkTextBox);
registerUiCommand("ui.linkTextBox", (editor) => editor.openDialog("linkTextBox"));
