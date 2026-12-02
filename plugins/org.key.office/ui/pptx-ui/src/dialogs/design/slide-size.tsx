// Design › Slide Size › Custom Slide Size… (`slideSize`, also `design.slideSize {}`): a preset or a
// width and height, the orientation, then PowerPoint's question whether to maximize the content or
// scale it down to fit (egui `dlg_slide_size`).
import { useState } from "react";
import { MeasureInput, Radios, Select } from "@key/office-kit/dialogs/fields";
import { Field, Grid, Note, Row, Section, Sheet } from "@key/office-kit/dialogs/Sheet";
import { arr, num, query, useLoad } from "@key/office-kit/dialogs/engine";
import { choose } from "@key/office-kit/dialogs/prompt";
import type { DialogComponent } from "@key/office-kit/state/editor";
import { registerDialog } from "../../state/controller";
import { needsScaleChoice, oriented, SLIDE_SIZES, sizePreset, slideSizeParams } from "./util";

const SlideSizeDialog: DialogComponent = ({ editor, close }) => {
  const loaded = useLoad(async () => {
    const size = arr((await query<Record<string, unknown>>(editor, "document.inspect")).slideSize);
    const page = editor.state.pages[0];
    return [num(size[0]) ?? page?.w ?? 960, num(size[1]) ?? page?.h ?? 540] as [number, number];
  }, []);
  const was = loaded.data;
  const [edit, setEdit] = useState<[number, number] | null>(null);
  const [custom, setCustom] = useState(false);
  const size = edit ?? was;
  const preset = size && !custom ? sizePreset(size[0], size[1]) : -1;
  const portrait = !!size && size[1] > size[0];

  const ok = async () => {
    if (!size || !was) return close();
    let scale: "maximize" | "ensureFit" = "ensureFit";
    if (slideSizeParams(was, size, "ensureFit") && needsScaleChoice(was, size)) {
      const pick = await choose({
        title: "You are scaling to a new slide size.",
        message: "Do you want to maximize the size of your content, or scale it down to make sure it fits on the new slide?",
        choices: [{ id: "maximize", label: "Maximize" }, { id: "ensureFit", label: "Ensure Fit", primary: true }],
      });
      if (!pick) return;
      scale = pick as "maximize" | "ensureFit";
    }
    const params = slideSizeParams(was, size, scale);
    if (params) await editor.run("design.slideSize", params);
    close();
  };

  return (
    <Sheet title="Slide Size" width={440} onOk={ok} okDisabled={!size} close={close} error={loaded.error} name="slideSize">
      {size && (
        <>
          <Section>
            <Row label="Slides sized for">
              <Select<number>
                value={preset}
                width={240}
                label="Slides sized for"
                options={[...SLIDE_SIZES.map(([label], i) => ({ value: i, label })), { value: -1, label: "Custom" }]}
                onChange={(i) => {
                  if (i < 0) return setCustom(true);
                  setCustom(false);
                  const [, w, h] = SLIDE_SIZES[i];
                  setEdit(oriented(w, h, w < h ? true : portrait && w !== h));
                }}
              />
            </Row>
            <Grid cols={2}>
              <Field label="Width">
                <MeasureInput value={size[0]} min={72} max={4032} label="Width" onChange={(v) => v !== null && (setCustom(true), setEdit([v, size[1]]))} />
              </Field>
              <Field label="Height">
                <MeasureInput value={size[1]} min={72} max={4032} label="Height" onChange={(v) => v !== null && (setCustom(true), setEdit([size[0], v]))} />
              </Field>
            </Grid>
          </Section>
          <Section title="Orientation">
            <div className="kpx-dd-orientation">
              <span className="kpx-dd-slide-thumb" style={{ aspectRatio: `${size[0]} / ${size[1]}` }} aria-hidden="true" />
              <Radios<string>
                value={portrait ? "portrait" : "landscape"}
                options={[["portrait", "Portrait"], ["landscape", "Landscape"]]}
                onChange={(v) => setEdit(oriented(size[0], size[1], v === "portrait"))}
              />
            </div>
          </Section>
          {was && needsScaleChoice(was, size) && <Note>When you click OK, you choose whether to maximize the content or scale it down to fit.</Note>}
        </>
      )}
    </Sheet>
  );
};

registerDialog("slideSize", SlideSizeDialog);
