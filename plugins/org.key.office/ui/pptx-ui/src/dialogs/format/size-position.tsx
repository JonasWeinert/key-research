// Size and Position (Shape/Picture Format › Size ↘, the context menu): the engine asks for it
// with `{x, y, w, h, rot, scaleW, scaleH, lockAspect}` from `shape.sizePosition {}`; OK sends
// what changed. Scale follows size, and with the aspect locked each side follows the other
// (egui's dialogs/size_position.rs). Reset goes back to how the dialog opened.
import { useMemo, useState } from "react";
import { MeasureInput, NumberInput, Check } from "@key/office-kit/dialogs/fields";
import { Button, Row, Section, Sheet } from "@key/office-kit/dialogs/Sheet";
import type { DialogComponent } from "@key/office-kit/state/editor";
import { registerDialog } from "../../state/controller";
import { selectedShape } from "./common";
import { editSize, lockAspect, seedOf, sizePositionParams, sizePositionSeed } from "./params";

const r2 = (v: number) => Math.round(v * 100) / 100;

const SizePositionDialog: DialogComponent = ({ editor, props, close }) => {
  const seed = useMemo(() => sizePositionSeed(seedOf(props), selectedShape(editor)), [editor, props]);
  const base = { w: seed.w, h: seed.h };
  const [s, setS] = useState(seed);
  const edit = (field: "w" | "h" | "scaleW" | "scaleH") => (v: number | null) => v !== null && setS((x) => editSize(x, base, field, v));
  return (
    <Sheet
      title="Size and Position"
      width={440}
      close={close}
      name="sizePosition"
      footerStart={<Button onClick={() => setS(seed)}>Reset</Button>}
      onOk={async () => {
        const params = sizePositionParams(seed, s);
        if (params) await editor.run("shape.sizePosition", params);
        close();
      }}
    >
      <Section title="Size">
        <Row label="Height">
          <MeasureInput value={s.h} onChange={edit("h")} min={0} label="Height" />
        </Row>
        <Row label="Width">
          <MeasureInput value={s.w} onChange={edit("w")} min={0} label="Width" />
        </Row>
        <Row label="Rotation">
          <NumberInput value={r2(s.rot)} onChange={(v) => v !== null && setS((x) => ({ ...x, rot: v }))} min={-360} max={360} step={1} decimals={1} suffix="°" label="Rotation" />
        </Row>
        <Row label="Scale Height">
          <NumberInput value={r2(s.scaleH)} onChange={edit("scaleH")} min={1} max={5000} step={1} decimals={1} suffix="%" label="Scale Height" />
        </Row>
        <Row label="Scale Width">
          <NumberInput value={r2(s.scaleW)} onChange={edit("scaleW")} min={1} max={5000} step={1} decimals={1} suffix="%" label="Scale Width" />
        </Row>
        <Row>
          <Check checked={s.lockAspect} onChange={(on) => setS((x) => lockAspect(x, base, on))} label="Lock aspect ratio" />
        </Row>
      </Section>
      <Section title="Position" aside={<small>From the top-left corner of the slide</small>}>
        <Row label="Horizontal">
          <MeasureInput value={s.x} onChange={(v) => v !== null && setS((x) => ({ ...x, x: v }))} label="Horizontal position" />
        </Row>
        <Row label="Vertical">
          <MeasureInput value={s.y} onChange={(v) => v !== null && setS((x) => ({ ...x, y: v }))} label="Vertical position" />
        </Row>
      </Section>
    </Sheet>
  );
};

registerDialog("sizePosition", SizePositionDialog);
