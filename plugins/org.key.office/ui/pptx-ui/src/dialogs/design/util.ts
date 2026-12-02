// Pure helpers for PowerPoint's Design, Insert, Transitions, Animations and Slide Show dialogs:
// what each dialog sends (DeckCraft's command params) and how it reads the engine's answers.
// Ported from egui (crates/ui-egui/src/dialogs/{body,slide_size,trim,photo_album}.rs,
// ribbon/{transitions,animations}.rs and deckcraft_model::anim::transition_option_label).
import { arr, bool, num, obj, str } from "@key/office-kit/dialogs/engine";

type P = Record<string, unknown>;

// ── slide size ─────────────────────────────────────────────────────────
/** DeckCraft's slide sizes (deckcraft_model::defaults::SLIDE_SIZES), landscape, in points. */
export const SLIDE_SIZES: [string, number, number][] = [
  ["Widescreen (16:9)", 960, 540],
  ["Standard (4:3)", 720, 540],
  ["On-screen Show (16:10)", 720, 450],
  ["Letter Paper (8.5x11 in)", 720, 540],
  ["Ledger Paper (11x17 in)", 960, 720],
  ["A3 Paper (297x420 mm)", 1008, 756],
  ["A4 Paper (210x297 mm)", 780, 540],
  ["B4 (ISO) Paper (250x353 mm)", 852, 639],
  ["B5 (ISO) Paper (176x250 mm)", 598, 448.5],
  ["35mm Slides", 810, 540],
  ["Overhead", 720, 540],
  ["Banner", 576, 72],
  ["Square (1:1)", 540, 540],
  ["Portrait (9:16)", 540, 960],
];

/** The preset a `w`×`h` slide is (either way round, within half a point), else -1. The first wins. */
export function sizePreset(w: number, h: number): number {
  return SLIDE_SIZES.findIndex(([, pw, ph]) => (Math.abs(pw - w) < 0.5 && Math.abs(ph - h) < 0.5) || (Math.abs(pw - h) < 0.5 && Math.abs(ph - w) < 0.5));
}

/** Turns `w`×`h` to the orientation asked for. */
export function oriented(w: number, h: number, portrait: boolean): [number, number] {
  return portrait ? [Math.min(w, h), Math.max(w, h)] : [Math.max(w, h), Math.min(w, h)];
}

/** PowerPoint asks Maximize or Ensure Fit only when the content can't just scale evenly. */
export function needsScaleChoice(from: [number, number], to: [number, number]): boolean {
  const a = from[0] / Math.max(1, from[1]);
  const b = to[0] / Math.max(1, to[1]);
  return Math.abs(a - b) > 1e-3;
}

/** `design.slideSize` for the size chosen; null when nothing changes. */
export function slideSizeParams(from: [number, number], to: [number, number], scale: "maximize" | "ensureFit"): P | null {
  const w = Math.min(4032, Math.max(72, to[0]));
  const h = Math.min(4032, Math.max(72, to[1]));
  if (Math.abs(w - from[0]) < 0.01 && Math.abs(h - from[1]) < 0.01) return null;
  return { w: Math.round(w * 100) / 100, h: Math.round(h * 100) / 100, scale: needsScaleChoice(from, [w, h]) ? scale : "ensureFit" };
}

// ── header and footer ──────────────────────────────────────────────────
export interface HeaderFooter {
  date: boolean;
  /** Fixed date text; "" is an automatic date. */
  dateText: string;
  fixed: boolean;
  dateFormat: string | null;
  slideNumber: boolean;
  footer: boolean;
  footerText: string;
  hideOnTitle: boolean;
}

/** The header and footer as far as the engine tells: `document.inspect`'s `headerFooter` when it
 *  has one, else what the current slide's date, footer and number placeholders show. */
export function readHeaderFooter(inspect: unknown, slide: unknown): HeaderFooter {
  const hf = obj(obj(inspect).headerFooter);
  if (Object.keys(hf).length) {
    const dateText = str(hf.dateText);
    return {
      date: bool(hf.date), dateText, fixed: dateText !== "", dateFormat: str(hf.dateFormat) || null,
      slideNumber: bool(hf.slideNumber), footer: bool(hf.footer), footerText: str(hf.footerText), hideOnTitle: bool(hf.hideOnTitle),
    };
  }
  const shapes = arr(obj(slide).shapes).map(obj);
  const ph = (k: string) => shapes.find((s) => s.placeholder === k);
  const footer = ph("ftr");
  return { date: !!ph("dt"), dateText: "", fixed: false, dateFormat: null, slideNumber: !!ph("sldNum"), footer: !!footer, footerText: footer ? str(footer.text) : "", hideOnTitle: false };
}

/** `design.headerFooter`: the date's text and format only when the user changed them (sending the
 *  default would rewrite every slide's own date field, egui `dlg_header_footer`). */
export function headerFooterParams(start: HeaderFooter, now: HeaderFooter, all: boolean): P {
  const p: P = { date: now.date, slideNumber: now.slideNumber, footer: now.footer, footerText: now.footerText, hideOnTitle: now.hideOnTitle, all };
  if (now.fixed !== start.fixed || (now.fixed && now.dateText !== start.dateText)) p.dateText = now.fixed ? now.dateText : "";
  if (!now.fixed && now.dateFormat && now.dateFormat !== start.dateFormat) p.dateFormat = now.dateFormat;
  return p;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const pad = (n: number) => String(n).padStart(2, "0");

/** The date formats (`datetime1`…`datetime13`) as US English shows `now` (deckcraft_text::datetime). */
export function dateFormats(now: Date = new Date()): [string, string][] {
  const [y, m, d, wd] = [now.getFullYear(), now.getMonth(), now.getDate(), now.getDay()];
  const yy = pad(y % 100);
  const [hh, mi, s] = [now.getHours(), now.getMinutes(), now.getSeconds()];
  const h12 = hh % 12 === 0 ? 12 : hh % 12;
  const ampm = hh < 12 ? "AM" : "PM";
  const month = MONTHS[m];
  const mon = month.slice(0, 3);
  const short = `${m + 1}/${d}/${y}`;
  const out = [
    short,
    `${DAYS[wd]}, ${month} ${d}, ${y}`,
    `${d} ${month} ${y}`,
    `${month} ${d}, ${y}`,
    `${d}-${mon}-${yy}`,
    `${month} ${yy}`,
    `${mon}-${yy}`,
    `${short} ${h12}:${pad(mi)} ${ampm}`,
    `${short} ${h12}:${pad(mi)}:${pad(s)} ${ampm}`,
    `${hh}:${pad(mi)}`,
    `${hh}:${pad(mi)}:${pad(s)}`,
    `${h12}:${pad(mi)} ${ampm}`,
    `${h12}:${pad(mi)}:${pad(s)} ${ampm}`,
  ];
  return out.map((sample, i) => [`datetime${i + 1}`, sample]);
}

// ── times ──────────────────────────────────────────────────────────────
/** Milliseconds as seconds, three decimals at most (egui `ms_as_seconds`). */
export const msToSeconds = (ms: number): number => Math.round(Math.max(0, ms)) / 1000;
/** Seconds back to whole milliseconds; junk and negatives are 0 (egui `seconds_text_to_ms`). */
export const secondsToMs = (s: number | null | undefined): number => (s == null || !Number.isFinite(s) ? 0 : Math.min(4294967295, Math.round(Math.max(0, s) * 1000)));

/** `mm:ss.fff`, PowerPoint's media times. */
export function clock(ms: number): string {
  const t = Math.max(0, Math.round(ms));
  const m = Math.floor(t / 60000);
  const s = (t % 60000) / 1000;
  return `${pad(m)}:${s.toFixed(3).padStart(6, "0")}`;
}

/** Trim Media's start and end times (the end as a time, not a trim) to `media.options`. */
export function trimParams(duration: number, start: number, end: number, fadeIn: number, fadeOut: number): P {
  const d = Math.max(0, duration);
  const s = Math.max(0, Math.round(start));
  const e = d > 0 ? Math.min(d, Math.max(s, Math.round(end))) : Math.max(s, Math.round(end));
  return { trimStart: s, trimEnd: d > 0 ? Math.max(0, d - e) : 0, fadeIn: Math.max(0, Math.round(fadeIn)), fadeOut: Math.max(0, Math.round(fadeOut)) };
}

// ── transitions ────────────────────────────────────────────────────────
export interface TransitionInfo {
  id: string;
  label: string;
  category: string;
  duration: number;
  options: string[];
}
export const transitionList = (v: unknown): TransitionInfo[] =>
  arr(v).map(obj).map((t) => ({ id: str(t.id), label: str(t.label), category: str(t.category), duration: num(t.duration) ?? 1000, options: arr(t.options).map((o) => str(o)) }));

/** A slide's transition as `slide.inspect` gives it (none when it has none). */
export interface TransitionState {
  kind: string;
  option: string;
  duration: number;
  onClick: boolean;
  after: number | null;
  sound: unknown;
  soundLoop: boolean;
  stopSound: boolean;
}
export function readTransition(slide: unknown): TransitionState {
  const t = obj(obj(slide).transition);
  return {
    kind: str(t.kind) || "none", option: str(t.option), duration: num(t.durationMs) ?? 1000,
    onClick: t.advanceOnClick === undefined ? true : bool(t.advanceOnClick), after: num(t.advanceAfterMs),
    sound: t.sound ?? null, soundLoop: bool(t.soundLoop), stopSound: bool(t.stopSound),
  };
}

const SIDE: Record<string, string> = { l: "Left", r: "Right", u: "Top", d: "Bottom" };
const OPPOSITE: Record<string, string> = { l: "r", r: "l", u: "d", d: "u" };
const side = (c: string) => SIDE[c] ?? "Bottom";
const opposite = (c: string) => OPPOSITE[c] ?? "u";
const MOVING = new Set(["push", "wipe", "cover", "uncover", "pan", "vortex", "cube", "box", "rotate", "orbit", "gallery", "conveyor", "ferris", "switch", "flip"]);

/** "fromBottomRight" → "From Bottom Right" (egui `option_label`'s fallback). */
function words(o: string): string {
  if (o === "l") return "From Left";
  if (o === "r") return "From Right";
  if (o === "u") return "From Top";
  if (o === "d") return "From Bottom";
  if (o === "horz") return "Horizontal";
  if (o === "vert") return "Vertical";
  if (o === "in") return "In";
  if (o === "out") return "Out";
  return o.replace(/^./, (c) => c.toUpperCase()).replace(/([A-Z])/g, (c, _x, i: number) => (i === 0 ? c : ` ${c}`));
}

/** A transition's option as PowerPoint names it (deckcraft_model::anim::transition_option_label). */
export function transitionOptionLabel(kind: string, o: string): string {
  const corner = (flip: boolean) => {
    if (o.length < 2) return null;
    let [h, v] = [o[0], o[1]];
    if (flip) [h, v] = [opposite(h), opposite(v)];
    return `From ${side(v)}-${side(h)}`;
  };
  if (o === "horz") return "Horizontal";
  if (o === "vert") return "Vertical";
  switch (kind) {
    case "split": return `${o.startsWith("horz") ? "Horizontal" : "Vertical"} ${o.endsWith("In") ? "In" : "Out"}`;
    case "fade": return o === "throughBlack" ? "Through Black" : "Smoothly";
    case "cut": return o === "throughBlack" ? "Through Black" : "Cut";
    case "clock": return o === "counterClockwise" ? "Counterclockwise" : o === "wedge" ? "Wedge" : "Clockwise";
    case "ripple": return o === "center" ? "Center" : (corner(true) ?? "Center");
    case "glitter": {
      const hex = o.startsWith("hex");
      const d = (hex ? o.slice(3) : o).toLowerCase();
      return `${hex ? "Hexagons" : "Diamonds"} From ${side(d[0] ?? "l")}`;
    }
    case "pageCurlDouble": return o === "singleL" ? "Single Left" : o === "singleR" ? "Single Right" : o === "r" ? "Double Right" : "Double Left";
    case "shred": return `${o.startsWith("particles") ? "Particles" : "Strips"} ${o.endsWith("Out") ? "Out" : "In"}`;
    case "reveal": return `${o.startsWith("black") ? "Through Black" : "Smoothly"} ${o.endsWith("Right") ? "From Right" : "From Left"}`;
    case "flythrough": return `${o.startsWith("out") ? "Out" : "In"}${o.endsWith("Bounce") ? " with Bounce" : ""}`;
    case "morph": return o === "words" ? "Words" : o === "characters" ? "Characters" : "Objects";
  }
  if (kind === "zoom" && o === "rotate") return "Zoom and Rotate";
  if (MOVING.has(kind) && o.length === 2) return corner(true) ?? o;
  if (MOVING.has(kind) && o.length === 1) return `From ${side(opposite(o))}`;
  const plain: Record<string, string> = { l: "Left", r: "Right", u: "Top", d: "Bottom", in: "In", out: "Out" };
  return plain[o] ?? o;
}

export interface TransitionEdit {
  kind: string;
  option: string;
  /** Seconds. */
  duration: number;
  onClick: boolean;
  after: number | null;
  /** `keep` (the slide's own sound), `none`, `stop`, or a built-in sound's id. */
  sound: string;
  soundLoop: boolean;
}
export const transitionEditOf = (t: TransitionState): TransitionEdit => ({
  kind: t.kind, option: t.option, duration: msToSeconds(t.duration), onClick: t.onClick, after: t.after == null ? null : msToSeconds(t.after),
  sound: t.sound != null ? "keep" : t.stopSound ? "stop" : "none", soundLoop: t.soundLoop,
});

/** The commands Effect Options ends with: only what changed, Apply to All last. */
export function transitionSteps(start: TransitionEdit, now: TransitionEdit, applyAll: boolean): [string, P][] {
  const out: [string, P][] = [];
  const ms = secondsToMs(now.duration);
  const durationChanged = secondsToMs(start.duration) !== ms;
  if (now.kind !== start.kind) out.push(["transition.set", { kind: now.kind, ...(now.option ? { option: now.option } : {}), duration: ms }]);
  else if (now.option && now.option !== start.option) out.push(["transition.options", { option: now.option }]);
  const timing: P = {};
  if (now.kind === start.kind && durationChanged) timing.duration = ms;
  if (now.onClick !== start.onClick) timing.onClick = now.onClick;
  const after = now.after == null ? null : secondsToMs(now.after);
  if (after !== (start.after == null ? null : secondsToMs(start.after))) timing.after = after;
  if (Object.keys(timing).length) out.push(["transition.timing", timing]);
  if (now.sound !== start.sound) {
    if (now.sound === "none") out.push(["transition.sound", { none: true }]);
    else if (now.sound === "stop") out.push(["transition.sound", { stopPrevious: true }]);
    else if (now.sound !== "keep") out.push(["transition.sound", { builtin: now.sound, loop: now.soundLoop }]);
  } else if (now.soundLoop !== start.soundLoop && now.sound !== "none" && now.sound !== "stop") out.push(["transition.sound", { loop: now.soundLoop }]);
  if (applyAll) out.push(["transition.applyAll", {}]);
  return out;
}

export const SOUNDS: [string, string][] = [["chime", "Chime"], ["click", "Click"], ["camera", "Camera"], ["whoosh", "Whoosh"], ["drumRoll", "Drum Roll"], ["laser", "Laser"]];

// ── animations ─────────────────────────────────────────────────────────
export interface AnimationInfo {
  id: string;
  label: string;
  /** `entrance`, `emphasis`, `exit`, `path` (the animations' own class names). */
  class: string;
  options: string[];
}
const CLASS: Record<string, string> = { entr: "entrance", emph: "emphasis", exit: "exit", path: "path", mediacall: "media" };
export const animationList = (v: unknown): AnimationInfo[] =>
  arr(v).map(obj).map((a) => ({ id: str(a.id), label: str(a.label), class: CLASS[str(a.class)] ?? str(a.class), options: arr(a.options).map((o) => str(o)) }));
/** The gallery entry of an effect (its class first: `fade` is an entrance and an exit). */
export const animationInfo = (list: AnimationInfo[], effect: string, cls: string): AnimationInfo | undefined =>
  list.find((a) => a.id === effect && a.class === cls) ?? list.find((a) => a.id === effect);

export interface AnimationState {
  index: number;
  shape: number;
  class: string;
  effect: string;
  option: string;
  start: string;
  duration: number;
  delay: number;
  repeat: number;
  rewind: boolean;
  textBuild: string;
  trigger: number | null;
}
export const readAnimations = (v: unknown): AnimationState[] =>
  arr(v).map(obj).map((a, index) => ({
    index, shape: num(a.shape) ?? -1, class: str(a.class) || "entrance", effect: str(a.effect), option: str(a.option), start: str(a.start) || "onClick",
    duration: num(a.durationMs) ?? 500, delay: num(a.delayMs) ?? 0, repeat: num(a.repeat) ?? 0, rewind: bool(a.rewind), textBuild: str(a.textBuild) || "asOne", trigger: num(a.trigger),
  }));

/** The animation Effect Options is about: `index` when given, else the first on a selected shape. */
export function targetAnimation(list: AnimationState[], selected: number[], index?: number | null): AnimationState | null {
  if (index != null) return list[index] ?? null;
  return list.find((a) => selected.includes(a.shape)) ?? null;
}

const titleFirst = (v: string) => v.charAt(0).toUpperCase() + v.slice(1);
const DIRECTION: Record<string, string> = { b: "From Bottom", lb: "From Bottom-Left", l: "From Left", lt: "From Top-Left", t: "From Top", rt: "From Top-Right", r: "From Right", rb: "From Bottom-Right" };

/** An animation's option as PowerPoint names it (egui `animation_option_label`). */
export function animationOptionLabel(effect: string, o: string): string {
  const dir = DIRECTION[o];
  if (dir && ["fly", "flyOut", "wipe", "wipeOut", "peek", "peekOut", "crawl", "crawlOut"].includes(effect)) return ["flyOut", "peekOut", "crawlOut"].includes(effect) ? dir.replace("From", "To") : dir;
  const base = effect.replace(/Out$/, "");
  if ((base === "float") && (o === "u" || o === "d")) return o === "u" ? "Up" : "Down";
  if (base === "split") {
    const m: Record<string, string> = { horzIn: "Horizontal In", horzOut: "Horizontal Out", vertIn: "Vertical In", vertOut: "Vertical Out" };
    if (m[o]) return m[o];
  }
  if (base === "shape" && /(In|Out)$/.test(o)) return `${titleFirst(o.replace(/(In|Out)$/, ""))} ${o.endsWith("In") ? "In" : "Out"}`;
  if (base === "wheel" && /^\d+$/.test(o)) return o === "1" ? "1 Spoke" : `${o} Spokes`;
  if (["box", "circle", "diamond"].includes(base) && (o === "in" || o === "out")) return `${titleFirst(base)} ${o === "in" ? "In" : "Out"}`;
  if (base === "zoom" && (o === "in" || o === "out")) return o === "in" ? "Zoom In" : "Zoom Out";
  if (base === "strips") {
    const m: Record<string, string> = { lu: "Left Up", ru: "Right Up", ld: "Left Down", rd: "Right Down" };
    if (m[o]) return m[o];
  }
  const plain: Record<string, string> = { horz: "Horizontal", vert: "Vertical", across: "Across", down: "Down", up: "Up", right: "Right", left: "Left", clockwise: "Clockwise", counterClockwise: "Counterclockwise", in: "In", out: "Out" };
  return plain[o] ?? words(o);
}

/** "Until Next Click" (`u32::MAX`) and PowerPoint's repeat choices. */
export const REPEAT_UNTIL_CLICK = 4294967295;
export const REPEATS: [number, string][] = [[0, "(none)"], [2, "2"], [3, "3"], [4, "4"], [5, "5"], [10, "10"], [REPEAT_UNTIL_CLICK, "Until Next Click"]];

export interface AnimationEdit {
  option: string;
  textBuild: string;
  start: string;
  /** Seconds. */
  delay: number;
  duration: number;
  repeat: number;
  rewind: boolean;
  trigger: number | null;
}
export const animationEditOf = (a: AnimationState): AnimationEdit => ({
  option: a.option, textBuild: a.textBuild, start: a.start, delay: msToSeconds(a.delay), duration: msToSeconds(a.duration), repeat: a.repeat <= 1 ? 0 : a.repeat, rewind: a.rewind, trigger: a.trigger,
});

/** `animation.options` then `animation.timing`, each only with what changed; `index` names the animation. */
export function animationSteps(start: AnimationEdit, now: AnimationEdit, index: number | null): [string, P][] {
  const at = index == null ? {} : { index };
  const out: [string, P][] = [];
  const options: P = {};
  if (now.option && now.option !== start.option) options.option = now.option;
  if (now.textBuild !== start.textBuild) options.textBuild = now.textBuild;
  if (Object.keys(options).length) out.push(["animation.options", { ...options, ...at }]);
  const timing: P = {};
  if (now.start !== start.start) timing.start = now.start;
  if (secondsToMs(now.delay) !== secondsToMs(start.delay)) timing.delay = secondsToMs(now.delay);
  if (secondsToMs(now.duration) !== secondsToMs(start.duration)) timing.duration = Math.max(10, secondsToMs(now.duration));
  if (now.repeat !== start.repeat) timing.repeat = now.repeat;
  if (now.rewind !== start.rewind) timing.rewind = now.rewind;
  if (now.trigger !== start.trigger) timing.trigger = now.trigger;
  if (Object.keys(timing).length) out.push(["animation.timing", { ...timing, ...at }]);
  return out;
}

// ── slide show ─────────────────────────────────────────────────────────
export interface ShowSetup {
  type: string;
  loop: boolean;
  noNarration: boolean;
  noAnimation: boolean;
  useTimings: boolean;
  showMediaControls: boolean;
  /** `all`, `range` or `custom`. */
  slides: "all" | "range" | "custom";
  from: number;
  to: number;
  custom: string;
}
/** `show.setup {}`'s answer (the deck's ShowSettings). */
export function readShowSetup(v: unknown, count: number): ShowSetup {
  const s = obj(v);
  const range = arr(s.range);
  const custom = str(s.customShow);
  return {
    type: str(s.showType) || "speaker", loop: bool(s.loopUntilEsc), noNarration: bool(s.withoutNarration), noAnimation: bool(s.withoutAnimation),
    useTimings: s.useTimings === undefined ? true : bool(s.useTimings), showMediaControls: s.showMediaControls === undefined ? true : bool(s.showMediaControls),
    slides: custom ? "custom" : range.length === 2 ? "range" : "all", from: num(range[0]) ?? 1, to: num(range[1]) ?? Math.max(1, count), custom,
  };
}
export function showSetupParams(s: ShowSetup, count: number): P {
  const p: P = { type: s.type, loop: s.type === "kiosk" ? true : s.loop, noNarration: s.noNarration, noAnimation: s.noAnimation, useTimings: s.useTimings, showMediaControls: s.showMediaControls };
  if (s.slides === "range") {
    const last = Math.max(1, count);
    const from = Math.min(last, Math.max(1, Math.round(s.from)));
    const to = Math.min(last, Math.max(from, Math.round(s.to)));
    return { ...p, from, to, custom: "" };
  }
  if (s.slides === "custom" && s.custom) return { ...p, custom: s.custom };
  return { ...p, all: true };
}

/** "1, 3, 5-7" → 0-based slide indices in order, duplicates and out-of-range numbers dropped. */
export function parseSlideList(text: string, count: number): number[] {
  const out: number[] = [];
  for (const part of text.split(/[,;\s]+/)) {
    const m = /^(\d+)(?:\s*[-–]\s*(\d+))?$/.exec(part.trim());
    if (!m) continue;
    const a = Number(m[1]);
    const b = m[2] ? Number(m[2]) : a;
    const step = a <= b ? 1 : -1;
    for (let n = a; step > 0 ? n <= b : n >= b; n += step) if (n >= 1 && n <= count && !out.includes(n - 1)) out.push(n - 1);
  }
  return out;
}

/** A custom show named after the last "Custom Show n". */
export function nextShowName(names: string[]): string {
  let n = 1;
  while (names.includes(`Custom Show ${n}`)) n++;
  return `Custom Show ${n}`;
}

// ── photo album ────────────────────────────────────────────────────────
export interface AlbumItem {
  path?: string;
  data?: string;
  name?: string;
  rot?: number;
  brightness?: number;
  contrast?: number;
  text?: string;
}
export const MAX_ALBUM = 48;
export const albumItems = (v: unknown): AlbumItem[] => arr(v).map(obj).filter((x) => x.data !== undefined || x.path !== undefined || x.text !== undefined) as AlbumItem[];
export const isPicture = (i: AlbumItem | undefined): boolean => !!i && (i.data !== undefined || i.path !== undefined);
export function albumLabel(i: AlbumItem): string {
  if (i.text !== undefined) return i.text.trim() ? `Text: ${i.text.trim()}` : "Text Box";
  return i.name || (i.path ? i.path.split(/[\\/]/).pop() || i.path : "Picture");
}
export const rotate = (i: AlbumItem, by: number): AlbumItem => ({ ...i, rot: ((((i.rot ?? 0) + by) % 360) + 360) % 360 });
export const nudge = (i: AlbumItem, key: "brightness" | "contrast", by: number): AlbumItem => ({ ...i, [key]: Math.min(1, Math.max(-1, Math.round(((i[key] ?? 0) + by) * 10) / 10)) });
export function move<T>(list: T[], from: number, by: number): T[] {
  const to = from + by;
  if (from < 0 || from >= list.length || to < 0 || to >= list.length) return list;
  const next = [...list];
  const [x] = next.splice(from, 1);
  next.splice(to, 0, x);
  return next;
}
export function albumParams(o: { items: AlbumItem[]; layout: string; frame: string; captions: boolean; grayscale: boolean; theme: string; themeWas: string; album: unknown }): P {
  const p: P = { pictures: o.items, layout: o.layout, frame: o.frame, captions: o.captions, grayscale: o.grayscale };
  if (o.theme && o.theme !== o.themeWas) p.theme = o.theme;
  if (o.album != null && o.album !== 0 && o.album !== "0") p.album = o.album;
  return p;
}

// ── zoom ───────────────────────────────────────────────────────────────
export function zoomParams(kind: "slide" | "section" | "summary", picked: number[], returnToZoom: boolean): P {
  const sorted = [...new Set(picked)].sort((a, b) => a - b);
  const p: P = { kind, returnToZoom };
  if (kind === "section") p.sections = sorted;
  else p.slides = sorted;
  return p;
}
