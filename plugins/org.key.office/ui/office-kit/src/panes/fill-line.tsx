// Format Shape's fill and line building blocks, shared by Word's and PowerPoint's Format Shape
// panes (egui format_shape.rs, fillui.rs): the fill radios with solid (colour, transparency) and
// gradient editors (presets, type, direction, angle, stops, rotate with shape), the transparency
// row, preset selects that show "Mixed" or "Custom", and the colour maths the presets use. The
// fill model is the editor-neutral `ShapeFill` (hex colours, 0–100 % transparencies and stop
// positions); each editor maps it to its own command's parameters.
import "./fill-line.css";
import { useRef, useState, type ReactNode } from "react";
import { Check, Choice, NumField, Radios, Row, type Option } from "../dialogs/form";
import { ColorInput, DEFAULT_THEME, normalizeHex } from "../dialogs/color";
import { Glyph, PaneButton, PaneSection } from "./kit";

export interface GradStop {
  pos: number;
  color: string;
  transparency?: number;
}
export type GradientKind = "linear" | "radial" | "rectangular" | "path";
export type ShapeFill =
  | null
  | { type: "solid"; color: string; transparency?: number }
  | { type: "gradient"; stops: GradStop[]; kind: GradientKind; angle?: number; scaled?: boolean; focus?: number[]; tile?: number[] | null; rotateWithShape?: boolean };
export type Gradient = Extract<ShapeFill, { type: "gradient" }>;
export type SolidFillValue = Extract<ShapeFill, { type: "solid" }>;

/** `RRGGBB` (no `#`) of any colour field value. */
export const hex = (c: string) => (normalizeHex(c) ?? "#000000").slice(1);
/** `#RRGGBB` of any colour field value. */
export const css = (c: string) => normalizeHex(c) ?? "#000000";

// ── colour maths for the presets (Office's tint/shade, as the engines' `Rgb::modified`) ──

function rgbOf(c: string): [number, number, number] {
  const h = hex(c);
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
}
function toHex([r, g, b]: number[]): string {
  return [r, g, b].map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0")).join("").toUpperCase();
}
function hsl([r, g, b]: number[]): [number, number, number] {
  const [R, G, B] = [r / 255, g / 255, b / 255];
  const max = Math.max(R, G, B), min = Math.min(R, G, B);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === R ? (G - B) / d + (G < B ? 6 : 0) : max === G ? (B - R) / d + 2 : (R - G) / d + 4;
  return [h / 6, s, l];
}
function rgbFromHsl([h, s, l]: number[]): number[] {
  if (s === 0) return [l * 255, l * 255, l * 255];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const f = (t: number) => {
    t = (t + 1) % 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return [f(h + 1 / 3) * 255, f(h) * 255, f(h - 1 / 3) * 255];
}
/** `tint` toward white, `shade` toward black, `lumMod`/`lumOff` on HSL lightness (`RRGGBB` out). */
export function modified(c: string, how: "tint" | "shade" | "lumMod" | "lumOff", v: number): string {
  const rgb = rgbOf(c);
  if (how === "tint") return toHex(rgb.map((x) => x + (255 - x) * (1 - v)));
  if (how === "shade") return toHex(rgb.map((x) => x * v));
  const [h, s, l] = hsl(rgb);
  return toHex(rgbFromHsl([h, s, Math.min(1, Math.max(0, how === "lumMod" ? l * v : l + v))]));
}

/** Theme accent `i` (0–5) of `theme` (dark 1 … accent 6), `RRGGBB`. */
export const accent = (theme: string[], i: number) => hex(theme[4 + i] ?? DEFAULT_THEME[4 + i] ?? "#4472C4");

const PRESET_STYLES = ["Soft", "Lit from Top", "Deep", "Lit from Bottom", "Center Glow"];
/** Office's preset gradients: five styles of each theme accent. */
export function presets(theme: string[]): { fill: Gradient; name: string }[] {
  const out: { fill: Gradient; name: string }[] = [];
  const lin = (stops: [number, string][]): Gradient => ({ type: "gradient", stops: stops.map(([pos, color]) => ({ pos, color })), kind: "linear", angle: 90, scaled: false, rotateWithShape: true });
  for (let style = 0; style < 5; style++)
    for (let i = 0; i < 6; i++) {
      const c = accent(theme, i);
      const fill: Gradient =
        style === 0 ? lin([[0, modified(c, "tint", 0.2)], [100, modified(c, "tint", 0.6)]])
        : style === 1 ? lin([[0, modified(c, "tint", 0.4)], [50, c], [100, modified(c, "shade", 0.75)]])
        : style === 2 ? lin([[0, c], [100, modified(c, "shade", 0.5)]])
        : style === 3 ? lin([[0, modified(c, "shade", 0.75)], [50, c], [100, modified(c, "tint", 0.4)]])
        : { type: "gradient", stops: [{ pos: 0, color: modified(c, "tint", 0.4) }, { pos: 100, color: modified(c, "shade", 0.75) }], kind: "radial", focus: [50, 50, 50, 50], rotateWithShape: true };
      out.push({ fill, name: `${PRESET_STYLES[style]}, Accent ${i + 1}` });
    }
  return out;
}

/** Format Shape's Gradient fill start: theme accent 1 lightened (Office 365), linear down, scaled. */
export function defaultGradient(theme: string[]): Gradient {
  const a = accent(theme, 0);
  const lighter = (off: number) => modified(modified(a, "lumMod", 1 - off), "lumOff", off);
  return { type: "gradient", stops: [[0, 0.95], [74, 0.55], [83, 0.55], [100, 0.7]].map(([pos, off]) => ({ pos, color: lighter(off), transparency: 0 })), kind: "linear", angle: 90, scaled: true, rotateWithShape: true };
}

const LINEAR_DIRECTIONS = [45, 90, 135, 0, 180, 315, 270, 225];
const LINEAR_NAMES: Record<number, string> = {
  0: "Linear Right",
  45: "Linear Diagonal - Top Left to Bottom Right",
  90: "Linear Down",
  135: "Linear Diagonal - Top Right to Bottom Left",
  180: "Linear Left",
  225: "Linear Diagonal - Bottom Right to Top Left",
  270: "Linear Up",
  315: "Linear Diagonal - Bottom Left to Top Right",
};
const PATH_DIRECTIONS = [[100, 100, 0, 0], [0, 100, 100, 0], [50, 50, 50, 50], [100, 0, 0, 100], [0, 0, 100, 100]];
const pathName = (f: number[]) =>
  ({ "0,0,100,100": "From Top Left Corner", "100,0,0,100": "From Top Right Corner", "0,100,100,0": "From Bottom Left Corner", "100,100,0,0": "From Bottom Right Corner" })[f.map(Math.round).join(",")] ?? "From Center";
/** The tile rectangle Word gives a radial or rectangular gradient starting at a corner. */
const CORNERS: [string, number[]][] = [
  ["100,100,0,0", [0, 0, -100, -100]],
  ["0,100,100,0", [-100, 0, 0, -100]],
  ["100,0,0,100", [0, -100, -100, 0]],
  ["0,0,100,100", [-100, -100, 0, 0]],
];
const cornerTile = (focus: number[]) => CORNERS.find(([k]) => k === focus.join(","))?.[1] ?? null;

/** A CSS picture of a fill for tiles (the document's angle runs clockwise from left-to-right). */
export function fillCss(f: Gradient): string {
  const stops = [...f.stops].sort((a, b) => a.pos - b.pos).map((s) => `color-mix(in srgb, ${css(s.color)} ${100 - (s.transparency ?? 0)}%, transparent) ${s.pos}%`).join(", ");
  if (f.kind === "linear") return `linear-gradient(${(f.angle ?? 90) + 90}deg, ${stops})`;
  const [l, t] = f.focus ?? [50, 50, 50, 50];
  return `${f.kind === "rectangular" ? "radial-gradient(closest-side" : "radial-gradient(circle"} at ${l}% ${t}%, ${stops})`;
}

// ── blocks ──────────────────────────────────────────────────────────────

/** A raised card of rows (one Format Shape section's controls). */
export function ShapeGroup({ children }: { children: ReactNode }) {
  return <div className="kdxp-shape-group">{children}</div>;
}

/** More fill kinds after Gradient (PowerPoint: picture, pattern, slide background, automatic). */
export interface MoreFills {
  options: Option<number>[];
  /** The one of `options` that is current (its editor is `body`). */
  current?: number;
  onPick: (kind: number) => void;
  body?: ReactNode;
}

/** The fill radios (No / Solid / Gradient, and `more`) with the current kind's editor. */
export function FillSection({ title = "Fill", fill, mixed, theme, apply, more }: { title?: ReactNode; fill: ShapeFill; mixed: boolean; theme: string[]; apply: (f: ShapeFill) => void; more?: MoreFills }) {
  const own = mixed ? -1 : !fill ? 0 : fill.type === "solid" ? 1 : 2;
  const kind = more?.current ?? own;
  const pick = (k: number) => {
    if (k === kind && !mixed) return;
    if (k > 2) return more?.onPick(k);
    const main = fill?.type === "solid" ? fill.color : fill?.type === "gradient" ? (fill.stops[Math.floor(fill.stops.length / 2)]?.color ?? accent(theme, 0)) : accent(theme, 0);
    apply(k === 1 ? { type: "solid", color: hex(main), transparency: 0 } : k === 2 ? defaultGradient(theme) : null);
  };
  const options: Option<number>[] = [{ value: 0, label: "No fill" }, { value: 1, label: "Solid fill" }, { value: 2, label: "Gradient fill" }, ...(more?.options ?? [])];
  const plain = more?.current == null || more.current <= 2;
  return (
    <PaneSection title={title}>
      <ShapeGroup>
        <Radios value={kind} onChange={pick} options={options} />
        {plain && !mixed && fill?.type === "solid" && <SolidFill fill={fill} apply={apply} />}
        {plain && !mixed && fill?.type === "gradient" && <GradientFill g={fill} theme={theme} apply={apply} />}
        {more?.body}
      </ShapeGroup>
    </PaneSection>
  );
}

/** Transparency as a slider and a number (0–100 %); a drag applies once, when it ends. */
export function TransparencyRow({ value, onCommit, label = "Transparency", disabled }: { value: number; onCommit: (percent: number) => void; label?: string; disabled?: boolean }) {
  const [drag, setDrag] = useState<number | null>(null);
  const shown = drag ?? value;
  const commit = (t: number) => {
    setDrag(null);
    if (t !== value) onCommit(t);
  };
  return (
    <Row label={label} disabled={disabled}>
      <input
        type="range"
        className="kdxp-shape-range"
        min={0}
        max={100}
        step={1}
        value={shown}
        disabled={disabled}
        aria-label={label}
        onChange={(e) => setDrag(Number(e.target.value))}
        onPointerUp={(e) => commit(Number((e.target as HTMLInputElement).value))}
        onKeyUp={(e) => commit(Number((e.target as HTMLInputElement).value))}
      />
      <NumField value={shown} onChange={commit} min={0} max={100} unit="%" digits={0} width={44} disabled={disabled} />
    </Row>
  );
}

export function SolidFill({ fill, apply, label = "Fill color" }: { fill: SolidFillValue; apply: (f: ShapeFill) => void; label?: string }) {
  return (
    <>
      <Row label="Color">
        <ColorInput value={css(fill.color)} empty={null} label={label} onChange={(c) => c.startsWith("#") && apply({ ...fill, color: hex(c) })} />
      </Row>
      <TransparencyRow value={fill.transparency ?? 0} onCommit={(t) => apply({ ...fill, transparency: t })} />
    </>
  );
}

const TYPES: Option<GradientKind>[] = [
  { value: "linear", label: "Linear" },
  { value: "radial", label: "Radial" },
  { value: "rectangular", label: "Rectangular" },
  { value: "path", label: "Path" },
];

export function GradientFill({ g, theme, apply, rotateWithShape = true }: { g: Gradient; theme: string[]; apply: (f: ShapeFill) => void; /** Offer "Rotate with shape" (not for slide backgrounds). */ rotateWithShape?: boolean }) {
  const named = presets(theme);
  const withKind = (kind: GradientKind, extra: Partial<Gradient> = {}): Gradient => {
    const next: Gradient = { ...g, kind, ...extra };
    if (kind === "linear") {
      next.angle = extra.angle ?? g.angle ?? 90;
      next.scaled = g.kind === "linear" ? g.scaled : true;
      delete next.focus;
    } else next.focus = kind === "path" ? [50, 50, 50, 50] : extra.focus ?? g.focus ?? [50, 50, 50, 50];
    return next;
  };
  const directions: { fill: Gradient; name: string }[] =
    g.kind === "linear"
      ? LINEAR_DIRECTIONS.map((angle) => ({ fill: { ...withKind("linear", { angle }), tile: null }, name: LINEAR_NAMES[angle] ?? "Linear" }))
      : PATH_DIRECTIONS.map((focus) => ({ fill: { ...withKind(g.kind, { focus }), tile: cornerTile(focus) }, name: pathName(focus) }));
  return (
    <>
      <Row label="Preset gradients">
        <TileMenu label="Preset gradients" tiles={named} columns={6} onPick={apply} />
      </Row>
      <Row label="Type">
        <Choice value={g.kind} options={TYPES} onChange={(k) => k !== g.kind && apply(withKind(k))} />
      </Row>
      {g.kind !== "path" && (
        <Row label="Direction">
          <TileMenu label="Direction" tiles={directions} columns={g.kind === "linear" ? 4 : 5} onPick={apply} />
        </Row>
      )}
      {g.kind === "linear" && (
        <Row label="Angle">
          <NumField value={g.angle ?? 90} onChange={(a) => a !== g.angle && apply({ ...g, angle: a })} min={0} max={359.9} step={1} unit="°" digits={1} width={56} />
        </Row>
      )}
      <StopsEditor g={g} apply={apply} />
      {rotateWithShape && (
        <Row>
          <Check checked={g.rotateWithShape ?? true} onChange={(on) => apply({ ...g, rotateWithShape: on })} label="Rotate with shape" />
        </Row>
      )}
    </>
  );
}

/** A button that drops a grid of gradient tiles; picking one applies it and closes the grid. */
export function TileMenu({ label, tiles, columns, onPick }: { label: string; tiles: { fill: Gradient; name: string }[]; columns: number; onPick: (f: Gradient) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="kdxp-shape-menu" onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setOpen(false)}>
      <PaneButton aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        {label}
        <Glyph name="chevronDown" size={10} />
      </PaneButton>
      {open && (
        <div className="kdxp-shape-tiles" role="menu" aria-label={label} style={{ gridTemplateColumns: `repeat(${columns}, 28px)` }} onKeyDown={(e) => e.key === "Escape" && setOpen(false)}>
          {tiles.map((t) => (
            <button
              key={t.name}
              type="button"
              role="menuitem"
              className="kdxp-shape-tile"
              title={t.name}
              aria-label={t.name}
              style={{ background: fillCss(t.fill) }}
              onClick={() => {
                setOpen(false);
                onPick(t.fill);
              }}
            />
          ))}
        </div>
      )}
    </span>
  );
}

/** The gradient stops bar: click the bar to add a stop, drag a stop to move it (applied on release), pick one to edit it. */
export function StopsEditor({ g, apply }: { g: Gradient; apply: (f: ShapeFill) => void }) {
  const sorted = [...g.stops].sort((a, b) => a.pos - b.pos);
  const [selected, setSelected] = useState(0);
  const [moving, setMoving] = useState<{ index: number; pos: number } | null>(null);
  const bar = useRef<HTMLDivElement>(null);
  const shown = sorted.map((s, i) => (moving?.index === i ? { ...s, pos: moving.pos } : s));
  const at = Math.min(selected, shown.length - 1);
  const stop = shown[at];
  const posAt = (clientX: number) => {
    const r = bar.current!.getBoundingClientRect();
    return Math.round(Math.min(100, Math.max(0, ((clientX - r.left) / r.width) * 100)));
  };
  const write = (stops: GradStop[], select?: number) => {
    const order = stops.map((s, i) => ({ s, i })).sort((a, b) => a.s.pos - b.s.pos);
    if (select != null) setSelected(order.findIndex((o) => o.i === select));
    apply({ ...g, stops: order.map((o) => o.s) });
  };
  const change = (patch: Partial<GradStop>) => write(sorted.map((s, i) => (i === at ? { ...s, ...patch } : s)), at);
  const add = (pos: number) => {
    if (sorted.length >= 10) return;
    const right = sorted.find((s) => s.pos >= pos) ?? sorted[sorted.length - 1];
    write([...sorted, { pos, color: right?.color ?? "FFFFFF", transparency: right?.transparency ?? 0 }], sorted.length);
  };
  const remove = () => {
    if (sorted.length <= 2) return;
    setSelected(Math.max(0, at - 1));
    apply({ ...g, stops: sorted.filter((_, i) => i !== at) });
  };
  return (
    <div className="kdxp-shape-stops">
      <span className="kdxp-shape-caption">Gradient stops</span>
      <div className="kdxp-shape-stops-row">
        <div
          ref={bar}
          className="kdxp-shape-bar"
          style={{ background: fillCss({ ...g, kind: "linear", angle: 0, stops: shown }) }}
          title="Click to add a stop"
          onPointerDown={(e) => e.target === e.currentTarget && add(posAt(e.clientX))}
        >
          {shown.map((s, i) => (
            <button
              key={i}
              type="button"
              className="kdxp-shape-stop"
              aria-label={`Stop ${i + 1} of ${shown.length}, ${Math.round(s.pos)}%`}
              aria-pressed={i === at}
              style={{ left: `${s.pos}%`, background: css(s.color) }}
              onPointerDown={(e) => {
                e.stopPropagation();
                (e.target as HTMLElement).setPointerCapture(e.pointerId);
                setSelected(i);
                setMoving({ index: i, pos: s.pos });
              }}
              onPointerMove={(e) => moving?.index === i && setMoving({ index: i, pos: posAt(e.clientX) })}
              onPointerUp={() => {
                if (moving && moving.pos !== sorted[i]!.pos) write(sorted.map((x, j) => (j === i ? { ...x, pos: moving.pos } : x)), i);
                setMoving(null);
              }}
              onKeyDown={(e) => {
                if (e.key === "Delete" || e.key === "Backspace") remove();
                if (e.key === "ArrowLeft" || e.key === "ArrowRight") change({ pos: Math.min(100, Math.max(0, s.pos + (e.key === "ArrowLeft" ? -1 : 1))) });
              }}
            />
          ))}
        </div>
        <button type="button" className="kdxp-icon" aria-label="Add gradient stop" title="Add gradient stop" disabled={sorted.length >= 10} onClick={() => add(Math.round(((sorted[at]?.pos ?? 0) + (sorted[at + 1]?.pos ?? 100)) / 2))}>
          <Glyph name="plus" size={11} />
        </button>
        <button type="button" className="kdxp-icon" aria-label="Remove gradient stop" title="Remove gradient stop" disabled={sorted.length <= 2} onClick={remove}>
          <Glyph name="trash" size={11} />
        </button>
      </div>
      {stop && (
        <>
          <Row label="Color">
            <ColorInput value={css(stop.color)} empty={null} label="Stop color" onChange={(c) => c.startsWith("#") && change({ color: hex(c) })} />
          </Row>
          <Row label="Position">
            <NumField value={stop.pos} onChange={(pos) => change({ pos })} min={0} max={100} unit="%" digits={0} width={52} />
          </Row>
          <Row label="Transparency">
            <NumField value={stop.transparency ?? 0} onChange={(transparency) => change({ transparency })} min={0} max={100} unit="%" digits={0} width={52} />
          </Row>
        </>
      )}
    </div>
  );
}

// ── line ────────────────────────────────────────────────────────────────

const named = (pairs: string[][]): Option<string>[] => pairs.map(([label, value]) => ({ value: value!, label: label! }));
/** Office's dash types (`prstDash`). */
export const DASHES: Option<string>[] = named([
  ["Solid", "solid"],
  ["Round Dot", "dot"],
  ["Square Dot", "sysDot"],
  ["Dash", "dash"],
  ["Dash Dot", "dashDot"],
  ["Long Dash", "lgDash"],
  ["Long Dash Dot", "lgDashDot"],
  ["Long Dash Dot Dot", "lgDashDotDot"],
  ["System Dash", "sysDash"],
  ["System Dash Dot", "sysDashDot"],
  ["System Dash Dot Dot", "sysDashDotDot"],
]);
/** Cap types as Word's `a:ln cap` names them. */
export const CAPS: Option<string>[] = [
  { value: "flat", label: "Flat" },
  { value: "rnd", label: "Round" },
  { value: "sq", label: "Square" },
];

/** A select that shows "Mixed" or "Custom" when the current value is none of the options. */
export function PresetSelect({ value, options, mixed, custom, onChange, disabled }: { value: string; options: Option<string>[]; mixed?: boolean; custom?: string; onChange: (v: string) => void; disabled?: boolean }) {
  const known = !mixed && options.some((o) => o.value === value);
  const shown = known ? value : "";
  const all = known ? options : [{ value: "", label: mixed ? "Mixed" : value === "" ? "—" : (custom ?? "Custom"), disabled: true }, ...options];
  return <Choice value={shown} options={all} onChange={(v) => v && v !== value && onChange(v)} disabled={disabled} />;
}
