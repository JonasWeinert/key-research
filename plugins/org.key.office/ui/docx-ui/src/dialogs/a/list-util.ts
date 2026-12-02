// List levels as the engine's `list.get` / `list.define` speak them, and the number samples the
// list dialogs preview (wordcraft_doc's NumFormat::format for the formats the dialogs offer).
import "./lists.css";

export const LEVELS = 9;

/** A level as `list.get` returns it and `list.define` takes it (lengths in points). */
export interface LevelJson {
  format?: string;
  text?: string;
  start?: number;
  restartAfter?: number | null;
  style?: string | null;
  align?: string;
  alignedAt?: number;
  indentAt?: number;
  follow?: string;
  tabAt?: number | null;
  font?: string | null;
  bold?: boolean;
  italic?: boolean;
  color?: string | null;
  legal?: boolean;
}

/** One level as the Define New Multilevel List dialog edits it. */
export interface LevelForm {
  text: string;
  format: string;
  start: number;
  restart: boolean;
  /** 1-based level the numbering restarts after (meaningful from level 2). */
  restartAfter: number;
  style: string;
  align: string;
  alignedAt: number;
  indentAt: number;
  follow: string;
  tabOn: boolean;
  tabAt: number;
  font: string;
  bold: boolean;
  italic: boolean;
  legal: boolean;
}

const finite = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const text = (v: unknown): string => (typeof v === "string" ? v : "");

/** The engine's default numbered list (levels_for(ListKind::Numbered)): 1. / a. / i. cycling, 0.25" steps. */
export function defaultLevel(i: number): LevelJson {
  const formats = ["decimal", "lowerLetter", "lowerRoman"];
  return { format: formats[i % 3], text: `%${i + 1}.`, start: 1, restartAfter: null, style: null, align: "left", alignedAt: 36 * i + 18, indentAt: 36 * (i + 1), follow: "tab", tabAt: null, font: null, bold: false, italic: false, legal: false };
}

/** LevelForm::read. */
export function readLevel(i: number, v: LevelJson | null | undefined): LevelForm {
  const l = v ?? {};
  const restartAfter = finite(l.restartAfter);
  const tabAt = finite(l.tabAt);
  return {
    text: text(l.text),
    format: text(l.format),
    start: Math.min(32767, Math.max(0, Math.round(finite(l.start) ?? 1))),
    restart: restartAfter !== 0,
    restartAfter: Math.max(1, restartAfter !== null && restartAfter > 0 ? Math.min(8, restartAfter) : i),
    style: text(l.style),
    align: text(l.align),
    alignedAt: finite(l.alignedAt) ?? 0,
    indentAt: finite(l.indentAt) ?? 0,
    follow: text(l.follow),
    tabOn: tabAt !== null,
    tabAt: tabAt ?? finite(l.indentAt) ?? 0,
    font: text(l.font),
    bold: l.bold === true,
    italic: l.italic === true,
    legal: l.legal === true,
  };
}

/** LevelForm::params: what `list.define` gets for level `i`. */
export function levelParams(l: LevelForm, i: number): LevelJson {
  return {
    format: l.format,
    text: l.text,
    start: l.start,
    restartAfter: !l.restart ? 0 : i > 0 && l.restartAfter < i ? l.restartAfter : null,
    style: l.style ? l.style : null,
    align: l.align,
    alignedAt: l.alignedAt,
    indentAt: l.indentAt,
    follow: l.follow,
    tabAt: l.tabOn && l.follow === "tab" ? l.tabAt : null,
    font: l.font.trim() ? l.font.trim() : null,
    bold: l.bold,
    italic: l.italic,
    legal: l.legal,
  };
}

const ROMAN: [number, string][] = [
  [1000, "m"], [900, "cm"], [500, "d"], [400, "cd"], [100, "c"], [90, "xc"], [50, "l"], [40, "xl"], [10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"],
];
export function roman(n: number): string {
  let out = "";
  for (const [v, s] of ROMAN) while (n >= v) (out += s), (n -= v);
  return out;
}
export function letters(n: number): string {
  if (n <= 0) return "";
  n = Math.min(n, 780);
  return String.fromCharCode(97 + ((n - 1) % 26)).repeat(Math.floor((n - 1) / 26) + 1);
}
function ordinalSuffix(n: number): string {
  if (n % 100 >= 11 && n % 100 <= 13) return "th";
  return ["th", "st", "nd", "rd"][n % 10] ?? "th";
}
const ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
function words(n: number): string {
  if (n < 20) return ONES[n];
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? "-" + ONES[n % 10] : "");
  if (n < 1000) return `${words(Math.floor(n / 100))} hundred` + (n % 100 ? " " + words(n % 100) : "");
  return `${words(Math.floor(n / 1000))} thousand` + (n % 1000 ? " " + words(n % 1000) : "");
}
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The number `n` in a level's format (bullet and none: empty). */
export function formatNumber(format: string, n: number): string {
  switch (format) {
    case "decimalZero":
      return String(n).padStart(2, "0");
    case "upperRoman":
      return roman(n).toUpperCase();
    case "lowerRoman":
      return roman(n);
    case "upperLetter":
      return letters(n).toUpperCase();
    case "lowerLetter":
      return letters(n);
    case "ordinal":
      return `${n}${ordinalSuffix(n)}`;
    case "cardinalText":
      return capital(words(n));
    case "bullet":
    case "none":
      return "";
    default:
      return String(n);
  }
}

/** ListForm::sample: level `k`'s number as its first item shows it (`%n` → level n's start). */
export function sample(levels: LevelForm[], k: number): string {
  const l = levels[k];
  if (!l) return "";
  if (l.format === "none") return "";
  if (l.format === "bullet") return l.text;
  let out = "";
  const chars = [...l.text];
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i];
    const d = c === "%" ? Number.parseInt(chars[i + 1] ?? "", 10) : NaN;
    if (c === "%" && Number.isInteger(d)) {
      i++;
      const j = Math.min(LEVELS - 1, Math.max(0, d - 1));
      const lv = levels[j];
      const fmt = l.legal && j !== k ? "decimal" : lv?.format ?? "decimal";
      out += formatNumber(fmt, Math.max(1, lv?.start ?? 1));
    } else out += c;
  }
  return out;
}
