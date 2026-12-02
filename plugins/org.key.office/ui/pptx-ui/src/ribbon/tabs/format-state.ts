// What the ribbon reads from the selection's formatting (`FormatState`, its `extra` and the shape
// the patch puts in `extra.shape`): pressed toggles, the checked row of a menu, the colour a
// palette marks. Mixed values (null, or a field named in the shape's `mixed`) check nothing. Pure.
import { HIGHLIGHTS } from "@key/office-kit/ribbon/colors";
import type { Read } from "@key/office-kit/ribbon/model";
import type { EditorSnapshot } from "@key/office-kit/state/editor";
import type { ShapeFormat } from "../../engine/protocol";

type Format = EditorSnapshot["format"];

/** Underline styles: the DOCX protocol's name (what `format.underline` reports) and DeckCraft's
 *  (what the command takes). */
export const UNDERLINES: [state: string, deck: string][] = [
  ["single", "sng"],
  ["double", "dbl"],
  ["thick", "heavy"],
  ["dotted", "dotted"],
  ["dottedHeavy", "dottedHeavy"],
  ["dash", "dash"],
  ["dashLong", "dashLong"],
  ["dotDash", "dotDash"],
  ["dotDotDash", "dotDotDash"],
  ["wave", "wavy"],
  ["doubleWave", "wavyDbl"],
  ["wavyHeavy", "wavyHeavy"],
  ["words", "words"],
];

/** The DeckCraft style of a reported underline (`none` for none, null when mixed). DeckCraft's own
 *  names pass through (an older host reported them). */
export function deckUnderline(state: string | null | undefined): string | null {
  if (state == null) return null;
  if (state === "none") return "none";
  return UNDERLINES.find(([s]) => s === state)?.[1] ?? (UNDERLINES.some(([, d]) => d === state) ? state : null);
}
/** The reported (DOCX) name of a DeckCraft underline style. */
export function stateUnderline(deck: string): string {
  return UNDERLINES.find(([, d]) => d === deck)?.[0] ?? deck;
}

/** The selected shape as the patch describes it (`extra.shape`; `shape` before `sharedPatch`). */
export function shapeOf(f: Format): ShapeFormat | null {
  return ((f.extra?.shape as ShapeFormat | undefined) ?? (f as { shape?: ShapeFormat }).shape ?? null) || null;
}
/** The selected shapes don't share `key`. */
export const mixedField = (sh: ShapeFormat | null, key: string) => !!sh?.mixed?.includes(key);

/** A run toggle's pressed state: the formatting (false where it is mixed), else the command's. */
export function pressed(cmd: string, key: keyof Format): Read<boolean> {
  return (s) => {
    const v = s.format[key];
    if (typeof v === "boolean") return v;
    if (v === null) return false;
    return !!s.commands[cmd]?.checked;
  };
}

const near = (a: number | null | undefined, b: number) => typeof a === "number" && Math.abs(a - b) < 0.005;

/** Line spacing in lines (DeckCraft's `{kind: "pct", v}`; `{lines}`), null for exact points or mixed. */
export function spacingLines(ls: unknown): number | null {
  if (typeof ls === "number") return ls;
  const v = ls as { kind?: string; v?: unknown; lines?: unknown } | null | undefined;
  if (!v || typeof v !== "object") return null;
  if (typeof v.lines === "number") return v.lines;
  if (v.kind === "pct" && typeof v.v === "number") return v.v;
  return null;
}
export const lineSpacingIs = (lines: number): Read<boolean> => (s) => near(spacingLines(s.format.lineSpacing), lines);

/** Character spacing (pt) where the selection agrees. */
export const characterSpacingIs = (pt: number): Read<boolean> => (s) => near(s.format.extra?.characterSpacing as number | undefined, pt);
/** Caps (`none`, `small`, `all`) where the selection agrees: a reported null is none. */
export function capsOf(f: Format): string | null {
  if (!f.extra || !("caps" in f.extra)) return null;
  return typeof f.extra.caps === "string" ? f.extra.caps : "none";
}

/** A text box's direction as `format.direction` names it, from the body's `vert`. */
export function directionOf(vert: unknown): string | null {
  switch (vert) {
    case "horizontal":
      return "horizontal";
    case "vertical":
    case "eaVertical":
    case "mongolianVertical":
      return "rotate90";
    case "vertical270":
      return "rotate270";
    case "stacked":
    case "stackedRtl":
      return "stacked";
    default:
      return null;
  }
}
/** The selected text box's body (resolved), unless the shapes differ. */
export function bodyOf(f: Format): Record<string, unknown> | null {
  const sh = shapeOf(f);
  if (!sh || mixedField(sh, "textBody")) return null;
  return (sh.textBody as Record<string, unknown> | undefined) ?? null;
}
export const anchorIs = (anchor: string): Read<boolean> => (s) => bodyOf(s.format)?.anchor === anchor;
export const directionIs = (dir: string): Read<boolean> => (s) => {
  const b = bodyOf(s.format);
  return !!b && directionOf(b.vert ?? "horizontal") === dir;
};
export const columnsAre = (count: number): Read<boolean> => (s) => {
  const b = bodyOf(s.format);
  return !!b && (typeof b.columns === "number" ? b.columns : 1) === count;
};

/** The outline's preset dash (`solid` for none), null when mixed or custom. */
export function dashOf(sh: ShapeFormat | null): string | null {
  if (!sh || mixedField(sh, "lineStyle") || !sh.lineStyle) return null;
  const d = sh.lineStyle.dash as { kind?: string; name?: string } | string | null | undefined;
  if (d == null) return "solid";
  if (typeof d === "string") return d;
  return d.kind === "preset" && d.name ? d.name : null;
}
export const lineWidthIs = (w: number): Read<boolean> => (s) => {
  const sh = shapeOf(s.format);
  return !!sh && !mixedField(sh, "lineWidth") && sh.line !== "none" && near(sh.lineWidth, w);
};
export const dashIs = (dash: string): Read<boolean> => (s) => {
  const sh = shapeOf(s.format);
  return !!sh && sh.line !== "none" && dashOf(sh) === dash;
};

/** Which of Shape Effects' rows are on (null when the shapes differ, or nothing is selected). */
export type EffectKey = "shadow" | "reflection" | "glow" | "softEdges";
export function effectsOn(sh: ShapeFormat | null): Record<EffectKey, boolean> | null {
  if (!sh || mixedField(sh, "effects") || !sh.effects) return null;
  const e = sh.effects;
  return { shadow: !!e.shadow && e.shadow !== "none", reflection: !!e.reflection, glow: !!e.glow, softEdges: (e.softEdges ?? 0) > 0 };
}
/** No effect at all (3-D and bevels included). */
export function noEffects(sh: ShapeFormat | null): boolean {
  const on = effectsOn(sh);
  return !!on && !Object.values(on).some(Boolean) && !sh!.effects!.bevel && !sh!.effects!.threeD;
}

// ── colours a palette marks ─────────────────────────────────────────────

/** `#RRGGBB` as reported, null for anything else (none, a fill kind, mixed). */
export const hexOf = (v: unknown): string | null => (typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v) ? v.toUpperCase() : null);
/** The highlight palette's id for a reported highlight (`#RRGGBB`), null for none or mixed. */
export function highlightId(v: unknown): string | null {
  const h = hexOf(v);
  if (!h) return null;
  return HIGHLIGHTS.find((x) => `#${x.hex}` === h)?.id ?? h;
}
export const textColor: Read<string | null> = (s) => hexOf(s.format.color);
export const highlightColor: Read<string | null> = (s) => highlightId(s.format.highlight);
export const fillColor: Read<string | null> = (s) => {
  const sh = shapeOf(s.format);
  return sh && !mixedField(sh, "fill") ? hexOf(sh.fill) : null;
};
export const lineColor: Read<string | null> = (s) => {
  const sh = shapeOf(s.format);
  return sh && !mixedField(sh, "line") ? hexOf(sh.line) : null;
};

/** A frame size (pt) for the Size group, blank when the shapes differ. */
export function frameSize(f: Format, key: "w" | "h"): number | null {
  const sh = shapeOf(f);
  if (!sh || mixedField(sh, key)) return null;
  return typeof sh[key] === "number" ? sh[key] : null;
}
