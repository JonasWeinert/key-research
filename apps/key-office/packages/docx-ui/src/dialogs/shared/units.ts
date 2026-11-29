// Measurements in dialogs. The engine speaks points (twips only inside it); fields show the
// user's unit and accept any unit typed with the number ("2.5 cm", "1\"", "12 pt", "3 pi").

export type Unit = "pt" | "in" | "cm" | "mm" | "pi" | "px";

/** Points per unit. */
export const POINTS: Record<Unit, number> = { pt: 1, in: 72, cm: 72 / 2.54, mm: 72 / 25.4, pi: 12, px: 0.75 };

const SUFFIX: Record<Unit, string> = { pt: " pt", in: "\"", cm: " cm", mm: " mm", pi: " pi", px: " px" };

const ALIASES: [RegExp, Unit][] = [
  [/^(pt|pts|point|points|punkt)$/, "pt"],
  [/^(in|inch|inches|"|”|″|'')$/, "in"],
  [/^(cm|zentimeter|centimeter|centimeters|centimetre|centimetres)$/, "cm"],
  [/^(mm|millimeter|millimeters|millimetre|millimetres)$/, "mm"],
  [/^(pi|pc|pica|picas)$/, "pi"],
  [/^(px|pixel|pixels)$/, "px"],
];

let defaultUnit: Unit | null = null;

/** The unit length fields show: Key's preference when set, else inches in the US and centimetres elsewhere. */
export function lengthUnit(): Unit {
  if (defaultUnit) return defaultUnit;
  const lang = typeof navigator !== "undefined" ? navigator.language : "en-US";
  return /^en-(US|LR)|^my/.test(lang) ? "in" : "cm";
}
export function setLengthUnit(unit: Unit | null): void {
  defaultUnit = unit;
}

export function unitOf(text: string): Unit | null {
  const t = text.trim().toLowerCase();
  for (const [re, unit] of ALIASES) if (re.test(t)) return unit;
  return null;
}

/** Parses "2,5 cm", "1.5\"", "12" (in `fallback`) to points; null when it isn't a measurement. */
export function parseLength(text: string, fallback: Unit = lengthUnit()): number | null {
  const m = /^\s*([-+]?(?:\d+(?:[.,]\d*)?|[.,]\d+))\s*([^\d\s].*)?$/.exec(text);
  if (!m) return null;
  const n = Number(m[1].replace(",", "."));
  if (!Number.isFinite(n)) return null;
  const unit = m[2] ? unitOf(m[2]) : fallback;
  if (!unit) return null;
  return n * POINTS[unit];
}

/** Rounds to the precision a unit shows (0.01 for in/cm, 0.1 for mm/pt). */
export function roundIn(value: number, unit: Unit): number {
  const digits = unit === "in" || unit === "cm" || unit === "pi" ? 100 : 10;
  return Math.round(value * digits) / digits;
}

/** Formats points in `unit`: `2.54 cm`, `1"`, `12 pt`. */
export function formatLength(points: number, unit: Unit = lengthUnit(), withSuffix = true): string {
  const v = roundIn(points / POINTS[unit], unit);
  const s = String(Object.is(v, -0) ? 0 : v);
  return withSuffix ? s + SUFFIX[unit] : s;
}

/** Twentieths of a point (twips) ↔ points, for commands that take twips. */
export const twipsToPoints = (twips: number) => twips / 20;
export const pointsToTwips = (points: number) => Math.round(points * 20);
/** EMU (pictures, shapes) ↔ points. */
export const emuToPoints = (emu: number) => emu / 12700;
export const pointsToEmu = (points: number) => Math.round(points * 12700);

/** Parses a plain number ("1,5" too); null when empty or not a number. */
export function parseNumber(text: string): number | null {
  const t = text.trim().replace(",", ".");
  if (!t) return null;
  const n = Number(t.replace(/\s*(pt|%|x|li|lines?)$/i, ""));
  return Number.isFinite(n) ? n : null;
}

export const clamp = (v: number, min = -Infinity, max = Infinity) => Math.min(max, Math.max(min, v));
