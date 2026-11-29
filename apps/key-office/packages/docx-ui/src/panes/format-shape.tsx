// Format Shape pane (egui format_shape.rs): the selected shapes' or drawing canvases' fill (none,
// solid with transparency, gradient with presets, type, direction, angle, stops and rotate with
// shape), line (none or solid: colour, width, dash and cap) and Layout & Properties (size,
// rotation, and a text box's vertical alignment and text direction). Every change runs the
// shape command; a drag applies once, when it ends, so it undoes in one step.
import "./format-shape.css";
import { useRef, useState } from "react";
import type { EditorController } from "../state/editor";
import { useEditorState } from "../state/editor";
import { Check, Choice, NumField, Radios, Row, type Option } from "../dialogs/b/kit";
import { ColorInput, DEFAULT_THEME, normalizeHex } from "../dialogs/shared";
import { Glyph, Notice, pane, PaneButton, PaneSection, Placeholder, useLive } from "./kit";
import { shapeFormat } from "./selected-object";

// ── what the pane shows (host `query {name: "shape.format"}`, else ./selected-object) ──

export interface GradStop {
  pos: number;
  color: string;
  transparency?: number;
}
export type ShapeFill =
  | null
  | { type: "solid"; color: string; transparency?: number }
  | { type: "gradient"; stops: GradStop[]; kind: GradientKind; angle?: number; scaled?: boolean; focus?: number[]; tile?: number[] | null; rotateWithShape?: boolean };
type GradientKind = "linear" | "radial" | "rectangular" | "path";
export interface ShapeFormat {
  shapes: number;
  fill: ShapeFill;
  fillMixed?: boolean;
  line: { hasLine: boolean | null; color: string | null; width: number; dash: string; dashMixed?: boolean; cap: string; capMixed?: boolean; isCanvas?: boolean } | null;
  layout: { width: number; height: number; rotation: number; textBox: { anchor: string; vert: string; anchorMixed?: boolean; vertMixed?: boolean } | null } | null;
  /** The document's theme colours, dark 1 … accent 6 ("RRGGBB"). */
  theme?: string[];
}

const hex = (c: string) => (normalizeHex(c) ?? "#000000").slice(1);
const css = (c: string) => normalizeHex(c) ?? "#000000";

// ── colour maths for the presets (Word's tint/shade, as the engine's `Rgb::modified`) ──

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
/** `tint` toward white, `shade` toward black, `lumMod`/`lumOff` on HSL lightness. */
function modified(c: string, how: "tint" | "shade" | "lumMod" | "lumOff", v: number): string {
  const rgb = rgbOf(c);
  if (how === "tint") return toHex(rgb.map((x) => x + (255 - x) * (1 - v)));
  if (how === "shade") return toHex(rgb.map((x) => x * v));
  const [h, s, l] = hsl(rgb);
  return toHex(rgbFromHsl([h, s, Math.min(1, Math.max(0, how === "lumMod" ? l * v : l + v))]));
}

const accent = (theme: string[], i: number) => hex(theme[4 + i] ?? DEFAULT_THEME[4 + i] ?? "#4472C4");

const PRESET_STYLES = ["Soft", "Lit from Top", "Deep", "Lit from Bottom", "Center Glow"];
type Gradient = Extract<ShapeFill, { type: "gradient" }>;
function presets(theme: string[]): { fill: Gradient; name: string }[] {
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

/** Format Shape's Gradient fill start: theme accent 1 lightened (Word 365), linear down, scaled. */
function defaultGradient(theme: string[]): Gradient {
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
function fillCss(f: Gradient): string {
  const stops = [...f.stops].sort((a, b) => a.pos - b.pos).map((s) => `color-mix(in srgb, ${css(s.color)} ${100 - (s.transparency ?? 0)}%, transparent) ${s.pos}%`).join(", ");
  if (f.kind === "linear") return `linear-gradient(${(f.angle ?? 90) + 90}deg, ${stops})`;
  const [l, t] = f.focus ?? [50, 50, 50, 50];
  return `${f.kind === "rectangular" ? "radial-gradient(closest-side" : "radial-gradient(circle"} at ${l}% ${t}%, ${stops})`;
}

/** The `shape.fill` params of a fill (engine `shape_fill::params`). */
function fillParams(f: ShapeFill): Record<string, unknown> {
  if (!f) return { color: null };
  if (f.type === "solid") return { color: hex(f.color), transparency: f.transparency ?? 0 };
  const g: Record<string, unknown> = {
    stops: f.stops.map((s) => ({ pos: s.pos, color: hex(s.color), transparency: s.transparency ?? 0 })),
    rotateWithShape: f.rotateWithShape ?? true,
    type: f.kind,
  };
  if (f.tile) g.tile = f.tile;
  if (f.kind === "linear") Object.assign(g, { angle: f.angle ?? 90, scaled: f.scaled ?? false });
  else g.focus = f.focus ?? [50, 50, 50, 50];
  return { gradient: g };
}

// ── pane ────────────────────────────────────────────────────────────────

function FormatShape({ editor }: { editor: EditorController }) {
  // The selection moves without a new revision: follow its handles too.
  const selectionKey = useEditorState((s) => JSON.stringify([s.selection.handles ?? null, s.selection.caret?.page, s.selection.caret?.y, s.selection.caret?.x]));
  const { data, error, reload } = useLive<ShapeFormat | null>(editor, () => shapeFormat(editor), [selectionKey]);
  const [failure, setFailure] = useState<string | null>(null);
  const run = async (id: string, params: unknown) => {
    try {
      setFailure(null);
      const { patch } = await editor.client.run("cmd.run", { doc: editor.state.doc, id, params });
      editor.apply(patch);
    } catch (e) {
      setFailure(e instanceof Error ? e.message : String(e));
    }
    reload();
  };
  if (error) return <Notice tone="bad">{error}</Notice>;
  if (data === undefined) return null;
  if (!data || !data.shapes) return <Placeholder>Select a shape, text box or drawing canvas to format it.</Placeholder>;
  const theme = data.theme?.length ? data.theme.map(css) : DEFAULT_THEME;
  return (
    <div className="kdxp-shape">
      {failure && <Notice tone="bad">{failure}</Notice>}
      <FillSection fill={data.fill} mixed={!!data.fillMixed} theme={theme} apply={(f) => run("shape.fill", fillParams(f))} />
      {data.line && <LineSection line={data.line} theme={theme} run={(p) => run("shape.outline", p)} />}
      {data.layout && <LayoutSection layout={data.layout} run={run} />}
    </div>
  );
}

function FillSection({ fill, mixed, theme, apply }: { fill: ShapeFill; mixed: boolean; theme: string[]; apply: (f: ShapeFill) => void }) {
  const kind = mixed ? -1 : !fill ? 0 : fill.type === "solid" ? 1 : 2;
  const pick = (k: number) => {
    if (k === kind && !mixed) return;
    const main = fill?.type === "solid" ? fill.color : fill?.type === "gradient" ? (fill.stops[Math.floor(fill.stops.length / 2)]?.color ?? accent(theme, 0)) : accent(theme, 0);
    apply(k === 1 ? { type: "solid", color: hex(main), transparency: 0 } : k === 2 ? defaultGradient(theme) : null);
  };
  return (
    <PaneSection title="Fill">
      <div className="kdxp-shape-group">
        <Radios value={kind} onChange={pick} options={[{ value: 0, label: "No fill" }, { value: 1, label: "Solid fill" }, { value: 2, label: "Gradient fill" }]} />
        {!mixed && fill?.type === "solid" && <SolidFill fill={fill} apply={apply} />}
        {!mixed && fill?.type === "gradient" && <GradientFill g={fill} theme={theme} apply={apply} />}
      </div>
    </PaneSection>
  );
}

function SolidFill({ fill, apply }: { fill: Extract<ShapeFill, { type: "solid" }>; apply: (f: ShapeFill) => void }) {
  const [drag, setDrag] = useState<number | null>(null);
  const transparency = drag ?? fill.transparency ?? 0;
  const commit = (t: number) => {
    setDrag(null);
    if (t !== (fill.transparency ?? 0)) apply({ ...fill, transparency: t });
  };
  return (
    <>
      <Row label="Color">
        <ColorInput value={css(fill.color)} empty={null} label="Fill color" onChange={(c) => c.startsWith("#") && apply({ ...fill, color: hex(c) })} />
      </Row>
      <Row label="Transparency">
        <input
          type="range"
          className="kdxp-shape-range"
          min={0}
          max={100}
          step={1}
          value={transparency}
          aria-label="Transparency"
          onChange={(e) => setDrag(Number(e.target.value))}
          onPointerUp={(e) => commit(Number((e.target as HTMLInputElement).value))}
          onKeyUp={(e) => commit(Number((e.target as HTMLInputElement).value))}
        />
        <NumField value={transparency} onChange={commit} min={0} max={100} unit="%" digits={0} width={44} />
      </Row>
    </>
  );
}

const TYPES: Option<GradientKind>[] = [
  { value: "linear", label: "Linear" },
  { value: "radial", label: "Radial" },
  { value: "rectangular", label: "Rectangular" },
  { value: "path", label: "Path" },
];

function GradientFill({ g, theme, apply }: { g: Gradient; theme: string[]; apply: (f: ShapeFill) => void }) {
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
      <Row>
        <Check checked={g.rotateWithShape ?? true} onChange={(on) => apply({ ...g, rotateWithShape: on })} label="Rotate with shape" />
      </Row>
    </>
  );
}

/** A button that drops a grid of gradient tiles; picking one applies it and closes the grid. */
function TileMenu({ label, tiles, columns, onPick }: { label: string; tiles: { fill: Gradient; name: string }[]; columns: number; onPick: (f: Gradient) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="kdxp-shape-menu" onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setOpen(false)}>
      <PaneButton aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        {label}
        <Glyph name="down" size={10} />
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
function StopsEditor({ g, apply }: { g: Gradient; apply: (f: ShapeFill) => void }) {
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

const DASHES: Option<string>[] = [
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
].map(([label, value]) => ({ value: value!, label: label! }));
const CAPS: Option<string>[] = [
  { value: "flat", label: "Flat" },
  { value: "rnd", label: "Round" },
  { value: "sq", label: "Square" },
];
/** A select that shows "Mixed" or "Custom" when the current value is none of the options. */
function PresetSelect({ value, options, mixed, custom, onChange }: { value: string; options: Option<string>[]; mixed?: boolean; custom?: string; onChange: (v: string) => void }) {
  const known = !mixed && options.some((o) => o.value === value);
  const shown = known ? value : "";
  const all = known ? options : [{ value: "", label: mixed ? "Mixed" : value === "" ? "—" : (custom ?? "Custom"), disabled: true }, ...options];
  return <Choice value={shown} options={all} onChange={(v) => v && v !== value && onChange(v)} />;
}

function LineSection({ line, theme, run }: { line: NonNullable<ShapeFormat["line"]>; theme: string[]; run: (p: Record<string, unknown>) => void }) {
  const has = line.hasLine;
  return (
    <PaneSection title="Line">
      <div className="kdxp-shape-group">
        <Radios
          value={has == null ? -1 : has ? 1 : 0}
          options={[{ value: 0, label: "No line" }, { value: 1, label: "Solid line" }]}
          onChange={(v) => {
            if (v === 0 && has !== false) run({ color: null });
            if (v === 1 && has !== true) run({ color: accent(theme, 0), width: line.width > 0 ? line.width : 0.75 });
          }}
        />
        {line.color != null && (
          <>
            <Row label="Color">
              <ColorInput value={css(line.color)} empty="none" emptyLabel="No Line" label="Line color" onChange={(c) => run(c.startsWith("#") ? { color: hex(c) } : { color: null })} />
            </Row>
            <Row label="Width">
              <NumField value={line.width} onChange={(w) => w >= 0.25 && w <= 72 && w !== line.width && run({ width: w })} min={0.25} max={72} step={0.25} unit="pt" digits={2} width={56} />
            </Row>
            {!line.isCanvas && (
              <>
                <Row label="Dash type">
                  <PresetSelect value={line.dash} options={DASHES} mixed={line.dashMixed} onChange={(dash) => run({ dash })} />
                </Row>
                <Row label="Cap type">
                  <PresetSelect value={line.cap} options={CAPS} mixed={line.capMixed} onChange={(cap) => run({ cap })} />
                </Row>
              </>
            )}
          </>
        )}
      </div>
    </PaneSection>
  );
}

const VALIGNS: Option<string>[] = [
  { value: "t", label: "Top" },
  { value: "ctr", label: "Middle" },
  { value: "b", label: "Bottom" },
];
const DIRECTIONS: Option<string>[] = [
  { value: "horz", label: "Horizontal" },
  { value: "vert", label: "Rotate all text 90°" },
  { value: "vert270", label: "Rotate all text 270°" },
  { value: "wordArtVert", label: "Stacked" },
];

function LayoutSection({ layout, run }: { layout: NonNullable<ShapeFormat["layout"]>; run: (id: string, p: unknown) => void }) {
  const tb = layout.textBox;
  return (
    <PaneSection title="Layout & Properties">
      <div className="kdxp-shape-group">
        <Row label="Width">
          <NumField value={layout.width} onChange={(v) => v >= 1 && v <= 4000 && v !== layout.width && run("shape.size", { width: v, lockAspect: false })} min={1} max={4000} unit="pt" digits={1} width={64} />
        </Row>
        <Row label="Height">
          <NumField value={layout.height} onChange={(v) => v >= 1 && v <= 4000 && v !== layout.height && run("shape.size", { height: v, lockAspect: false })} min={1} max={4000} unit="pt" digits={1} width={64} />
        </Row>
        <Row label="Rotation">
          <NumField value={layout.rotation} onChange={(v) => v >= 0 && v <= 360 && v !== layout.rotation && run("shape.rotation", { degrees: v })} min={0} max={360} unit="°" digits={1} width={64} />
        </Row>
      </div>
      {tb && (
        <PaneSection title="Text Box">
          <div className="kdxp-shape-group">
            <Row label="Vertical alignment">
              <PresetSelect value={tb.anchor} options={VALIGNS} mixed={tb.anchorMixed} onChange={(anchor) => run("shape.alignText", { anchor })} />
            </Row>
            <Row label="Text direction">
              <PresetSelect value={tb.vert} options={DIRECTIONS} mixed={tb.vertMixed} onChange={(dir) => run("shape.textDirection", { dir })} />
            </Row>
          </div>
        </PaneSection>
      )}
    </PaneSection>
  );
}

pane({ id: "formatShape", title: "Format Shape", side: "right", toggle: "view.formatShapePane", width: 280, component: FormatShape });
