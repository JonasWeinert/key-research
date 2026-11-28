// Picture Format › Size launcher (`pictureSize`): height and width, scale, lock aspect ratio,
// relative to the original, and the original size with Reset. OK runs `picture.size`.
import { useEffect, useState } from "react";
import { registerDialog, type DialogComponent, type EditorController } from "../../state/editor";
import { arr, Button, Check, Field, Grid, MeasureInput, num, NumberInput, obj, query, Section, Sheet, useLoad } from "../shared";
import "./layout.css";

type Pair = [number, number];

/** An object size within 1–4000 pt; with `keep` both sides scale by one factor (engine `fit_size`). */
export function fitSize(w: number, h: number, keep: boolean): Pair {
  const side = (x: number) => (Number.isNaN(x) ? 1 : Math.min(4000, Math.max(1, x)));
  if (keep && Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
    const lo = Math.max(1 / w, 1 / h);
    const hi = Math.min(4000 / w, 4000 / h);
    if (lo <= hi) {
      const k = lo > 1 ? lo : hi < 1 ? hi : 1;
      return [side(w * k), side(h * k)];
    }
  }
  return [side(w), side(h)];
}

interface SizeForm {
  width: number;
  height: number;
  lock: boolean;
  relative: boolean;
  start: Pair;
  /** The original size less what is cropped. */
  original: Pair | null;
  /** The original size uncropped, and its pixels. */
  uncropped: Pair | null;
  pixels: Pair | null;
}

const pair = (v: unknown): Pair | null => {
  const a = arr(v).map((x) => num(x));
  if (a.length === 2 && a[0] !== null && a[1] !== null) return [a[0], a[1]];
  const o = obj(v);
  const w = num(o.w ?? o.width);
  const h = num(o.h ?? o.height);
  return w !== null && h !== null ? [w, h] : null;
};

/** The selected object: the host's `picture.selected`, else the selection handle's frame. */
async function read(editor: EditorController): Promise<SizeForm | null> {
  let v: Record<string, unknown> = {};
  try {
    v = obj(await query(editor, "picture.selected"));
  } catch {
    /* fall back to the handle */
  }
  let w = num(v.width);
  let h = num(v.height);
  if (w === null || h === null) {
    const handle = editor.state.selection.handles?.find((x) => ["picture", "shape", "textBox", "chart"].includes(x.kind));
    if (!handle) return null;
    [w, h] = [handle.rect.w, handle.rect.h];
  }
  // The host gives the image's pixels (`original` is a media key, not a size): its natural size is
  // the pixels at 96 dpi, which Reset and "Relative to original" use.
  const pixels = pair(v.pixels);
  const original = pair(v.original) ?? (pixels ? ([pixels[0] * 0.75, pixels[1] * 0.75] as Pair) : null);
  const image = v.image === true || typeof v.image === "string" || v.kind === "image" || (v.image === undefined && editor.state.selection.handles?.some((x) => x.kind === "picture"));
  return { width: w, height: h, lock: !!image, relative: !!original, start: [w, h], original, uncropped: pair(v.uncropped), pixels };
}

const PictureSizeDialog: DialogComponent = ({ editor, close }) => {
  const loaded = useLoad(() => read(editor), []);
  const [edit, setEdit] = useState<SizeForm | null>(null);
  const f = edit ?? loaded.data ?? null;
  useEffect(() => {
    if (!loaded.loading && !loaded.data) {
      editor.host.notify?.("Select a picture or shape first.", "info");
      close();
    }
  }, [loaded.loading, loaded.data, editor, close]);
  if (!f) return null;
  const set = (p: Partial<SizeForm>) => setEdit({ ...f, ...p });
  const base: Pair = f.relative && f.original ? f.original : f.start;
  const scale: Pair = [(f.width / Math.max(0.01, base[0])) * 100, (f.height / Math.max(0.01, base[1])) * 100];
  const setWidth = (w: number) => {
    if (f.lock && f.width > 0) {
      const [nw, nh] = fitSize(w, (f.height * w) / f.width, true);
      set({ width: nw, height: nh });
    } else set({ width: fitSize(w, f.height, false)[0] });
  };
  const setHeight = (h: number) => {
    if (f.lock && f.height > 0) {
      const [nw, nh] = fitSize((f.width * h) / f.height, h, true);
      set({ width: nw, height: nh });
    } else set({ height: fitSize(f.width, h, false)[1] });
  };
  return (
    <Sheet
      title="Size"
      width={420}
      onOk={async () => {
        await editor.run("picture.size", { width: f.width, height: f.height, lockAspect: false });
        close();
      }}
      close={close}
      name="pictureSize"
    >
      <Section title="Size">
        <div className="kdx-pad">
          <Grid cols={2}>
            <Field label="Height">
              <MeasureInput value={f.height} min={1} max={4000} onChange={(v) => v !== null && setHeight(v)} label="Height" />
            </Field>
            <Field label="Width">
              <MeasureInput value={f.width} min={1} max={4000} onChange={(v) => v !== null && setWidth(v)} label="Width" />
            </Field>
          </Grid>
        </div>
      </Section>
      <Section title="Scale">
        <div className="kdx-pad kdx-stack">
          <Grid cols={2}>
            <Field label="Height">
              <NumberInput value={Math.round(scale[1])} min={1} max={10000} decimals={0} suffix="%" onChange={(v) => v !== null && setHeight((base[1] * v) / 100)} label="Scale height" />
            </Field>
            <Field label="Width">
              <NumberInput value={Math.round(scale[0])} min={1} max={10000} decimals={0} suffix="%" onChange={(v) => v !== null && setWidth((base[0] * v) / 100)} label="Scale width" />
            </Field>
          </Grid>
          <Check checked={f.lock} onChange={(v) => set({ lock: v })} label="Lock aspect ratio" />
          <Check checked={f.relative} disabled={!f.original} onChange={(v) => set({ relative: v })} label="Relative to original picture size" />
        </div>
      </Section>
      {f.uncropped && (
        <Section title="Original size">
          <div className="kdx-pad kdx-stack">
            <Grid cols={2}>
              <Field label="Height" disabled>
                <MeasureInput value={f.uncropped[1]} disabled onChange={() => {}} />
              </Field>
              <Field label="Width" disabled>
                <MeasureInput value={f.uncropped[0]} disabled onChange={() => {}} />
              </Field>
            </Grid>
            <div className="kdx-inline">
              {f.pixels && (
                <span className="kdx-picture-px">
                  {f.pixels[0]} × {f.pixels[1]} pixels
                </span>
              )}
              <span className="kdx-spacer" />
              <Button
                disabled={!f.original}
                onClick={() => {
                  if (!f.original) return;
                  const [w, h] = fitSize(f.original[0], f.original[1], true);
                  set({ width: w, height: h });
                }}
              >
                Reset
              </Button>
            </div>
          </div>
        </Section>
      )}
    </Sheet>
  );
};

registerDialog("pictureSize", PictureSizeDialog);
