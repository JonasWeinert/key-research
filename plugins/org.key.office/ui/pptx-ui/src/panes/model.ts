// What PowerPoint's panes read from the engine's shape JSON (`shape.inspect`'s DeckCraft model:
// colour references, fills, lines, effects, text bodies, 3-D XML) and the command parameters
// they write back. Pure: the panes and their tests use it.
import type { GradStop, Gradient, GradientKind, ShapeFill } from "@key/office-kit/panes/fill-line";
import type { ShapeFormat } from "../engine/protocol";

// ── colours ─────────────────────────────────────────────────────────────

/** The deck's theme colours as `design.variants` lists them: dark 1, light 1, dark 2, light 2,
 *  accents 1–6, hyperlink, followed hyperlink (`#RRGGBB`). */
export type Theme = string[];
export const FALLBACK_THEME: Theme = ["#000000", "#FFFFFF", "#44546A", "#E7E6E6", "#4472C4", "#ED7D31", "#A5A5A5", "#FFC000", "#5B9BD5", "#70AD47", "#0563C1", "#954F72"];

interface ColorMod {
  op: string;
  val: number;
}
/** A DeckCraft `ColorRef`: `{base: {kind: rgb, rgb: {r,g,b,a}} | {kind: scheme, slot} | …, mods?}`. */
export interface ColorRef {
  base: { kind: string; rgb?: { r: number; g: number; b: number; a?: number }; slot?: string; name?: string; last?: { r: number; g: number; b: number } };
  mods?: ColorMod[];
}

const SLOTS: Record<string, number> = { dk1: 0, tx1: 0, lt1: 1, bg1: 1, dk2: 2, tx2: 2, lt2: 3, bg2: 3, accent1: 4, accent2: 5, accent3: 6, accent4: 7, accent5: 8, accent6: 9, hlink: 10, folHlink: 11, phClr: 4 };
const PRESET_COLORS: Record<string, string> = { black: "#000000", white: "#FFFFFF", red: "#FF0000", green: "#008000", blue: "#0000FF", yellow: "#FFFF00", gray: "#808080", grey: "#808080" };

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const toHex = (r: number, g: number, b: number) => "#" + [r, g, b].map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0")).join("").toUpperCase();
function rgbOf(hex: string): [number, number, number] {
  const n = parseInt(hex.replace("#", "").padEnd(6, "0").slice(0, 6), 16) || 0;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function toHsl(r: number, g: number, b: number): [number, number, number] {
  const [R, G, B] = [r / 255, g / 255, b / 255];
  const max = Math.max(R, G, B), min = Math.min(R, G, B);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === R ? (G - B) / d + (G < B ? 6 : 0) : max === G ? (B - R) / d + 2 : (R - G) / d + 4;
  return [h / 6, s, l];
}
function fromHsl(h: number, s: number, l: number): [number, number, number] {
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

/** A colour reference as `#RRGGBB` and its opacity (0–1), theme slots looked up in `theme`. */
export function resolveColor(ref: unknown, theme: Theme = FALLBACK_THEME): { hex: string; alpha: number } {
  const c = ref as ColorRef | null | undefined;
  let rgb: [number, number, number] = [0, 0, 0];
  let alpha = 1;
  const b = c?.base;
  if (b?.kind === "rgb" && b.rgb) {
    rgb = [b.rgb.r, b.rgb.g, b.rgb.b];
    if (typeof b.rgb.a === "number") alpha = b.rgb.a / 255;
  } else if (b?.kind === "scheme") rgb = rgbOf(theme[SLOTS[b.slot ?? ""] ?? 4] ?? FALLBACK_THEME[SLOTS[b.slot ?? ""] ?? 4]!);
  else if (b?.kind === "system" && b.last) rgb = [b.last.r, b.last.g, b.last.b];
  else if (b?.kind === "preset") rgb = rgbOf(PRESET_COLORS[(b.name ?? "").toLowerCase()] ?? "#000000");
  for (const m of c?.mods ?? []) {
    const v = m.val / 100000;
    if (m.op === "alpha") alpha = clamp01(v);
    else if (m.op === "alphaMod") alpha = clamp01(alpha * v);
    else if (m.op === "alphaOff") alpha = clamp01(alpha + v);
    else if (m.op === "tint") rgb = rgb.map((x) => x + (255 - x) * (1 - v)) as typeof rgb;
    else if (m.op === "shade") rgb = rgb.map((x) => x * v) as typeof rgb;
    else if (m.op === "lumMod" || m.op === "lumOff" || m.op === "satMod" || m.op === "satOff" || m.op === "hueOff") {
      let [h, s, l] = toHsl(...rgb);
      if (m.op === "lumMod") l = clamp01(l * v);
      if (m.op === "lumOff") l = clamp01(l + v);
      if (m.op === "satMod") s = clamp01(s * v);
      if (m.op === "satOff") s = clamp01(s + v);
      if (m.op === "hueOff") h = (((h + m.val / 21600000) % 1) + 1) % 1;
      rgb = fromHsl(h, s, l);
    }
  }
  return { hex: toHex(...rgb), alpha };
}

/** 0–100 % transparency of an opacity. */
export const percentOf = (alpha: number) => Math.round((1 - alpha) * 100);

/** The command parameter for a reference (theme links kept), its alpha replaced by `transparency` (0–100) when given. */
export function refParam(ref: unknown, transparency?: number): unknown {
  const c = ref as ColorRef | null | undefined;
  const mods = (c?.mods ?? []).filter((m) => transparency === undefined || (m.op !== "alpha" && m.op !== "alphaMod" && m.op !== "alphaOff"));
  const extra: Record<string, number> = {};
  for (const m of mods) extra[m.op] = m.val;
  if (transparency !== undefined && transparency > 0) extra.alpha = Math.round((1 - transparency / 100) * 100000);
  const b = c?.base;
  const plain = !Object.keys(extra).length;
  if (b?.kind === "scheme" && b.slot) return plain ? b.slot : { scheme: b.slot, ...extra };
  const hex = resolveColor({ base: b ?? { kind: "rgb", rgb: { r: 0, g: 0, b: 0 } } } as ColorRef).hex;
  return plain ? hex : { rgb: hex.slice(1), ...extra };
}

/** The command parameter for a picked colour (`#RRGGBB`) at `transparency` (0–100). */
export function hexParam(hex: string, transparency = 0): unknown {
  const h = hex.startsWith("#") ? hex.toUpperCase() : `#${hex.toUpperCase()}`;
  return transparency > 0 ? { rgb: h.slice(1), alpha: Math.round((1 - transparency / 100) * 100000) } : h;
}

// ── fills ───────────────────────────────────────────────────────────────

/** The fill kinds of Format Shape's radios (`mixed`: the selected shapes' fills differ). */
export type FillKind = "auto" | "none" | "solid" | "gradient" | "picture" | "pattern" | "background" | "group" | "mixed";
/** A stop remembers the reference it came from, so an untouched stop keeps its theme colour. */
type SourcedStop = GradStop & { src?: { color: string; transparency: number; ref: unknown } };

export interface PatternView {
  preset: string;
  fg: string;
  bg: string;
  fgRef: unknown;
  bgRef: unknown;
}
export interface PictureFillView {
  transparency: number;
  tile: boolean;
  /** Tile: offset (pt), scale (%), alignment, mirror. */
  tx: number;
  ty: number;
  sx: number;
  sy: number;
  align: string;
  mirror: string;
  /** Stretch: offsets left, top, right, bottom (%). */
  stretch: number[];
  rotateWithShape: boolean;
}
export interface FillView {
  kind: FillKind;
  /** The solid or gradient fill in the shared editors' terms. */
  model: ShapeFill;
  /** The reference of a solid fill's colour. */
  ref?: unknown;
  pattern?: PatternView;
  picture?: PictureFillView;
}

const GRADIENT_KINDS: Record<string, GradientKind> = { circle: "radial", rect: "rectangular", shape: "path" };
const ENGINE_KINDS: Record<GradientKind, string> = { linear: "linear", radial: "radial", rectangular: "rectangular", path: "path" };
const r1 = (v: number) => Math.round(v * 10) / 10;

/** A DeckCraft fill (`shape.fill`, a line's `fill`, a run's `fill`) as the panes show it. */
export function fillView(fill: unknown, theme: Theme): FillView {
  const f = fill as Record<string, unknown> | null | undefined;
  if (!f) return { kind: "auto", model: null };
  switch (f.kind) {
    case "none":
      return { kind: "none", model: null };
    case "solid": {
      const c = resolveColor(f.color, theme);
      return { kind: "solid", model: { type: "solid", color: c.hex.slice(1), transparency: percentOf(c.alpha) }, ref: f.color };
    }
    case "gradient": {
      const shape = (f.shape ?? {}) as { kind?: string; angle?: number; scaled?: boolean; path?: string; focus?: number[] };
      const stops: SourcedStop[] = ((f.stops ?? []) as { pos: number; color: unknown }[]).map((s) => {
        const c = resolveColor(s.color, theme);
        const color = c.hex.slice(1);
        const transparency = percentOf(c.alpha);
        return { pos: r1(s.pos * 100), color, transparency, src: { color, transparency, ref: s.color } };
      });
      const kind: GradientKind = shape.kind === "path" ? (GRADIENT_KINDS[shape.path ?? ""] ?? "radial") : "linear";
      const g: Gradient = { type: "gradient", stops, kind, rotateWithShape: f.rotateWithShape !== false };
      if (kind === "linear") Object.assign(g, { angle: shape.angle ?? 90, scaled: !!shape.scaled });
      else g.focus = (shape.focus ?? [0.5, 0.5, 0.5, 0.5]).map((v) => Math.round(v * 100));
      return { kind: "gradient", model: g };
    }
    case "pattern": {
      const fg = resolveColor(f.fg, theme).hex;
      const bg = resolveColor(f.bg, theme).hex;
      return { kind: "pattern", model: null, pattern: { preset: String(f.preset ?? "pct50"), fg, bg, fgRef: f.fg, bgRef: f.bg } };
    }
    case "picture":
      return { kind: "picture", model: null, picture: pictureView(f) };
    case "background":
      return { kind: "background", model: null };
    case "group":
      return { kind: "group", model: null };
    default:
      return { kind: "auto", model: null };
  }
}

function pictureView(f: Record<string, unknown>): PictureFillView {
  const mode = (f.mode ?? {}) as Record<string, unknown>;
  const tile = mode.kind === "tile";
  const n = (v: unknown, d = 0) => (typeof v === "number" && Number.isFinite(v) ? v : d);
  const rect = Array.isArray(mode.fill_rect) ? (mode.fill_rect as number[]) : Array.isArray(mode.fillRect) ? (mode.fillRect as number[]) : [0, 0, 0, 0];
  return {
    transparency: percentOf(n(f.alpha, 1)),
    tile,
    tx: n(mode.tx),
    ty: n(mode.ty),
    sx: Math.round(n(mode.sx, 1) * 100),
    sy: Math.round(n(mode.sy, 1) * 100),
    align: typeof mode.align === "string" ? mode.align : "tl",
    mirror: typeof mode.flip === "string" ? mode.flip : "none",
    stretch: [0, 1, 2, 3].map((i) => Math.round(n(rect[i]) * 100)),
    rotateWithShape: f.upright !== true,
  };
}

/** A gradient's `gradient` parameter (shape.fill, design.background): untouched stops keep their references. */
export function gradientParam(g: Gradient): Record<string, unknown> {
  const stops = [...(g.stops as SourcedStop[])]
    .sort((a, b) => a.pos - b.pos)
    .map((s) => {
      const t = s.transparency ?? 0;
      const same = s.src && s.src.color.toUpperCase() === s.color.toUpperCase() && s.src.transparency === t;
      return [Math.round(s.pos * 10) / 1000, same ? refParam(s.src!.ref) : hexParam(s.color, t)];
    });
  const out: Record<string, unknown> = { stops, kind: ENGINE_KINDS[g.kind], rotateWithShape: g.rotateWithShape ?? true };
  if (g.kind === "linear") out.angle = g.angle ?? 90;
  else out.focus = (g.focus ?? [50, 50, 50, 50]).map((v) => v / 100);
  return out;
}

/** `shape.fill` parameters that turn `prev` into `next` (the shared editors' fills). */
export function fillParams(next: ShapeFill, prev: FillView): Record<string, unknown> {
  if (!next) return { none: true };
  if (next.type === "solid") {
    const t = next.transparency ?? 0;
    const was = prev.model?.type === "solid" ? prev.model : null;
    if (was && was.color.toUpperCase() === next.color.toUpperCase()) return { transparency: t / 100 };
    return t > 0 ? { color: `#${next.color.toUpperCase()}`, transparency: t / 100 } : { color: `#${next.color.toUpperCase()}` };
  }
  return { gradient: gradientParam(next) };
}

// ── lines ───────────────────────────────────────────────────────────────

export interface LineEndView {
  kind: string;
  w: string;
  len: string;
}
export interface LineView {
  /** `auto` (the style's), `none`, `solid`, `gradient`, or another fill kind. */
  kind: string;
  color: string;
  transparency: number;
  ref?: unknown;
  width: number;
  dash: string;
  cap: string;
  join: string;
  compound: string;
  head: LineEndView | null;
  tail: LineEndView | null;
}

/** A DeckCraft line (`shape.line`) as the pane shows it; `shown` is the colour drawn (`format.shape.line`). */
export function lineView(line: unknown, theme: Theme, shown?: string | null): LineView {
  const l = (line ?? {}) as Record<string, unknown>;
  const f = l.fill as Record<string, unknown> | null | undefined;
  const solid = f?.kind === "solid" ? resolveColor(f.color, theme) : null;
  const kind = !f ? "auto" : String(f.kind);
  const dash = l.dash as { kind?: string; name?: string } | null | undefined;
  const end = (e: unknown): LineEndView | null => {
    const v = e as Record<string, unknown> | null | undefined;
    if (!v || v.kind === "none") return null;
    return { kind: String(v.kind ?? "triangle"), w: String(v.w ?? "med"), len: String(v.len ?? "med") };
  };
  return {
    kind,
    color: solid?.hex ?? (typeof shown === "string" && shown.startsWith("#") ? shown : "#000000"),
    transparency: solid ? percentOf(solid.alpha) : 0,
    ref: f?.kind === "solid" ? f.color : undefined,
    width: typeof l.width === "number" ? l.width : 0.75,
    dash: !dash ? "solid" : dash.kind === "preset" ? String(dash.name ?? "solid") : "custom",
    cap: typeof l.cap === "string" ? l.cap : "flat",
    join: typeof l.join === "string" ? l.join : "round",
    compound: typeof l.compound === "string" ? l.compound : "single",
    head: end(l.head),
    tail: end(l.tail),
  };
}

// ── effects ─────────────────────────────────────────────────────────────

export interface ShadowView {
  preset: string;
  color: string;
  ref: unknown;
  transparency: number;
  size: number;
  blur: number;
  angle: number;
  distance: number;
}
export interface EffectsView {
  shadow: ShadowView | null;
  reflection: { transparency: number; size: number; distance: number; blur: number } | null;
  glow: { radius: number; color: string; ref: unknown; transparency: number } | null;
  softEdge: number;
  threeD: ThreeD;
}

/** The Shadow preset (`shape.effects {shadow}`) a shape's shadow came from (egui `shadow_preset_id`). */
export function shadowPreset(fx: Record<string, unknown>): string {
  if (fx.innerShadow) return "inner";
  const s = fx.outerShadow as { align?: string; dist?: number; dir?: number } | null | undefined;
  if (!s) return "none";
  if (s.align === "bl") return "perspective";
  if (s.dist === 0) return "center";
  if (s.dir === 90) return "bottom";
  return "outer";
}

export function effectsView(effects: unknown, theme: Theme): EffectsView {
  const fx = (effects ?? {}) as Record<string, unknown>;
  const sh = (fx.innerShadow ?? fx.outerShadow) as Record<string, number & unknown> | null | undefined;
  const n = (v: unknown, d = 0) => (typeof v === "number" && Number.isFinite(v) ? v : d);
  let shadow: ShadowView | null = null;
  if (sh) {
    const c = resolveColor(sh.color, theme);
    shadow = { preset: shadowPreset(fx), color: c.hex, ref: sh.color, transparency: percentOf(c.alpha), size: Math.round(n(sh.sx, 1) * 100), blur: r1(n(sh.blur)), angle: Math.round(n(sh.dir)), distance: r1(n(sh.dist)) };
  }
  const rf = fx.reflection as Record<string, unknown> | null | undefined;
  const gl = fx.glow as Record<string, unknown> | null | undefined;
  const gc = gl ? resolveColor(gl.color, theme) : null;
  return {
    shadow,
    reflection: rf ? { transparency: percentOf(n(rf.startAlpha, 1)), size: Math.round(n(rf.endPos, 1) * 100), distance: r1(n(rf.dist)), blur: r1(n(rf.blur)) } : null,
    glow: gl && gc ? { radius: r1(n(gl.radius)), color: gc.hex, ref: gl.color, transparency: percentOf(gc.alpha) } : null,
    softEdge: r1(n(fx.softEdge)),
    threeD: parseThreeD(typeof fx.raw3d === "string" ? fx.raw3d : null),
  };
}

export interface Bevel {
  preset: string;
  w: number;
  h: number;
}
export interface ThreeD {
  present: boolean;
  camera: string;
  rotX: number;
  rotY: number;
  rotZ: number;
  lighting: string;
  material: string;
  depth: number;
  contour: number;
  z: number;
  top: Bevel | null;
  bottom: Bevel | null;
}

const EMU = 12700;
const ANGLE = 60000;
const attrs = (tag: string | undefined): Record<string, string> => {
  const out: Record<string, string> = {};
  if (!tag) return out;
  for (const m of tag.matchAll(/([\w:]+)="([^"]*)"/g)) out[m[1]!] = m[2]!;
  return out;
};
const element = (xml: string, name: string) => new RegExp(`<(?:\\w+:)?${name}\\b[^>]*>`).exec(xml)?.[0];
const sp3dPart = (xml: string) => /<(?:\w+:)?sp3d\b[\s\S]*?(?:<\/(?:\w+:)?sp3d>|\/>)/.exec(xml)?.[0] ?? "";

/** A shape's `a:scene3d` and `a:sp3d` (`effects.raw3d`) as 3-D Format and 3-D Rotation's fields
 *  (engine `three_d::Shape3d::parse`). */
export function parseThreeD(raw: string | null): ThreeD {
  const out: ThreeD = { present: !!raw, camera: "orthographicFront", rotX: 0, rotY: 0, rotZ: 0, lighting: "threePt", material: "warmMatte", depth: 0, contour: 0, z: 0, top: null, bottom: null };
  if (!raw) return out;
  const num = (v: string | undefined) => (v != null && Number.isFinite(Number(v)) ? Number(v) : 0);
  const cam = attrs(element(raw, "camera"));
  if (cam.prst) out.camera = cam.prst;
  const rot = element(raw, "rot");
  if (rot && /<(?:\w+:)?camera\b[^>]*>\s*<(?:\w+:)?rot\b/.test(raw)) {
    const r = attrs(rot);
    out.rotX = Math.round(num(r.lon) / ANGLE * 10) / 10;
    out.rotY = Math.round(num(r.lat) / ANGLE * 10) / 10;
    out.rotZ = Math.round(num(r.rev) / ANGLE * 10) / 10;
  }
  const rig = attrs(element(raw, "lightRig"));
  if (rig.rig) out.lighting = rig.rig;
  const sp = sp3dPart(raw);
  if (sp) {
    const a = attrs(element(sp, "sp3d"));
    out.depth = r1(num(a.extrusionH) / EMU);
    out.contour = r1(num(a.contourW) / EMU);
    out.z = r1(num(a.z) / EMU);
    if (a.prstMaterial) out.material = a.prstMaterial;
    for (const [name, key] of [["bevelT", "top"], ["bevelB", "bottom"]] as const) {
      const tag = element(sp, name);
      if (!tag) continue;
      const b = attrs(tag);
      out[key] = { preset: b.prst ?? "circle", w: r1((b.w != null ? num(b.w) : 76200) / EMU), h: r1((b.h != null ? num(b.h) : 76200) / EMU) };
    }
  }
  return out;
}

/** "perspectiveHeroicLeftFacing" → "Perspective heroic left facing". */
export function presetLabel(name: string): string {
  const spaced = name.replace(/([a-z])([A-Z0-9])/g, "$1 $2").toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

// ── text ────────────────────────────────────────────────────────────────

export interface TextBoxView {
  anchor: string;
  direction: string;
  autofit: string;
  wrap: boolean;
  margins: { left: number; top: number; right: number; bottom: number };
  columns: number;
  spacing: number;
  warp: string;
}

const DIRECTION_PARAM: Record<string, string> = { horizontal: "horizontal", vertical: "rotate90", vertical270: "rotate270", stacked: "stacked", eaVertical: "rotate90", mongolianVertical: "rotate90", stackedRtl: "stacked", wordArtVertRtl: "stacked" };
const AUTOFIT_PARAM: Record<string, string> = { none: "none", shrink: "shrink", shape: "resize" };

/** A text body's box settings (`text.body`), as Text Box's controls take them (their params' names). */
export function textBoxView(text: unknown): TextBoxView {
  const body = ((text as { body?: unknown } | null | undefined)?.body ?? {}) as Record<string, unknown>;
  const n = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);
  const autofit = (body.autofit as { kind?: string } | null | undefined)?.kind;
  return {
    anchor: typeof body.anchor === "string" && ["top", "middle", "bottom"].includes(body.anchor) ? body.anchor : "top",
    direction: DIRECTION_PARAM[String(body.vert ?? "horizontal")] ?? "horizontal",
    autofit: AUTOFIT_PARAM[autofit ?? "none"] ?? "none",
    wrap: body.wrap !== false,
    margins: { left: n(body.insetL, 7.2), top: n(body.insetT, 3.6), right: n(body.insetR, 7.2), bottom: n(body.insetB, 3.6) },
    columns: Math.max(1, Math.round(n(body.columns, 1))),
    spacing: n(body.colSpacing, 0),
    warp: typeof body.warp === "string" && body.warp ? body.warp : "textNoShape",
  };
}

export interface RunView {
  color: string;
  transparency: number;
  outline: { color: string; width: number } | null;
  shadow: boolean;
}

/** The first text run's look (Text Fill, Outline, Shadow): what Text Options shows. */
export function firstRun(text: unknown, theme: Theme, fallbackColor?: string | null): RunView {
  const paras = ((text as { paragraphs?: unknown[] } | null | undefined)?.paragraphs ?? []) as { runs?: { props?: Record<string, unknown> }[]; endProps?: Record<string, unknown> }[];
  const props = paras.flatMap((p) => p.runs ?? []).find((r) => r.props)?.props ?? paras[0]?.endProps ?? {};
  const fill = props.fill as Record<string, unknown> | null | undefined;
  let color = typeof fallbackColor === "string" && fallbackColor.startsWith("#") ? fallbackColor : "#000000";
  let transparency = 0;
  if (fill?.kind === "solid") {
    const c = resolveColor(fill.color, theme);
    color = c.hex;
    transparency = percentOf(c.alpha);
  } else if (fill?.kind === "gradient") {
    const s = (fill.stops as { color: unknown }[] | undefined)?.[0];
    if (s) transparency = percentOf(resolveColor(s.color, theme).alpha);
  }
  const ol = props.outline as Record<string, unknown> | null | undefined;
  const olFill = ol?.fill as Record<string, unknown> | null | undefined;
  const outline = olFill?.kind === "solid" ? { color: resolveColor(olFill.color, theme).hex, width: typeof ol?.width === "number" ? ol.width : 0.75 } : null;
  return { color, transparency, outline, shadow: !!props.shadow };
}

// ── pictures ────────────────────────────────────────────────────────────

export interface PictureView {
  brightness: number;
  contrast: number;
  saturation: number;
  transparency: number;
  grayscale: boolean;
  crop: { left: number; top: number; right: number; bottom: number };
}

/** A picture's corrections, colour, transparency and crop (`kind.fill`), in percent. */
export function pictureAdjust(kind: unknown): PictureView | null {
  const k = kind as { type?: string; fill?: Record<string, unknown> } | null | undefined;
  if (k?.type !== "picture" || !k.fill) return null;
  const f = k.fill;
  const adj = (f.adjust ?? {}) as Record<string, unknown>;
  const n = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);
  const crop = Array.isArray(f.crop) ? (f.crop as number[]) : [0, 0, 0, 0];
  const pct = (v: number) => Math.round(v * 1000) / 10;
  return {
    brightness: pct(n(adj.brightness, 0)),
    contrast: pct(n(adj.contrast, 0)),
    saturation: pct(n(adj.saturation, 1)),
    transparency: percentOf(n(f.alpha, 1)),
    grayscale: adj.grayscale === true,
    crop: { left: pct(n(crop[0], 0)), top: pct(n(crop[1], 0)), right: pct(n(crop[2], 0)), bottom: pct(n(crop[3], 0)) },
  };
}

// ── the selection as the patch reports it ───────────────────────────────
// `format.shape` (`ShapeFormat`) has the selected shapes' resolved fill, line, effects and text
// body, null and named in `mixed` where several shapes differ. The panes read it first and the
// first shape's model (`shape.inspect`) for what it doesn't carry: theme links to keep, 3-D, a
// shadow's or glow's transparency.

/** The selected shapes don't share any of `keys`. */
export const mixedIn = (f: ShapeFormat | null | undefined, ...keys: string[]) => !!f?.mixed?.some((k) => keys.includes(k));

/** The fill Format Shape shows: mixed across shapes, else the patch's (`fillDetail`), else the
 *  model's. A shape without a fill of its own shows Automatic (its style's), as before. */
export function selectionFill(format: ShapeFormat | null | undefined, shape: Record<string, unknown>, theme: Theme): FillView {
  if (mixedIn(format, "fill", "fillDetail")) return { kind: "mixed", model: null };
  if (shape.fill == null) return fillView(null, theme);
  return fillView(format?.fillDetail ?? shape.fill, theme);
}

/** The line Format Shape shows, and which of its fields the selected shapes don't share. */
export type LineField = "kind" | "width" | "style" | "transparency";
export interface SelectionLine extends LineView {
  /** `kind` (and colour), `width`, `style` (dash, cap, join, compound, arrows), `transparency`. */
  mixed: Set<LineField>;
}
export function selectionLine(format: ShapeFormat | null | undefined, shape: Record<string, unknown>, theme: Theme): SelectionLine {
  const own = (shape.line ?? {}) as Record<string, unknown>;
  const merged: Record<string, unknown> = { ...own };
  if (format) {
    // The resolved width and style (a theme line's 0.75 pt, its dash): what is drawn.
    if (typeof format.lineWidth === "number") merged.width = format.lineWidth;
    for (const [k, v] of Object.entries(format.lineStyle ?? {})) if (v != null) merged[k] = v;
  }
  const lv = lineView(merged, theme, format?.line);
  if (format && lv.kind === "auto" && typeof format.lineTransparency === "number") lv.transparency = Math.round(format.lineTransparency * 100);
  const mixed = new Set<LineField>();
  if (mixedIn(format, "line")) mixed.add("kind");
  if (mixedIn(format, "lineWidth")) mixed.add("width");
  if (mixedIn(format, "lineStyle")) mixed.add("style");
  if (mixedIn(format, "lineTransparency")) mixed.add("transparency");
  return { ...lv, mixed };
}

/** The effects Format Shape shows; `mixed` when the selected shapes' effects differ. */
export interface SelectionEffects extends EffectsView {
  mixed: boolean;
}
type ShapeEffects = NonNullable<ShapeFormat["effects"]>;
export function selectionEffects(format: ShapeFormat | null | undefined, shape: Record<string, unknown>, theme: Theme): SelectionEffects {
  const own = effectsView(shape.effects, theme);
  if (mixedIn(format, "effects")) return { shadow: null, reflection: null, glow: null, softEdge: 0, threeD: own.threeD, mixed: true };
  const fx = format?.effects as ShapeEffects | undefined;
  if (!fx) return { ...own, mixed: false };
  // The resolved effects (a theme's effect style included); the model's own where it has them,
  // for what the summary lacks (a colour's transparency, the shadow's alignment).
  const n = (v: unknown, d = 0) => (typeof v === "number" && Number.isFinite(v) ? v : d);
  let shadow = own.shadow;
  if (fx.shadow === "none") shadow = null;
  else if (!shadow && fx.shadowProps) {
    const p = fx.shadowProps;
    const preset = fx.shadow === "inner" ? "inner" : n(p.dist) === 0 ? "center" : n(p.dir) === 90 ? "bottom" : "outer";
    shadow = { preset, color: p.color, ref: null, transparency: 0, size: Math.round(n(p.sx, 1) * 100), blur: r1(n(p.blur)), angle: Math.round(n(p.dir)), distance: r1(n(p.dist)) };
  }
  let reflection = own.reflection;
  if (!fx.reflection) reflection = null;
  else if (!reflection) {
    const rf = (fx.reflectionProps ?? {}) as Record<string, unknown>;
    reflection = { transparency: percentOf(n(rf.startAlpha, 0.5)), size: Math.round(n(rf.endPos, 0.35) * 100), distance: r1(n(rf.dist)), blur: r1(n(rf.blur)) };
  }
  let glow = own.glow;
  if (!fx.glow) glow = null;
  else if (!glow) glow = { radius: r1(n(fx.glow.radius)), color: fx.glow.color, ref: null, transparency: 0 };
  return { shadow, reflection, glow, softEdge: r1(n(fx.softEdges, own.softEdge)), threeD: own.threeD, mixed: false };
}

/** The text box Format Shape shows: the patch's resolved body (the layout's anchor and insets
 *  included), else the model's own; `mixed` when the selected shapes' bodies differ. */
export function selectionTextBox(format: ShapeFormat | null | undefined, shape: Record<string, unknown>): TextBoxView & { mixed: boolean } {
  if (mixedIn(format, "textBody")) return { ...textBoxView(null), mixed: true };
  const body = format?.textBody ?? (shape.text as { body?: unknown } | null | undefined)?.body;
  return { ...textBoxView({ body }), mixed: false };
}

/** A frame field (`x`, `y`, `w`, `h`, `rotation`) unless the selected shapes differ. */
export const frameField = (format: ShapeFormat | null | undefined, key: "x" | "y" | "w" | "h" | "rotation", value: number): number | null => (mixedIn(format, key) ? null : value);
