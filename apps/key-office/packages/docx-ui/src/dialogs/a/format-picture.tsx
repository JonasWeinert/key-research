// Pictures: Format Picture (`formatPicture`: Picture Format › Adjust › Corrections › Picture
// Corrections Options…, the Picture Styles launcher, and Crop) with Corrections (sharpness,
// brightness, contrast → `picture.corrections`), Transparency (`picture.transparency`) and Crop
// (each side as a share of the picture → `picture.crop`), applied as one undo step. Also the
// file pickers the picture commands need: Insert › Pictures (the engine's `insertPicture`
// request → `insert.picture`) and Change Picture (`ui.changePicture` → `picture.change`).
import { useEffect, useState } from "react";
import { registerDialog, registerUiCommand, type DialogComponent, type EditorController } from "../../state/editor";
import { selectedObjects } from "../../panes/selected-object";
import { Field, Grid, Note, NumberInput, Section, Sheet, runSteps } from "../shared";

const IMAGE_EXTENSIONS = ["png", "jpg", "jpeg", "gif", "bmp", "tif", "tiff", "webp", "svg", "emf", "wmf", "ico"];

/** A picture file: its path through the host's file dialog, else its bytes from the browser's. */
export async function pickPicture(editor: EditorController): Promise<{ path: string } | { data: string } | null> {
  if (editor.host.files) {
    const path = await editor.host.files.open({ filters: [{ name: "Pictures", extensions: IMAGE_EXTENSIONS }] });
    return path ? { path } : null;
  }
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*";
    input.addEventListener("change", () => {
      const file = input.files?.[0];
      if (!file) return resolve(null);
      const reader = new FileReader();
      reader.onload = () => resolve({ data: String(reader.result).replace(/^data:[^,]*,/, "") });
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(file);
    });
    input.addEventListener("cancel", () => resolve(null));
    input.click();
  });
}

async function pickAndRun(editor: EditorController, command: string): Promise<void> {
  const picked = await pickPicture(editor);
  if (!picked) return;
  try {
    await editor.run(command, picked);
  } catch (e) {
    editor.host.notify?.(e instanceof Error ? e.message : String(e), "error");
  }
  editor.focus();
}

/** The engine asks for a picture (Insert › Pictures without a file): pick one, then insert it. */
const InsertPicture: DialogComponent = ({ editor, close }) => {
  useEffect(() => {
    close();
    void pickAndRun(editor, "insert.picture");
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
};
registerUiCommand("ui.changePicture", (editor) => pickAndRun(editor, "picture.change"));
// Crop: crop mode on the page (the host's `picture.cropMode`: handles on the picture, Enter or
// Esc to finish); a turned picture, or a host without it, gets Format Picture's crop boxes.
registerUiCommand("ui.crop", async (editor) => {
  try {
    await editor.run("picture.cropMode", {});
    editor.focus();
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/unturned/.test(msg)) editor.host.notify?.(msg, "info");
    editor.openDialog("formatPicture", { tab: "crop" });
  }
});

interface Form {
  sharpen: number;
  brightness: number;
  contrast: number;
  transparency: number;
  /** Left, top, right, bottom in percent of the picture. */
  crop: [number, number, number, number];
}
const START: Form = { sharpen: 0, brightness: 0, contrast: 0, transparency: 0, crop: [0, 0, 0, 0] };

/** The commands that turn `from` into `to` (only what changed). */
export function pictureSteps(from: Form, to: Form): [string, unknown][] {
  const steps: [string, unknown][] = [];
  if (to.sharpen !== from.sharpen || to.brightness !== from.brightness || to.contrast !== from.contrast)
    steps.push(["picture.corrections", { sharpen: to.sharpen, brightness: to.brightness, contrast: to.contrast }]);
  if (to.transparency !== from.transparency) steps.push(["picture.transparency", { percent: to.transparency }]);
  if (to.crop.some((v, i) => v !== from.crop[i])) {
    const [left, top, right, bottom] = to.crop.map((v) => Math.round(v * 10) / 1000);
    steps.push(["picture.crop", { left, top, right, bottom }]);
  }
  return steps;
}

const pct = (v: unknown) => Math.round(Math.max(0, Math.min(0.95, Number(v) || 0)) * 1000) / 10;

const FormatPicture: DialogComponent = ({ editor, props, close }) => {
  const [tab, setTab] = useState(typeof props?.tab === "string" ? props.tab : "corrections");
  const [start, setStart] = useState<Form | null>(null);
  const [f, setF] = useState<Form>(START);
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    void selectedObjects(editor).then(
      (objs) => {
        const pic = objs.find((o) => o.type === "image");
        if (!pic) return setMissing(true);
        const c = Array.isArray(pic.crop) ? pic.crop : [];
        const form = { ...START, crop: [pct(c[0]), pct(c[1]), pct(c[2]), pct(c[3])] as Form["crop"] };
        setStart(form);
        setF(form);
      },
      () => setMissing(true),
    );
  }, [editor]);
  const set = (p: Partial<Form>) => setF((x) => ({ ...x, ...p }));
  const side = (i: number) => (v: number | null) => v !== null && set({ crop: f.crop.map((x, k) => (k === i ? v : x)) as Form["crop"] });
  const cropError = f.crop[0] + f.crop[2] > 95 || f.crop[1] + f.crop[3] > 95 ? "Keep at least 5% of the picture across and down." : null;
  return (
    <Sheet
      title="Format Picture"
      width={440}
      tabs={[
        { id: "corrections", label: "Corrections" },
        { id: "transparency", label: "Transparency" },
        { id: "crop", label: "Crop" },
      ]}
      tab={tab}
      onTab={setTab}
      okDisabled={!start || !!cropError}
      onOk={async () => {
        if (start) await runSteps(editor, pictureSteps(start, f));
        close();
      }}
      close={close}
      error={cropError}
      name="formatPicture"
    >
      {missing && <Note>Select a picture first.</Note>}
      {tab === "corrections" && (
        <Section title="Picture corrections">
          <Grid cols={3}>
            <Field label="Sharpness">
              <NumberInput value={f.sharpen} min={-100} max={100} decimals={0} suffix="%" onChange={(v) => v !== null && set({ sharpen: v })} label="Sharpness" />
            </Field>
            <Field label="Brightness">
              <NumberInput value={f.brightness} min={-100} max={100} decimals={0} suffix="%" onChange={(v) => v !== null && set({ brightness: v })} label="Brightness" />
            </Field>
            <Field label="Contrast">
              <NumberInput value={f.contrast} min={-100} max={100} decimals={0} suffix="%" onChange={(v) => v !== null && set({ contrast: v })} label="Contrast" />
            </Field>
          </Grid>
        </Section>
      )}
      {tab === "corrections" && (
        <Note>Corrections start from the original picture; 0% leaves it as it was inserted.</Note>
      )}
      {tab === "transparency" && (
        <Section title="Picture transparency">
          <Field label="Transparency">
            <NumberInput value={f.transparency} min={0} max={100} decimals={0} suffix="%" onChange={(v) => v !== null && set({ transparency: v })} label="Transparency" />
          </Field>
        </Section>
      )}
      {tab === "crop" && (
        <Section title="Crop from each side">
          <Grid cols={2}>
            {(["Left", "Top", "Right", "Bottom"] as const).map((label, i) => (
              <Field key={label} label={label}>
                <NumberInput value={f.crop[i]} min={0} max={95} decimals={1} suffix="%" onChange={side(i)} label={`Crop ${label.toLowerCase()}`} />
              </Field>
            ))}
          </Grid>
        </Section>
      )}
    </Sheet>
  );
};

registerDialog("insertPicture", InsertPicture);
registerDialog("formatPicture", FormatPicture);
