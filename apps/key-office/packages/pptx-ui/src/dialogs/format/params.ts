// The pure part of PowerPoint's Format, Arrange, Review and slide dialogs: reading the engine's
// seeds and shape JSON, and building the params each dialog's OK sends (egui's
// crates/ui-egui/src/dialogs/{size_position,columns,body}.rs). No React here, so it is tested on its own.

export type P = Record<string, unknown>;

export const obj = (v: unknown): P => (v && typeof v === "object" && !Array.isArray(v) ? (v as P) : {});
export const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
export const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
export const bool = (v: unknown): boolean | undefined => (typeof v === "boolean" ? v : undefined);
export const arrOf = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const round = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;
const same = (a: number, b: number) => Math.abs(a - b) < 0.005;

/** A dialog's seed: an engine request's `params`, else the props themselves (`ui.dialog`, input dialogs). */
export function seedOf(props: P | undefined): P {
  const p = props ?? {};
  return p.kind === "dialog" && p.params && typeof p.params === "object" ? (p.params as P) : p;
}

// ── Size and Position ──────────────────────────────────────────────────
export interface SizePosition {
  x: number;
  y: number;
  w: number;
  h: number;
  rot: number;
  /** Percent of the size the dialog opened with. */
  scaleW: number;
  scaleH: number;
  lockAspect: boolean;
  /** Whether each axis was last set by its size or its scale (several shapes scale each their own). */
  by: { w: "size" | "scale"; h: "size" | "scale" };
}

/** The engine's `{x,y,w,h,rot,scaleW,scaleH,lockAspect}` seed, filled from the selected shape. */
export function sizePositionSeed(params: P, shape?: { x?: number; y?: number; w?: number; h?: number; rotation?: number } | null): SizePosition {
  return {
    x: num(params.x) ?? num(shape?.x) ?? 0,
    y: num(params.y) ?? num(shape?.y) ?? 0,
    w: num(params.w) ?? num(shape?.w) ?? 72,
    h: num(params.h) ?? num(shape?.h) ?? 72,
    rot: num(params.rot) ?? num(shape?.rotation) ?? 0,
    scaleW: num(params.scaleW) ?? 100,
    scaleH: num(params.scaleH) ?? 100,
    lockAspect: bool(params.lockAspect) ?? false,
    by: { w: "size", h: "size" },
  };
}

/** One size field edited: its scale (or size) follows, and with the aspect locked the other side too.
 *  `base` is the size the dialog opened with (scale 100 %). */
export function editSize(s: SizePosition, base: { w: number; h: number }, field: "w" | "h" | "scaleW" | "scaleH", value: number): SizePosition {
  const ratio = base.h > 0 ? base.w / base.h : 1;
  const next = { ...s, by: { ...s.by } };
  const pct = (pt: number, b: number) => (b > 0 ? (pt / b) * 100 : 100);
  const setW = (w: number, via: "size" | "scale") => {
    next.w = Math.max(0, w);
    next.scaleW = pct(next.w, base.w);
    next.by.w = via;
  };
  const setH = (h: number, via: "size" | "scale") => {
    next.h = Math.max(0, h);
    next.scaleH = pct(next.h, base.h);
    next.by.h = via;
  };
  if (field === "w") setW(value, "size");
  if (field === "h") setH(value, "size");
  if (field === "scaleW") setW((base.w * value) / 100, "scale");
  if (field === "scaleH") setH((base.h * value) / 100, "scale");
  if (s.lockAspect) {
    if (field === "w" || field === "scaleW") setH(ratio > 0 ? next.w / ratio : next.w, next.by.w);
    else setW(next.h * ratio, next.by.h);
  }
  return next;
}

/** Turning Lock aspect ratio on brings the height back in line with the width. */
export function lockAspect(s: SizePosition, base: { w: number; h: number }, on: boolean): SizePosition {
  const next = { ...s, lockAspect: on };
  return on ? editSize(next, base, s.by.w === "scale" ? "scaleW" : "w", s.by.w === "scale" ? s.scaleW : s.w) : next;
}

/** `shape.sizePosition` params for what changed (null: nothing did). A side set by its scale goes as
 *  the scale, so several selected shapes each scale from their own size. */
export function sizePositionParams(seed: SizePosition, now: SizePosition): P | null {
  const out: P = {};
  if (!same(now.x, seed.x)) out.x = round(now.x);
  if (!same(now.y, seed.y)) out.y = round(now.y);
  if (!same(now.rot, seed.rot)) out.rot = round(((now.rot % 360) + 360) % 360);
  if (!same(now.w, seed.w)) {
    if (now.by.w === "scale") out.scaleW = round(now.scaleW);
    else out.w = round(now.w);
  }
  if (!same(now.h, seed.h)) {
    if (now.by.h === "scale") out.scaleH = round(now.scaleH);
    else out.h = round(now.h);
  }
  if (now.lockAspect !== seed.lockAspect) out.lockAspect = now.lockAspect;
  return Object.keys(out).length ? out : null;
}

// ── Columns ────────────────────────────────────────────────────────────
/** `format.columns` with the fields that changed (the egui `columns_value`); null when neither did. */
export function columnsParams(seed: { count: number; spacing: number }, now: { count: number | null; spacing: number | null }): P | null {
  const out: P = {};
  if (now.count !== null && now.count !== seed.count) {
    if (!Number.isInteger(now.count) || now.count < 1 || now.count > 16) throw new Error("Number of columns must be a whole number from 1 to 16.");
    out.count = now.count;
  }
  if (now.spacing !== null && !same(now.spacing, seed.spacing)) {
    if (now.spacing < 0 || now.spacing > 22 * 72) throw new Error("Spacing must be from 0 to 22 inches.");
    out.spacing = round(now.spacing);
  }
  return Object.keys(out).length ? out : null;
}

// ── Bullets and Numbering ──────────────────────────────────────────────
export const BULLET_CHARS = ["•", "○", "■", "□", "◆", "➢", "✓", "–", "★"];
export const NUMBER_SCHEMES: [string, string][] = [
  ["arabicPeriod", "1. 2. 3."],
  ["arabicParenR", "1) 2) 3)"],
  ["romanUcPeriod", "I. II. III."],
  ["romanLcPeriod", "i. ii. iii."],
  ["alphaUcPeriod", "A. B. C."],
  ["alphaLcParenR", "a) b) c)"],
  ["alphaLcPeriod", "a. b. c."],
];
/** The bullet colours PowerPoint's theme row offers, by DeckCraft's scheme names; `""` is Automatic. */
export const BULLET_COLORS: [string, string][] = [
  ["", "Automatic"], ["tx1", "Text"], ["accent1", "Accent 1"], ["accent2", "Accent 2"], ["accent3", "Accent 3"], ["accent4", "Accent 4"], ["accent5", "Accent 5"], ["accent6", "Accent 6"],
];

export interface Bullets {
  tab: "bulleted" | "numbered";
  /** The bullet character, or "none". */
  char: string;
  /** The numbering scheme, or "none". */
  scheme: string;
  start: number;
  /** Percent of the text size. */
  size: number;
  /** `""` (automatic), a scheme name (`accent1`) or `#RRGGBB`. */
  color: string;
}

/** The first listed paragraph of `shape.inspect`'s text (else the first), as the dialog's start. */
export function bulletsSeed(inspect: unknown, numbered?: boolean): Bullets {
  const paras = (obj(obj(obj(inspect).shape).text).paragraphs as unknown[] | undefined) ?? [];
  const props = paras.map((p) => obj(obj(p).props));
  const listed = props.find((p) => {
    const k = obj(p.bullet).kind;
    return k === "char" || k === "autoNum";
  }) ?? props[0] ?? {};
  const b = obj(listed.bullet);
  const isNum = b.kind === "autoNum";
  const size = num(listed.bulletSize);
  return {
    tab: (numbered ?? isNum) ? "numbered" : "bulleted",
    char: b.kind === "char" ? (str(b.char) ?? "•") : "•",
    scheme: isNum ? (str(b.scheme) ?? "arabicPeriod") : "arabicPeriod",
    start: isNum ? (num(b.start_at) ?? num(b.startAt) ?? 1) : 1,
    size: size !== undefined ? Math.round(size * 100) : 100,
    color: colorOf(listed.bulletColor),
  };
}

/** DeckCraft's colour JSON (`{base: {kind: "scheme", slot}}`, `{base: {kind: "rgb", rgb}}`) as a dialog value. */
export function colorOf(v: unknown): string {
  const base = obj(obj(v).base);
  if (base.kind === "scheme") return str(base.slot) ?? "";
  if (base.kind === "rgb") {
    const rgb = base.rgb;
    if (typeof rgb === "string") return rgb.startsWith("#") ? rgb.slice(0, 7).toUpperCase() : `#${rgb.slice(0, 6).toUpperCase()}`;
    if (Array.isArray(rgb) && rgb.length >= 3) return `#${rgb.slice(0, 3).map((c) => Number(c).toString(16).padStart(2, "0")).join("").toUpperCase()}`;
    const o = obj(rgb);
    if (num(o.r) !== undefined) return `#${[o.r, o.g, o.b].map((c) => Number(c).toString(16).padStart(2, "0")).join("").toUpperCase()}`;
  }
  return "";
}

/** The command Bullets and Numbering's OK runs (the egui `dlg_bullets`). */
export function bulletsCommand(b: Bullets): [string, P] {
  if (b.tab === "numbered") {
    if (b.scheme === "none") return ["format.numbering", { on: false }];
    const p: P = { on: true, scheme: b.scheme, start: Math.max(1, Math.min(32767, Math.round(b.start || 1))), size: Math.max(25, Math.min(400, Math.round(b.size))) };
    if (b.color) p.color = b.color;
    return ["format.numbering", p];
  }
  if (b.char === "none") return ["format.bullets", { on: false }];
  const char = [...b.char.trim()][0] ?? "•";
  const p: P = { on: true, char, size: Math.max(25, Math.min(400, Math.round(b.size))) };
  if (b.color) p.color = b.color;
  return ["format.bullets", p];
}

// ── Action Settings ────────────────────────────────────────────────────
export type ActionKind = "none" | "next" | "previous" | "first" | "last" | "lastViewed" | "endShow" | "customShow" | "slide" | "url" | "program" | "playMedia";
export const HYPERLINK_TARGETS: [ActionKind, string][] = [
  ["next", "Next Slide"], ["previous", "Previous Slide"], ["first", "First Slide"], ["last", "Last Slide"], ["lastViewed", "Last Slide Viewed"], ["endShow", "End Show"],
  ["customShow", "Custom Show…"], ["slide", "Slide…"], ["url", "URL…"],
];
export const isHyperlink = (k: ActionKind) => HYPERLINK_TARGETS.some(([t]) => t === k);

export interface ActionState {
  kind: ActionKind;
  /** Slide index (for `slide`). */
  slide: number;
  url: string;
  show: string;
  path: string;
  highlight: boolean;
}

const ACTION_KINDS: Record<string, ActionKind> = {
  url: "url", slide: "slide", nextSlide: "next", previousSlide: "previous", firstSlide: "first", lastSlide: "last", endShow: "endShow", lastViewed: "lastViewed", customShow: "customShow", program: "program", playMedia: "playMedia",
};

/** A shape's `click`/`hover` from `shape.inspect` (`{action: {kind, …}, highlightClick}`). Slides
 *  are named by the engine's slide id there; `slideIds` (in deck order) turns it into an index. */
export function actionFromShape(link: unknown, slideIds: number[]): ActionState {
  const l = obj(link);
  const a = obj(l.action);
  const kind = ACTION_KINDS[str(a.kind) ?? ""] ?? "none";
  const slideId = num(a.slide);
  const at = slideId === undefined ? -1 : slideIds.indexOf(slideId);
  return {
    kind,
    slide: at >= 0 ? at : 0,
    url: kind === "url" ? (str(a.url) ?? "") : "https://",
    show: str(a.name) ?? "",
    path: str(a.path) ?? "",
    highlight: link == null ? true : (bool(l.highlightClick) ?? true),
  };
}

/** `shape.action` for one tab (the egui `dlg_action`). */
export function actionParams(on: "click" | "hover", s: ActionState): P {
  const p: P = { on, action: s.kind, highlight: s.highlight };
  if (s.kind === "url") {
    const url = s.url.trim();
    if (!url || url === "https://") throw new Error("Type the address to link to.");
    p.url = url;
  } else if (s.kind === "slide") p.slide = s.slide;
  else if (s.kind === "customShow") {
    if (!s.show.trim()) throw new Error("Choose a custom show.");
    p.show = s.show.trim();
  } else if (s.kind === "program") {
    if (!s.path.trim()) throw new Error("Type the program to run.");
    p.path = s.path.trim();
  }
  return p;
}

export function sameAction(a: ActionState, b: ActionState): boolean {
  if (a.kind !== b.kind || a.highlight !== b.highlight) return false;
  if (a.kind === "url") return a.url.trim() === b.url.trim();
  if (a.kind === "slide") return a.slide === b.slide;
  if (a.kind === "customShow") return a.show.trim() === b.show.trim();
  if (a.kind === "program") return a.path.trim() === b.path.trim();
  return true;
}

// ── Changed-only option dialogs (Media Options, Chart Elements, Placeholders) ─
/** The entries of `now` that differ from `seed` (all of them without a seed). */
export function changedOnly<T extends object>(seed: Partial<T> | null, now: T): Partial<T> | null {
  const out: Partial<T> = {};
  for (const k of Object.keys(now) as (keyof T)[]) if (!seed || JSON.stringify(now[k]) !== JSON.stringify(seed[k])) out[k] = now[k];
  return Object.keys(out).length ? out : null;
}

export interface MediaOptions {
  autoplay: boolean;
  loop: boolean;
  rewind: boolean;
  acrossSlides: boolean;
  hide: boolean;
  fullScreen: boolean;
  /** 0..1. */
  volume: number;
}
export function mediaOptionsSeed(info: unknown): MediaOptions {
  const o = obj(obj(info).options);
  return {
    autoplay: bool(o.autoplay) ?? false,
    loop: bool(o.loop) ?? false,
    rewind: bool(o.rewind) ?? false,
    acrossSlides: bool(o.acrossSlides) ?? false,
    hide: bool(o.hide) ?? false,
    fullScreen: bool(o.fullScreen) ?? false,
    volume: num(o.volume) ?? 1,
  };
}

export interface ChartElements {
  /** null: no title. */
  title: string | null;
  /** b | t | l | r, or null for no legend. */
  legend: "b" | "t" | "l" | "r" | null;
  dataLabels: boolean;
  gridlines: boolean;
}
/** A chart's elements from `shape.inspect` (its `shape.kind` is the chart). */
export function chartElementsSeed(inspect: unknown): ChartElements {
  const k = obj(obj(obj(inspect).shape).kind);
  const legend = str(k.legend);
  return {
    title: typeof k.title === "string" ? k.title : null,
    legend: legend === "b" || legend === "t" || legend === "l" || legend === "r" ? legend : null,
    dataLabels: bool(k.dataLabels) ?? false,
    gridlines: bool(k.gridlines) ?? false,
  };
}

/** Placeholder kinds DeckCraft reports (`shape.inspect` › `ph.kind`) as the placeholder dialogs' keys. */
export function placeholderKeys(kinds: string[]): Set<string> {
  const out = new Set<string>();
  for (const k of kinds) {
    if (k === "title" || k === "ctrTitle") out.add("title");
    if (k === "dt" || k === "date") out.add("date");
    if (k === "ftr" || k === "footer") out.add("footer");
    if (k === "sldNum" || k === "slideNum") out.add("pageNumber");
    if (k === "hdr" || k === "header") out.add("header");
    if (k === "sldImg" || k === "slideImage") out.add("slideImage");
    if (k === "body") out.add("body");
  }
  if (out.has("date") || out.has("footer") || out.has("pageNumber")) out.add("footers");
  return out;
}

// ── Spelling ───────────────────────────────────────────────────────────
export interface SpellingIssue {
  slide: number;
  shape?: number;
  row?: number;
  col?: number;
  notes?: boolean;
  para: number;
  start: number;
  end: number;
  word: string;
  lang?: string;
  suggestions: string[];
  repeated?: boolean;
  /** For a repeated word: where the text to delete starts (the end of the first word). */
  deleteFrom?: number;
}

export function parseIssues(v: unknown): SpellingIssue[] {
  if (!Array.isArray(v)) return [];
  return v.map((x) => {
    const o = obj(x);
    return {
      slide: num(o.slide) ?? 0,
      shape: num(o.shape),
      row: num(o.row),
      col: num(o.col),
      notes: bool(o.notes),
      para: num(o.para) ?? 0,
      start: num(o.start) ?? 0,
      end: num(o.end) ?? 0,
      word: str(o.word) ?? "",
      lang: str(o.lang),
      suggestions: Array.isArray(o.suggestions) ? o.suggestions.filter((s): s is string => typeof s === "string") : [],
      repeated: bool(o.repeated),
      deleteFrom: num(o.deleteFrom),
    };
  });
}

/** Reading order: by slide, the slide's shapes as the engine walks them, then the notes; within a
 *  paragraph by position (the engine lists repeated words before misspellings). */
export function orderIssues(list: SpellingIssue[]): SpellingIssue[] {
  const where = new Map<string, number>();
  const placeOf = (i: SpellingIssue) => {
    const k = `${i.slide}:${i.notes ? "n" : i.shape}:${i.row ?? ""}:${i.col ?? ""}`;
    if (!where.has(k)) where.set(k, where.size);
    return where.get(k)!;
  };
  return list
    .map((i) => ({ i, at: placeOf(i) }))
    .sort((a, b) => a.i.slide - b.i.slide || Number(!!a.i.notes) - Number(!!b.i.notes) || a.at - b.at || a.i.para - b.i.para || a.i.start - b.i.start)
    .map((x) => x.i);
}

/** Where an issue is, to skip it once (Ignore) and find it again after the list is re-read. */
export const issueKey = (i: SpellingIssue) => [i.slide, i.notes ? "n" : i.shape ?? "", i.row ?? "", i.col ?? "", i.para, i.start, i.word, i.repeated ? "r" : ""].join(":");

/** Issues from the one at or after `from` (slide, then order found), wrapping, skipping `skip`. */
export function nextIssue(list: SpellingIssue[], skip: Set<string>, from = 0): number {
  if (!list.length) return -1;
  for (let n = 0; n < list.length; n++) {
    const i = (from + n) % list.length;
    if (!skip.has(issueKey(list[i]))) return i;
  }
  return -1;
}

/** `review.spellingChange` for one word (or every one with `all`). */
export function spellingChangeParams(i: SpellingIssue, to: string, all = false): P {
  if (all) return { word: i.word, to, all: true };
  const p: P = { shape: i.shape, word: i.word, to, para: i.para, start: i.start };
  if (i.row !== undefined && i.col !== undefined) {
    p.row = i.row;
    p.col = i.col;
  }
  return p;
}

/** A word in the notes changed: the notes text with line `para`'s word at `start` replaced. */
export function replaceInNotes(notes: string, para: number, start: number, word: string, to: string): string | null {
  const lines = notes.split("\n");
  const chars = [...(lines[para] ?? "")];
  const n = [...word].length;
  if (chars.slice(start, start + n).join("") !== word) return null;
  lines[para] = [...chars.slice(0, start), ...to, ...chars.slice(start + n)].join("");
  return lines.join("\n");
}

/** A repeated word's deletion: the text from `deleteFrom` to its end, read from the paragraph's
 *  text when known (the gap may be tabs or no-break spaces), else spaces. */
export function repeatedGap(i: SpellingIssue, paragraph?: string): string {
  const from = i.deleteFrom ?? i.start;
  if (paragraph !== undefined) {
    const gap = [...paragraph].slice(from, i.end).join("");
    if (gap.endsWith(i.word) || gap.toLowerCase().endsWith(i.word.toLowerCase())) return gap;
  }
  return " ".repeat(Math.max(0, i.start - from)) + i.word;
}
