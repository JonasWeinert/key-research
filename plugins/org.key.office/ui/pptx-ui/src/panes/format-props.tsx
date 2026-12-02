// Format Shape › Size & Properties (size, rotation, scale, lock aspect ratio, position, alt text),
// Text Box (alignment, direction, autofit, margins, wrap, columns), Text Options (text fill,
// transparency, outline, shadow, transform) and Picture (corrections, colour, transparency, crop).
// Frame, text box and text colour come from the patch, blank where the selected shapes differ.
import { useEffect, useRef, useState } from "react";
import { Check, Choice, NumField, Radios, Row, type Option } from "@key/office-kit/dialogs/form";
import { Check as TriCheck } from "@key/office-kit/dialogs/fields";
import { ColorInput } from "@key/office-kit/dialogs/color";
import { PresetSelect, TransparencyRow, css } from "@key/office-kit/panes/fill-line";
import { PaneButton, read, useLive } from "@key/office-kit/panes/kit";
import type { EditorController } from "@key/office-kit/state/editor";
import { firstRun, frameField, pictureAdjust, presetLabel, selectionTextBox } from "./model";
import { remember, remembered } from "./common";
import { Group, MaybeLength, MaybeNum, SliderRow } from "./fields";
import type { Inspected, Run } from "./format-shape";

// ── Size & Properties ───────────────────────────────────────────────────

/** The size a shape had when the pane first showed it: Scale is measured from it (as the Size and
 *  Position dialog does), for the session. */
const scaleBase = new Map<number, { w: number; h: number }>();

export function SizeTab({ data, run, hasText }: { data: Inspected; run: Run; hasText: boolean }) {
  const id = Number(data.shape.id);
  const { box } = data;
  const rotation = Number(data.format?.rotation ?? (data.shape.xfrm as { rot?: number } | null)?.rot ?? 0);
  if (!scaleBase.has(id)) scaleBase.set(id, { w: box.w, h: box.h });
  const base = scaleBase.get(id)!;
  const [lock, setLock] = useState<boolean>(() => remembered("fs.lockAspect", false));
  const [center, setCenter] = useState<boolean>(() => remembered("fs.fromCenter", false));
  const single = (data.format?.count ?? 1) <= 1;
  const size = (p: Record<string, unknown>) => void run("shape.sizePosition", lock ? { ...p, lockAspect: true } : p);
  const [dx, dy] = center && single ? [box.w / 2, box.h / 2] : [0, 0];
  const pct = (cur: number, b: number) => (b > 0 ? Math.round((cur / b) * 1000) / 10 : 100);
  // The first shape's frame, blank where the selected shapes differ (a value typed there applies to all).
  const f = data.format;
  const [h, w, rot] = [frameField(f, "h", box.h), frameField(f, "w", box.w), frameField(f, "rotation", Math.round(rotation * 10) / 10)];
  const [x, y] = [frameField(f, "x", box.x + dx), frameField(f, "y", box.y + dy)];
  return (
    <>
      <Group title="Size">
        <Row label="Height">
          <MaybeLength value={h} min={0} onChange={(v) => (h == null || Math.abs(v - box.h) > 0.005) && size({ h: v })} />
        </Row>
        <Row label="Width">
          <MaybeLength value={w} min={0} onChange={(v) => (w == null || Math.abs(v - box.w) > 0.005) && size({ w: v })} />
        </Row>
        <Row label="Rotation">
          <MaybeNum value={rot} onChange={(v) => (rot == null || v !== rotation) && void run("shape.sizePosition", { rot: v })} min={-3600} max={3600} step={1} unit="°" digits={1} width={64} />
        </Row>
        <Row label="Scale Height" disabled={!single}>
          <NumField value={pct(box.h, base.h)} disabled={!single} onChange={(v) => v > 0 && v !== pct(box.h, base.h) && size({ h: (base.h * v) / 100 })} min={1} max={10000} step={1} unit="%" digits={1} width={64} />
        </Row>
        <Row label="Scale Width" disabled={!single}>
          <NumField value={pct(box.w, base.w)} disabled={!single} onChange={(v) => v > 0 && v !== pct(box.w, base.w) && size({ w: (base.w * v) / 100 })} min={1} max={10000} step={1} unit="%" digits={1} width={64} />
        </Row>
        <Row>
          <Check checked={lock} onChange={(on) => (setLock(on), remember("fs.lockAspect", on))} label="Lock aspect ratio" />
        </Row>
      </Group>
      <Group title="Position">
        <Row label="Horizontal">
          <MaybeLength value={x} min={-100000} onChange={(v) => (x == null || Math.abs(v - box.x - dx) > 0.005) && void run("shape.sizePosition", { x: v - dx })} />
        </Row>
        <Row label="Vertical">
          <MaybeLength value={y} min={-100000} onChange={(v) => (y == null || Math.abs(v - box.y - dy) > 0.005) && void run("shape.sizePosition", { y: v - dy })} />
        </Row>
        <Row label="From" disabled={!single}>
          <Choice
            value={center && single ? "center" : "corner"}
            disabled={!single}
            options={[
              { value: "corner", label: "Top Left Corner" },
              { value: "center", label: "Center" },
            ]}
            onChange={(v) => (setCenter(v === "center"), remember("fs.fromCenter", v === "center"))}
          />
        </Row>
      </Group>
      {hasText && <TextBoxSection data={data} run={run} />}
      <AltText data={data} run={run} />
    </>
  );
}

function AltText({ data, run }: { data: Inspected; run: Run }) {
  const stored = String(data.shape.descr ?? "");
  const decorative = data.shape.decorative === true;
  const [text, setText] = useState(stored);
  const edited = useRef(false);
  useEffect(() => {
    if (!edited.current) setText(stored);
  }, [stored]);
  const commit = () => {
    edited.current = false;
    if (text !== stored) void run("shape.altText", { text, decorative });
  };
  return (
    <Group title="Alt Text">
      <textarea
        className="kdxp-text kpxp-alt"
        aria-label="Alt text"
        placeholder={decorative ? "Marked as decorative" : "Describe this object for someone who can't see it"}
        value={text}
        rows={3}
        disabled={decorative}
        onChange={(e) => {
          edited.current = true;
          setText(e.target.value);
        }}
        onBlur={commit}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") {
            edited.current = false;
            setText(stored);
          }
        }}
      />
      <Row>
        <Check checked={decorative} onChange={(on) => void run("shape.altText", { text: on ? "" : text, decorative: on })} label="Mark as decorative" />
      </Row>
    </Group>
  );
}

// ── Text Box ────────────────────────────────────────────────────────────

const ANCHORS: Option<string>[] = [
  { value: "top", label: "Top" },
  { value: "middle", label: "Middle" },
  { value: "bottom", label: "Bottom" },
];
const DIRECTIONS: Option<string>[] = [
  { value: "horizontal", label: "Horizontal" },
  { value: "rotate90", label: "Rotate all text 90°" },
  { value: "rotate270", label: "Rotate all text 270°" },
  { value: "stacked", label: "Stacked" },
];
const AUTOFITS: Option<string>[] = [
  { value: "none", label: "Do not Autofit" },
  { value: "shrink", label: "Shrink text on overflow" },
  { value: "resize", label: "Resize shape to fit text" },
];

/** The text box's settings: the patch's resolved body (what is drawn: the layout's anchor and
 *  insets included), blank and "Mixed" where the selected shapes' bodies differ. */
export function TextBoxSection({ data, run }: { data: Inspected; run: Run }) {
  const tb = selectionTextBox(data.format, data.shape);
  const m = tb.mixed;
  const margin = (key: keyof typeof tb.margins) => (
    <Row label={`${key.charAt(0).toUpperCase()}${key.slice(1)} margin`}>
      <MaybeLength value={m ? null : tb.margins[key]} min={0} onChange={(v) => (m || Math.abs(v - tb.margins[key]) > 0.005) && void run("format.margins", { [key]: Math.max(0, v) })} />
    </Row>
  );
  return (
    <Group title="Text Box">
      <Row label="Vertical alignment">
        <PresetSelect value={m ? "" : tb.anchor} options={ANCHORS} mixed={m} onChange={(anchor) => void run("format.anchor", { anchor })} />
      </Row>
      <Row label="Text direction">
        <PresetSelect value={m ? "" : tb.direction} options={DIRECTIONS} mixed={m} onChange={(dir) => void run("format.direction", { dir })} />
      </Row>
      <Radios value={m ? "" : tb.autofit} options={AUTOFITS} onChange={(mode) => (m || mode !== tb.autofit) && void run("format.autofit", { mode })} />
      {margin("left")}
      {margin("right")}
      {margin("top")}
      {margin("bottom")}
      <Row>
        {m ? <TriCheck checked={null} onChange={(on) => void run("format.wrap", { on })} label="Wrap text in shape" /> : <Check checked={tb.wrap} onChange={(on) => void run("format.wrap", { on })} label="Wrap text in shape" />}
      </Row>
      <Row label="Columns">
        <MaybeNum value={m ? null : tb.columns} onChange={(count) => (m || count !== tb.columns) && void run("format.columns", { count: Math.round(count) })} min={1} max={16} step={1} digits={0} width={44} />
      </Row>
      <Row label="Spacing" disabled={!m && tb.columns < 2}>
        <MaybeLength value={m ? null : tb.spacing} min={0} disabled={!m && tb.columns < 2} onChange={(spacing) => (m || Math.abs(spacing - tb.spacing) > 0.005) && void run("format.columns", { spacing })} />
      </Row>
    </Group>
  );
}

// ── Text Options ────────────────────────────────────────────────────────

export function TextFillTab({ data, run }: { data: Inspected; run: Run }) {
  const r = firstRun(data.shape.text, data.theme);
  const outline = r.outline;
  // The selection's resolved text colour (blank where it is mixed), else the first run's.
  const color = data.text ? (data.text.color ? css(data.text.color) : "") : css(r.color);
  return (
    <>
      <Group title="Text Fill">
        <Row label="Color">
          <ColorInput value={color} empty="auto" label="Text color" onChange={(c) => void run("format.color", { color: c.startsWith("#") ? c : "tx1" })} />
        </Row>
        <TransparencyRow value={r.transparency} onCommit={(t) => void run("format.textTransparency", { value: t / 100 })} />
      </Group>
      <Group title="Text Outline">
        <Radios
          value={outline ? 1 : 0}
          options={[
            { value: 0, label: "No line" },
            { value: 1, label: "Solid line" },
          ]}
          onChange={(v) => void run("format.textOutline", v ? { color: r.color === "#FFFFFF" ? "#000000" : r.color, width: 0.75 } : {})}
        />
        {outline && (
          <>
            <Row label="Color">
              <ColorInput value={css(outline.color)} empty="none" emptyLabel="No Outline" label="Outline color" onChange={(c) => void run("format.textOutline", c.startsWith("#") ? { color: c, width: outline.width } : {})} />
            </Row>
            <Row label="Width">
              <NumField value={outline.width} onChange={(width) => width !== outline.width && void run("format.textOutline", { color: outline.color, width })} min={0.25} max={100} step={0.25} unit="pt" digits={2} width={56} />
            </Row>
          </>
        )}
      </Group>
    </>
  );
}

const WARPS = [
  "textNoShape", "textPlain", "textStop", "textTriangle", "textTriangleInverted", "textChevron", "textChevronInverted", "textRingInside", "textRingOutside",
  "textArchUp", "textArchDown", "textCircle", "textButton", "textArchUpPour", "textArchDownPour", "textCirclePour", "textButtonPour",
  "textCurveUp", "textCurveDown", "textCanUp", "textCanDown", "textWave1", "textWave2", "textDoubleWave1", "textWave4",
  "textInflate", "textDeflate", "textInflateBottom", "textDeflateBottom", "textInflateTop", "textDeflateTop", "textDeflateInflate", "textDeflateInflateDeflate",
  "textFadeRight", "textFadeLeft", "textFadeUp", "textFadeDown", "textSlantUp", "textSlantDown", "textCascadeUp", "textCascadeDown",
];
const warpLabel = (w: string) => (w === "textNoShape" ? "No Transform" : presetLabel(w.replace(/^text/, "")));

export function TextEffectsTab({ data, run }: { data: Inspected; run: Run }) {
  const r = firstRun(data.shape.text, data.theme);
  const tb = selectionTextBox(data.format, data.shape);
  const warp = tb.warp;
  const options: Option<string>[] = (WARPS.includes(warp) ? WARPS : [...WARPS, warp]).map((w) => ({ value: w, label: warpLabel(w) }));
  return (
    <>
      <Group title="Shadow">
        <Row>
          <Check checked={r.shadow} onChange={(on) => void run("format.textShadow", { on })} label="Text shadow" />
        </Row>
      </Group>
      <Group title="Transform">
        <Row label="Warp">
          <PresetSelect value={tb.mixed ? "" : warp} options={options} mixed={tb.mixed} onChange={(preset) => void run("format.textWarp", { preset: preset === "textNoShape" ? "none" : preset })} />
        </Row>
      </Group>
    </>
  );
}

// ── Picture ─────────────────────────────────────────────────────────────

export function PictureTab({ editor, data, run }: { editor: EditorController; data: Inspected; run: Run }) {
  const p = pictureAdjust(data.shape.kind);
  const { data: recolors } = useLive(editor, () => read<{ id: string; label: string }[]>(editor, "picture.recolors"), [], 2000);
  const [recolor, setRecolor] = useState<string>(() => remembered(`fs.recolor.${String(data.shape.id)}`, p?.grayscale ? "grayscale" : ""));
  if (!p) return null;
  const adjust = (q: Record<string, unknown>) => void run("picture.adjust", q);
  const crop = (side: keyof typeof p.crop, v: number) => v !== p.crop[side] && void run("picture.crop", { [side]: Math.min(0.99, Math.max(0, v / 100)) });
  const recolorOptions: Option<string>[] = [{ value: "", label: "Choose…", disabled: true }, ...(recolors ?? [{ id: "none", label: "No Recolor" }, { id: "grayscale", label: "Grayscale" }, { id: "sepia", label: "Sepia" }, { id: "washout", label: "Washout" }]).map((r) => ({ value: r.id, label: r.label }))];
  return (
    <>
      <Group title="Picture Corrections">
        <SliderRow label="Brightness" value={p.brightness} min={-100} max={100} unit="%" onCommit={(v) => adjust({ brightness: v / 100 })} />
        <SliderRow label="Contrast" value={p.contrast} min={-100} max={100} unit="%" onCommit={(v) => adjust({ contrast: v / 100 })} />
      </Group>
      <Group title="Picture Color">
        <SliderRow label="Saturation" value={p.saturation} min={0} max={400} unit="%" onCommit={(v) => adjust({ saturation: v / 100 })} />
        <Row label="Recolor">
          <Choice
            value={recolor}
            options={recolorOptions}
            onChange={(preset) => {
              setRecolor(preset);
              remember(`fs.recolor.${String(data.shape.id)}`, preset);
              void run("picture.recolor", { preset });
            }}
          />
        </Row>
      </Group>
      <Group title="Picture Transparency">
        <TransparencyRow value={p.transparency} onCommit={(t) => adjust({ transparency: t / 100 })} />
      </Group>
      <Group title="Crop">
        {(["left", "right", "top", "bottom"] as const).map((side) => (
          <Row key={side} label={`${side.charAt(0).toUpperCase()}${side.slice(1)}`}>
            <NumField value={p.crop[side]} onChange={(v) => crop(side, v)} min={0} max={99} step={1} unit="%" digits={1} width={56} />
          </Row>
        ))}
      </Group>
      <div className="kdxp-actions">
        <PaneButton
          onClick={() => {
            setRecolor("");
            void run("picture.reset", {});
          }}
        >
          Reset Picture
        </PaneButton>
      </div>
    </>
  );
}
