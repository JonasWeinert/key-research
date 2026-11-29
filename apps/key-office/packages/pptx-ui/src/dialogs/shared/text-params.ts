// The pure part of PowerPoint's Font, Paragraph, Tabs and Language bindings: DeckCraft's dialog
// seeds (`format.fontDialog {}` → dialog `font`, `format.paragraphDialog {}` → `paragraph`,
// `format.tabs {}` → `tabs`) read into the office kit's forms, and the params OK sends back,
// with only what the user changed (egui's crates/ui-egui/src/dialogs/{font,paragraph,tabs}.rs).
import { emptyParaForm, type AlignV, type LineRule, type ParaForm } from "@key/office-kit/dialogs/shared/paragraph";
import type { FontForm } from "@key/office-kit/dialogs/shared/font";
import type { TabStop } from "@key/office-kit/dialogs/shared/tabs";
import { fromEngineColor } from "@key/office-kit/dialogs/color";
import type { EditorController } from "@key/office-kit/state/editor";

type P = Record<string, unknown>;
const obj = (v: unknown): P => (v && typeof v === "object" && !Array.isArray(v) ? (v as P) : {});
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const near = (a: number | null, b: number | null) => a === b || (a !== null && b !== null && Math.abs(a - b) < 1e-6);

/** An engine request's seed (`{kind: "dialog", id, params}`), or null when the dialog was opened otherwise. */
export function requestSeed(props: P | undefined): P | null {
  const p = props ?? {};
  return p.kind === "dialog" && p.params && typeof p.params === "object" && !Array.isArray(p.params) ? (p.params as P) : null;
}

/**
 * The seed the engine sends when `command` runs without fields (it asks the UI to open dialog
 * `dialog` with the selection's values). The input dialogs open these dialogs before the engine
 * sees the command, so they ask for it here: the request is taken out of the patch, the rest applied.
 */
export async function engineSeed(editor: EditorController, command: string, dialog: string): Promise<P | null> {
  try {
    const { patch } = await editor.client.run("cmd.run", { doc: editor.state.doc, id: command, params: {} });
    const requests = patch.uiRequests ?? [];
    const own = requests.find((r) => r.kind === "dialog" && r.id === dialog);
    editor.apply({ ...patch, uiRequests: requests.filter((r) => r !== own) });
    return own ? obj(own.params) : null;
  } catch {
    return null;
  }
}

// ── Font ───────────────────────────────────────────────────────────────
export const FONT_KEYS = ["family", "size", "bold", "italic", "underline", "color", "strike", "baseline", "caps", "spacing"];

/** `format.state` (`{font, size, bold, underline: bool, strike: bool, superscript, …}`) as a font seed. */
export function fontSeedFromState(st: P): P {
  return {
    family: st.font,
    size: st.size,
    bold: st.bold,
    italic: st.italic,
    underline: st.underline === true ? "sng" : "none",
    strike: st.strike === true ? "sng" : "none",
    baseline: st.superscript === true ? "super" : st.subscript === true ? "sub" : "none",
  };
}

/** The font seed as the form. `shownColor`: the text's colour when the seed's is a theme colour (shown, not sent). */
export function fontFormFromSeed(seed: P, shownColor?: string): FontForm {
  const strike = str(seed.strike);
  const caps = str(seed.caps);
  const baseline = seed.baseline;
  const sup = baseline === "super" || (typeof baseline === "number" && baseline > 0);
  const sub = baseline === "sub" || (typeof baseline === "number" && baseline < 0);
  const color = fromEngineColor(seed.color);
  return {
    font: str(seed.family),
    fontEa: "",
    asian: false,
    size: num(seed.size),
    bold: seed.bold === true,
    italic: seed.italic === true,
    underline: str(seed.underline) || "none",
    strike: strike === "sng" || strike === "single",
    doubleStrike: strike === "dbl" || strike === "double",
    sup,
    sub,
    smallCaps: caps === "small",
    caps: caps === "all",
    hidden: false,
    color: color || fromEngineColor(shownColor) || "",
    spacing: num(seed.spacing) ?? 0,
    kern: null,
    kernAt: 12,
    scale: 100,
    position: 0,
    shownAs: null,
  };
}

const strikeOf = (f: FontForm) => (f.doubleStrike ? "dbl" : f.strike ? "sng" : "none");
const baselineOf = (f: FontForm) => (f.sup ? "super" : f.sub ? "sub" : "none");
const capsOf = (f: FontForm) => (f.caps ? "all" : f.smallCaps ? "small" : "none");

/** `format.fontDialog` params for what changed (null when nothing did: the command without fields would reopen the dialog). */
export function fontDialogParams(now: FontForm, start: FontForm): P | null {
  const p: P = {};
  const family = now.font.trim();
  if (family && family !== start.font.trim()) p.family = family;
  if (now.size !== null && !near(now.size, start.size)) p.size = now.size;
  if (now.bold !== start.bold) p.bold = now.bold;
  if (now.italic !== start.italic) p.italic = now.italic;
  if (now.underline !== start.underline) p.underline = now.underline;
  if (now.color !== start.color && now.color.startsWith("#")) p.color = now.color;
  if (strikeOf(now) !== strikeOf(start)) p.strike = strikeOf(now);
  if (baselineOf(now) !== baselineOf(start)) p.baseline = baselineOf(now);
  if (capsOf(now) !== capsOf(start)) p.caps = capsOf(now);
  if (now.spacing !== null && !near(now.spacing, start.spacing)) p.spacing = now.spacing;
  return Object.keys(p).length ? p : null;
}

// ── Paragraph ──────────────────────────────────────────────────────────
export const PARAGRAPH_KEYS = ["align", "indentLeft", "indentRight", "special", "specialBy", "indentFirst", "spaceBefore", "spaceAfter", "spaceBeforeKind", "spaceAfterKind", "lineSpacing", "lineSpacingPt"];

const ALIGN_IN: Record<string, AlignV> = { left: "left", center: "center", right: "right", justify: "justify", justLow: "justLow", distributed: "distribute", thaiDist: "distribute" };
const ALIGN_OUT: Record<AlignV, string> = { left: "left", center: "center", right: "right", justify: "justify", justLow: "justLow", distribute: "distributed" };

/** The paragraph seed (`{align, indentLeft, indentRight, special, specialBy, spaceBefore, spaceAfter, lineKind, lineValue, …}`) as the form. */
export function paraFormFromSeed(seed: P): ParaForm {
  const special = str(seed.special);
  const kind = str(seed.lineKind);
  const value = num(seed.lineValue) ?? 1;
  let rule: LineRule = "multiple";
  if (kind === "exactly") rule = "exactly";
  else if (Math.abs(value - 1) < 1e-3) rule = "single";
  else if (Math.abs(value - 1.5) < 1e-3) rule = "onePointFive";
  else if (Math.abs(value - 2) < 1e-3) rule = "double";
  return emptyParaForm({
    align: ALIGN_IN[str(seed.align)] ?? "left",
    left: num(seed.indentLeft) ?? 0,
    right: num(seed.indentRight) ?? 0,
    special: special === "first" || special === "firstLine" ? "firstLine" : special === "hanging" ? "hanging" : "none",
    by: num(seed.specialBy) ?? 0,
    before: num(seed.spaceBefore) ?? 0,
    after: num(seed.spaceAfter) ?? 0,
    rule,
    at: value,
  });
}

/** `format.ruler` (`{marginLeft, indent}`) as a paragraph seed, when the engine sent none. */
export function paraSeedFromRuler(r: P): P {
  const indent = num(r.indent) ?? 0;
  return { indentLeft: num(r.marginLeft) ?? 0, special: indent > 0.05 ? "first" : indent < -0.05 ? "hanging" : "none", specialBy: Math.abs(indent) };
}

function lineOf(f: ParaForm): ["lineSpacing" | "lineSpacingPt", number] {
  switch (f.rule) {
    case "single":
      return ["lineSpacing", 1];
    case "onePointFive":
      return ["lineSpacing", 1.5];
    case "double":
      return ["lineSpacing", 2];
    case "exactly":
    case "atLeast":
      return ["lineSpacingPt", f.at ?? 18];
    default:
      return ["lineSpacing", f.at ?? 1];
  }
}
const specialOf = (f: ParaForm) => (f.special === "firstLine" ? "first" : f.special);
const byOf = (f: ParaForm) => (f.special === "none" ? 0 : f.by ?? 0);

/** `format.paragraphDialog` params for what changed (null when nothing did). */
export function paragraphDialogParams(now: ParaForm, start: ParaForm): P | null {
  const p: P = {};
  if (now.align !== start.align) p.align = ALIGN_OUT[now.align];
  if (now.left !== null && !near(now.left, start.left)) p.indentLeft = now.left;
  if (now.right !== null && !near(now.right, start.right)) p.indentRight = now.right;
  if (specialOf(now) !== specialOf(start) || !near(byOf(now), byOf(start))) {
    p.special = specialOf(now);
    p.specialBy = byOf(now);
  }
  if (now.before !== null && !near(now.before, start.before)) (p.spaceBefore = now.before), (p.spaceBeforeKind = "pts");
  if (now.after !== null && !near(now.after, start.after)) (p.spaceAfter = now.after), (p.spaceAfterKind = "pts");
  const [lk, lv] = lineOf(now);
  const [sk, sv] = lineOf(start);
  if (lk !== sk || !near(lv, sv)) p[lk] = lv;
  return Object.keys(p).length ? p : null;
}

// ── Tabs ───────────────────────────────────────────────────────────────
export const TABS_KEYS = ["set", "add", "move", "remove", "clear", "defaultTab"];
export const MAX_TAB_STOPS = 32;
const TAB_ALIGN: Record<string, string> = { l: "l", left: "l", ctr: "ctr", center: "ctr", r: "r", right: "r", dec: "dec", decimal: "dec" };

/** The stops of a tabs seed or `format.ruler` (`{tabs: [{pos, align}], defaultTab}`). */
export function tabsFromSeed(seed: P): { stops: TabStop[]; defaultTab: number } {
  const stops = (Array.isArray(seed.tabs) ? seed.tabs : [])
    .map(obj)
    .filter((t) => num(t.pos) !== null)
    .slice(0, MAX_TAB_STOPS)
    .map((t) => ({ pos: num(t.pos)!, align: TAB_ALIGN[str(t.align)] ?? "l", leader: "none" }));
  return { stops, defaultTab: num(seed.defaultTab) ?? 72 };
}

const sameStops = (a: TabStop[], b: TabStop[]) => {
  const key = (l: TabStop[]) => [...l].sort((x, y) => x.pos - y.pos).map((t) => `${t.pos.toFixed(3)}:${t.align}`).join("|");
  return key(a) === key(b);
};

/** `format.tabs` params: the whole list (`set` replaces all) and the default interval, for what changed. */
export function tabsDialogParams(basis: TabStop[], defaultBasis: number, stops: TabStop[], interval: number): P | null {
  const p: P = {};
  if (!sameStops(basis, stops)) p.set = [...stops].sort((a, b) => a.pos - b.pos).map((t) => ({ pos: t.pos, align: TAB_ALIGN[t.align] ?? "l" }));
  if (Math.abs(interval - defaultBasis) > 1e-4) p.defaultTab = Math.min(1584, Math.max(1, interval));
  return Object.keys(p).length ? p : null;
}

// ── Language ───────────────────────────────────────────────────────────
/** DeckCraft's proofing languages (egui's `squiggles::LANGS`). */
export const DECK_LANGUAGES = [
  "en-US", "en-GB", "en-AU", "en-CA", "es-ES", "es-MX", "fr-FR", "fr-CA", "de-DE", "de-CH", "it-IT", "nl-NL", "pt-BR", "pt-PT", "pl-PL", "sv-SE",
  "da-DK", "nb-NO", "fi-FI", "cs-CZ", "uk-UA", "ru-RU", "be-BY", "sr-Cyrl-RS", "sr-Latn-RS", "tr-TR", "el-GR", "ja-JP", "zh-CN", "ko-KR", "ar-SA", "he-IL",
];

/** Do Not Check Spelling of a shape's first run (`shape.inspect` JSON), when it says. */
export function firstRunNoProof(inspected: unknown): boolean | undefined {
  const shape = obj(obj(inspected).shape);
  const paras = obj(shape.text).paragraphs;
  for (const para of Array.isArray(paras) ? paras : []) {
    const runs = obj(para).runs;
    if (Array.isArray(runs) && runs.length) return obj(obj(runs[0]).props).noProof === true;
  }
  return undefined;
}

/** The input dialogs: these commands run with none of their fields open their dialog. */
export function textInputDialog(id: string, params: unknown): string | null {
  const p = obj(params);
  const lacks = (keys: string[]) => !keys.some((k) => p[k] !== undefined && p[k] !== null);
  switch (id) {
    case "format.fontDialog":
      return lacks(FONT_KEYS) ? "font" : null;
    case "format.paragraphDialog":
      return lacks(PARAGRAPH_KEYS) ? "paragraph" : null;
    case "format.tabs":
      return lacks(TABS_KEYS) ? "tabs" : null;
    case "format.language":
    case "format.languageAll":
      return lacks(["lang", "noProof"]) ? "language" : null;
    default:
      return null;
  }
}
