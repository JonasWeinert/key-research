// Alt Text (Shape/Picture Format › Accessibility, the context menu, the Accessibility Checker):
// the description read to people who can't see the object, or Mark as decorative. Starts from
// the first selected shape's text; decorative starts checked when every selected shape is
// (egui's dialogs/alt_text.rs). OK sends `shape.altText {text, decorative}`.
import { useEffect, useMemo, useRef, useState } from "react";
import { Check, TextArea } from "@key/office-kit/dialogs/fields";
import { Note, Sheet } from "@key/office-kit/dialogs/Sheet";
import type { DialogComponent } from "@key/office-kit/state/editor";
import { registerDialog } from "../../state/controller";
import { inspectShape, selectedShape, targetIds } from "./common";
import { bool, obj, seedOf, str } from "./params";

/** Decorative starts checked only when every selected shape already is. */
export const allDecorative = (flags: boolean[]) => flags.length > 0 && flags.every(Boolean);

const AltTextDialog: DialogComponent = ({ editor, props, close }) => {
  const seed = seedOf(props);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const ids = useMemo(() => targetIds(editor, seed), [editor, props]);
  const given = str(seed.text);
  const [text, setText] = useState(given ?? (ids.length && selectedShape(editor)?.id === ids[0] ? (selectedShape(editor)?.altText ?? "") : ""));
  const [decorative, setDecorative] = useState(bool(seed.decorative) ?? false);
  const touched = useRef(false);

  useEffect(() => {
    let live = true;
    Promise.all(ids.map((id) => inspectShape(editor, id))).then((list) => {
      if (!live || touched.current) return;
      const shapes = list.map((x) => obj(x?.shape));
      if (given === undefined && shapes[0]) setText(str(shapes[0].descr) ?? "");
      if (seed.decorative === undefined) setDecorative(allDecorative(shapes.map((s) => s.decorative === true)));
    });
    return () => {
      live = false;
    };
    // Read once, when the dialog opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <Sheet
      title="Alt Text"
      width={440}
      close={close}
      name="altText"
      okDisabled={!ids.length}
      onOk={async () => {
        const params: Record<string, unknown> = { text: decorative ? "" : text, decorative };
        if (Array.isArray(seed.ids) || typeof seed.id === "number") params.ids = ids;
        await editor.run("shape.altText", params);
        // Opened from another dialog (the Accessibility Checker): hand back instead of closing twice.
        const onResult = props?.onResult as ((v: unknown) => void) | undefined;
        if (onResult) onResult(params);
        else close();
      }}
    >
      <Note>How would you describe this object and its context to someone who is blind or has low vision?</Note>
      <div className="kpx-fmt-gap">
        <TextArea value={text} onChange={(v) => ((touched.current = true), setText(v))} rows={5} disabled={decorative} placeholder="Describe the object (1–2 sentences recommended)" label="Alt text" />
      </div>
      <Check checked={decorative} onChange={(v) => ((touched.current = true), setDecorative(v))} label="Mark as decorative" hint="Screen readers skip decorative objects, such as borders and backgrounds." />
      {!ids.length && <Note tone="warning">Select a shape or picture first.</Note>}
    </Sheet>
  );
};

registerDialog("altText", AltTextDialog);
