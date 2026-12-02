// The selected shapes as Format Shape shows them, computed UI-side from host queries that exist
// (`selection`, `document.paragraph`, `arrange.selectionPane`, `doc.settings`): a port of egui
// format_shape.rs `current` / `current_line` / `current_layout` over the engine's serde forms.
import type { EditorController } from "../state/editor";
import { query } from "../dialogs/b/kit";
import type { GradStop, ShapeFill, ShapeFormat } from "./format-shape";

type Rgb = [number, number, number] | string;
interface Pos {
  story: unknown;
  path: number[];
  off: number;
}
type Obj = Record<string, unknown> & { type: string };

const OBJ = "￼";
const hexOf = (c: unknown): string | null => {
  if (Array.isArray(c) && c.length >= 3) return c.slice(0, 3).map((v) => Math.max(0, Math.min(255, Number(v) | 0)).toString(16).padStart(2, "0")).join("").toUpperCase();
  if (typeof c === "string" && /^#?[0-9a-f]{6}$/i.test(c)) return c.replace("#", "").toUpperCase();
  return null;
};

/** UTF-8 byte offsets of the paragraph's U+FFFC characters, in order (the engine's `object_offsets`). */
export function objectOffsets(text: string): number[] {
  const out: number[] = [];
  let byte = 0;
  for (const ch of text) {
    if (ch === OBJ) out.push(byte);
    const cp = ch.codePointAt(0)!;
    byte += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
  }
  return out;
}

const samePath = (a: number[], b: number[]) => a.length === b.length && a.every((v, i) => v === b[i]);
const storyKey = (s: unknown) => JSON.stringify(s ?? "body");

export async function paragraph(editor: EditorController, story: unknown, path: number[]): Promise<{ text: string; objects?: Obj[] } | null> {
  try {
    const r = await query<{ paragraph?: { text: string; objects?: Obj[] } }>(editor, "document.paragraph", { story, path });
    return r?.paragraph ?? null;
  } catch {
    return null;
  }
}

/** The objects the selection holds (egui `selected_all`), else the text box the caret is typing in. */
export async function selectedObjects(editor: EditorController): Promise<Obj[]> {
  const sel = await query<{ anchor: Pos; focus: Pos } | null>(editor, "selection");
  if (!sel) return [];
  const [a, b] = order(sel.anchor, sel.focus);
  const collapsed = storyKey(a.story) === storyKey(b.story) && samePath(a.path, b.path) && a.off === b.off;
  const out: Obj[] = [];
  const paths = collapsed || samePath(a.path, b.path) ? [a.path] : [a.path, b.path];
  for (const path of paths) {
    const p = await paragraph(editor, a.story, path);
    if (!p) continue;
    objectOffsets(p.text).forEach((off, k) => {
      const inside = collapsed ? off + 3 === a.off || off === a.off : (!samePath(path, a.path) || off >= a.off) && (!samePath(path, b.path) || off < b.off);
      const o = p.objects?.[k];
      if (inside && o && (!collapsed || out.length === 0)) out.push(o);
    });
    if (collapsed && out.length) break;
  }
  if (out.length) return out;
  // The caret in a text box's text: the shape whose story it is.
  const story = a.story as { part?: number } | string;
  const part = typeof story === "object" && story ? story.part : undefined;
  if (part == null) return [];
  const list = await query<{ kind: string; pos: Pos }[]>(editor, "arrange.selectionPane").catch(() => []);
  for (const item of (list ?? []).filter((x) => x.kind === "shape").slice(0, 200)) {
    const p = await paragraph(editor, item.pos.story, item.pos.path);
    const k = p ? objectOffsets(p.text).indexOf(item.pos.off) : -1;
    const o = k >= 0 ? p!.objects?.[k] : undefined;
    if (o && o.type === "shape" && o.story === part) return [o];
  }
  return [];
}

function order(a: Pos, b: Pos): [Pos, Pos] {
  const ka = [...a.path, a.off];
  const kb = [...b.path, b.off];
  for (let i = 0; i < Math.max(ka.length, kb.length); i++) {
    const x = ka[i] ?? -1, y = kb[i] ?? -1;
    if (x !== y) return x < y ? [a, b] : [b, a];
  }
  return [a, b];
}

const isShape = (o: Obj) => o.type === "shape";
const isCanvas = (o: Obj) => o.type === "group" && o.canvas != null;

/** An engine `Fill` (serde: `[r,g,b]`, `{type:"solid"}`, `{type:"gradient"}`) as the pane's. */
function fillOf(f: unknown): ShapeFill {
  if (f == null) return null;
  if (Array.isArray(f) || typeof f === "string") return { type: "solid", color: hexOf(f as Rgb) ?? "000000", transparency: 0 };
  const v = f as Record<string, unknown>;
  if (v.type === "solid") return { type: "solid", color: hexOf(v.color) ?? "000000", transparency: Number(v.transparency ?? 0) };
  if (v.type === "gradient") {
    const kind = (v.kind ?? {}) as Record<string, unknown>;
    const stops: GradStop[] = ((v.stops as Record<string, unknown>[]) ?? []).map((s) => ({ pos: Number(s.pos ?? 0), color: hexOf(s.color) ?? "000000", transparency: Number(s.transparency ?? 0) }));
    const base = { type: "gradient" as const, stops, tile: (v.tile as number[] | undefined) ?? null, rotateWithShape: Boolean(v.rotWithShape) };
    if (kind.type === "linear") return { ...base, kind: "linear", angle: Number(kind.angle ?? 90), scaled: Boolean(kind.scaled) };
    const shape = kind.shape === "circle" ? "radial" : kind.shape === "rect" ? "rectangular" : "path";
    return { ...base, kind: shape, focus: (kind.focus as number[] | undefined) ?? [50, 50, 50, 50] };
  }
  return null;
}
const fillKind = (f: ShapeFill) => (!f ? 0 : f.type === "solid" ? 1 : 2);
const rawFill = (o: Obj) => (isShape(o) ? o.fill : (o.canvas as Record<string, unknown> | undefined)?.fill);

const DASH: Record<string, string> = {
  solid: "solid",
  dot: "dot",
  systemDot: "sysDot",
  dash: "dash",
  dashDot: "dashDot",
  longDash: "lgDash",
  longDashDot: "lgDashDot",
  longDashDotDot: "lgDashDotDot",
  systemDash: "sysDash",
  systemDashDot: "sysDashDot",
  systemDashDotDot: "sysDashDotDot",
};
const CAP: Record<string, string> = { flat: "flat", round: "rnd", square: "sq" };
/** The OOXML name of a serde `LineDash` ("custom" for dash/space pairs). */
const dashOf = (d: unknown) => (typeof d === "string" ? (DASH[d] ?? "solid") : d && typeof d === "object" ? "custom" : "solid");

function lineItem(o: Obj): { color: string | null; width: number; dash: string; cap: string; canvas: boolean } | null {
  if (isShape(o)) {
    const extra = (o.extra ?? {}) as Record<string, unknown>;
    return { color: hexOf(o.stroke), width: Number(o.stroke_width ?? 0), dash: dashOf(extra.dash), cap: CAP[String(extra.cap ?? "flat")] ?? "flat", canvas: false };
  }
  if (isCanvas(o)) {
    const c = o.canvas as Record<string, unknown>;
    return { color: hexOf(c.stroke), width: Number(c.strokeWidth ?? 0), dash: "solid", cap: "flat", canvas: true };
  }
  return null;
}

const norm = (deg: number) => ((deg % 360) + 360) % 360;

/** `shape.format`: the host's when it has one, else computed from the selected objects. */
export async function shapeFormat(editor: EditorController): Promise<ShapeFormat | null> {
  try {
    return await query<ShapeFormat | null>(editor, "shape.format");
  } catch {
    /* computed below */
  }
  const shapes = (await selectedObjects(editor)).filter((o) => isShape(o) || isCanvas(o));
  const first = shapes[0];
  if (!first) return null;
  const fill = fillOf(rawFill(first));
  const fillMixed = shapes.slice(1).some((o) => fillKind(fillOf(rawFill(o))) !== fillKind(fill));

  const items = shapes.map(lineItem).filter((x): x is NonNullable<ReturnType<typeof lineItem>> => !!x);
  let line: ShapeFormat["line"] = null;
  if (items.length) {
    const any = items.some((x) => x.color != null);
    const all = items.every((x) => x.color != null);
    const rep = items.find((x) => x.color != null) ?? items[0]!;
    const shapeItems = items.filter((x) => !x.canvas);
    const shapeRep = shapeItems[0] ?? rep;
    line = {
      hasLine: all || !any ? all : null,
      color: rep.color,
      width: rep.width,
      dash: shapeRep.dash,
      dashMixed: shapeItems.some((x, i) => i > 0 && x.dash !== shapeItems[i - 1]!.dash),
      cap: shapeRep.cap,
      capMixed: shapeItems.some((x, i) => i > 0 && x.cap !== shapeItems[i - 1]!.cap),
      isCanvas: items.every((x) => x.canvas),
    };
  }

  const float = (first.float ?? {}) as Record<string, unknown>;
  // A text box is a shape with its own story; its body settings (anchor, direction) live in the
  // story's part: the host's `textBox.body` reads them.
  let textBox: { anchor: string; vert: string; anchorMixed?: boolean; vertMixed?: boolean } | null = null;
  if (shapes.some((o) => isShape(o) && o.story != null)) {
    const body = await query<{ anchor: string; vert: string; anchorMixed?: boolean; vertMixed?: boolean } | null>(editor, "textBox.body").catch(() => null);
    textBox = body ? { anchor: body.anchor, vert: body.vert, anchorMixed: body.anchorMixed, vertMixed: body.vertMixed } : { anchor: "", vert: "" };
  }
  const layout: ShapeFormat["layout"] = { width: Number(first.w ?? 0), height: Number(first.h ?? 0), rotation: norm(Number(float.rot ?? 0)), textBox };

  let theme: string[] | undefined;
  try {
    const settings = await query<{ themeColors?: unknown[] }>(editor, "doc.settings");
    theme = (settings?.themeColors ?? []).map(hexOf).filter((x): x is string => !!x);
  } catch {
    theme = undefined;
  }
  return { shapes: shapes.length, fill, fillMixed, line, layout, theme };
}

/** The document's theme colours ("RRGGBB"), for the SmartArt style colours. */
export async function themeColors(editor: EditorController): Promise<string[]> {
  try {
    const settings = await query<{ themeColors?: unknown[] }>(editor, "doc.settings");
    return (settings?.themeColors ?? []).map(hexOf).filter((x): x is string => !!x);
  } catch {
    return [];
  }
}
