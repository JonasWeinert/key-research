// Enclose Characters (Home › Font): the selected text in a circle, square, triangle or diamond.
// Port of egui's dialogs/enclose.rs; OK runs `format.enclose`.
import { useEffect, useState } from "react";
import { registerDialog, type DialogComponent } from "../../state/editor";
import { Field, obj, Preview, query, Radios, Section, Sheet, str, TextInput } from "../shared";

type Style = "none" | "shrink" | "enlarge";
type Shape = "circle" | "square" | "triangle" | "diamond";

function Outline({ shape, style, text }: { shape: Shape; style: Style; text: string }) {
  const W = 110, H = 64, cx = W / 2, cy = H / 2;
  const box = style === "none" ? 0 : style === "enlarge" ? H * 0.75 : H * 0.53;
  const h = box / 2;
  const dy = shape === "triangle" && box > 0 ? h * 0.3 : 0;
  const ink = "var(--kdx-paper-ink)";
  let outline = null;
  if (box > 0) {
    if (shape === "square") outline = <rect x={cx - h} y={cy - h} width={box} height={box} fill="none" stroke={ink} strokeWidth={1.5} />;
    else if (shape === "triangle") outline = <polygon points={`${cx},${cy - h} ${cx + h * 1.1},${cy + h} ${cx - h * 1.1},${cy + h}`} fill="none" stroke={ink} strokeWidth={1.5} />;
    else if (shape === "diamond") outline = <polygon points={`${cx},${cy - h} ${cx + h},${cy} ${cx},${cy + h} ${cx - h},${cy}`} fill="none" stroke={ink} strokeWidth={1.5} />;
    else outline = <circle cx={cx} cy={cy} r={h} fill="none" stroke={ink} strokeWidth={1.5} />;
  }
  return (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
      {outline}
      <text x={cx} y={cy + dy} textAnchor="middle" dominantBaseline="central" fill={ink} fontSize={style === "shrink" ? 14 : 22}>
        {text}
      </text>
    </svg>
  );
}

/** Whether `c` is a full-width character (CJK, full-width forms): one fills an enclosure. */
const wide = (c: string) => /[\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFF60\uFFE0-\uFFE6]/u.test(c);

/** What an enclosure holds of `text`, as Word takes it from a longer selection: its first
 *  full-width character, else its first one or two half-width characters. */
export function encloseText(text: string): string {
  const chars = [...text.trim()];
  if (!chars.length) return "";
  if (wide(chars[0]!)) return chars[0]!;
  return chars.slice(0, chars[1] && !wide(chars[1]) ? 2 : 1).join("");
}

const EncloseDialog: DialogComponent = ({ editor, close }) => {
  const [style, setStyle] = useState<Style>("shrink");
  const [shape, setShape] = useState<Shape>("circle");
  const [text, setText] = useState(encloseText(editor.state.selection.text ?? ""));
  useEffect(() => {
    // Host query (expected): the selection as Enclose Characters sees it (engine `enclose_target`).
    query(editor, "format.encloseState")
      .then((v) => {
        const o = obj(v);
        const cur = obj(o.current);
        if (str(o.text)) setText(encloseText(str(o.text)));
        if (str(cur.style)) setStyle(str(cur.style) as Style);
        if (str(cur.shape)) setShape(str(cur.shape) as Shape);
      })
      .catch(() => {});
  }, [editor]);
  const ok = async () => {
    await editor.run("format.enclose", style === "none" ? { shape: null } : { shape, style, text });
    close();
  };
  return (
    <Sheet title="Enclose Characters" width={420} onOk={ok} okDisabled={style !== "none" && !text} close={close} name="enclose">
      <Section title="Style">
        <div className="kdx-pad">
          <Radios<Style> row value={style} onChange={setStyle} options={[["none", "None"], ["shrink", "Shrink text"], ["enlarge", "Enlarge symbol"]]} />
        </div>
      </Section>
      <div className="kdx-columns" style={{ marginTop: 14 }}>
        <div className="kdx-stack">
          <Field label="Text">
            <TextInput value={text} onChange={(v) => setText(encloseText(v))} label="Text" autoFocus />
          </Field>
          <Field label="Enclosure" disabled={style === "none"}>
            <Radios<Shape> value={shape} onChange={setShape} disabled={style === "none"} options={[["circle", "Circle"], ["square", "Square"], ["triangle", "Triangle"], ["diamond", "Diamond"]]} />
          </Field>
        </div>
        <Preview height={120}>
          <Outline shape={shape} style={style} text={text} />
        </Preview>
      </div>
    </Sheet>
  );
};

registerDialog("enclose", EncloseDialog);
