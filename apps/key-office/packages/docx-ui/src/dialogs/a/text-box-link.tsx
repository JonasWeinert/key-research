// Shape Format › Text › Create Link (`ui.linkTextBox` → `linkTextBox`): Word waits for a click on
// the empty text box the text should continue in; here the other text boxes are listed (Selection
// Pane names) and OK runs `shape.link {target: index}`. The engine refuses a box that isn't empty.
import { useEffect, useState } from "react";
import { registerDialog, registerUiCommand, type DialogComponent } from "../../state/editor";
import { arr, ListBox, Note, num, obj, query, Section, Sheet, str } from "../shared";

interface Box {
  index: number;
  name: string;
  at: string;
}

const LinkTextBox: DialogComponent = ({ editor, close }) => {
  const [boxes, setBoxes] = useState<Box[] | null>(null);
  const [picked, setPicked] = useState<number | null>(null);
  useEffect(() => {
    void (async () => {
      const sel = obj(await query(editor, "selection").catch(() => null));
      const here = JSON.stringify(sel.anchor ?? null);
      const list = arr(await query(editor, "arrange.selectionPane").catch(() => []))
        .map((x) => obj(x))
        .filter((x) => x.kind === "shape" && /text ?box/i.test(str(x.name)))
        .map((x) => ({ index: num(x.index, -1) ?? -1, name: str(x.name), at: JSON.stringify(x.pos ?? null) }))
        .filter((b) => b.index >= 0 && b.at !== here);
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
          <Note>There is no other text box to continue in. Insert an empty text box first.</Note>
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
