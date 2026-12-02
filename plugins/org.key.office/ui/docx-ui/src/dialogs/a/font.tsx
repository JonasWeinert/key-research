// Font (Home › Font ↘): the character formatting of the selection. Port of egui's dialogs/font.rs,
// with Word's two tabs (Font; Advanced). OK runs one `format.set` with only what the user changed
// (a changed Latin font also sets the complex-script font).
// Child modes (openChild): `forBullet` (Define New Bullet → Font…) answers
// `{font?, size, bold, italic, color}`; `styleMode` (Modify Style → Format → Font…) answers
// `{props}` (format.set-shaped, only what changed). Both open on `props.initial`.
// The dialog's body is the office kit's (`@key/office-kit/dialogs/shared`); this is Word's binding.
import { registerFontDialog, type FontBinding, type FontForm, type FontOptions } from "@key/office-kit/dialogs/shared/font";
import { docxRegistry, type EditorController } from "../../state/editor";
import { bool, fromEngineColor, num, obj, query, str } from "../shared";

export { FontDialog, FontFields, FontPreview, sampleStyle, type FontForm } from "@key/office-kit/dialogs/shared/font";

const UNDERLINES: [string, string][] = [
  ["none", "(none)"],
  ["single", "Single"],
  ["words", "Words only"],
  ["double", "Double"],
  ["thick", "Thick"],
  ["dotted", "Dotted"],
  ["dash", "Dashed"],
  ["dotDash", "Dot-dash"],
  ["dotDotDash", "Dot-dot-dash"],
  ["wave", "Wave"],
  ["doubleWave", "Double wave"],
];

/** Word's Font dialog has every field. */
export const WORD_FONT_OPTIONS: FontOptions = {
  underlines: UNDERLINES,
  eastAsian: true,
  doubleStrike: true,
  smallCaps: true,
  caps: true,
  hidden: true,
  scale: true,
  position: true,
  kerning: true,
  colorEmpty: "auto",
};

const EAST_ASIAN = /[ᄀ-ᇿ⺀-鿿ꥠ-꥿가-퟿豈-﫿︰-﹏＀-￯]/u;

/** The form as the selection stands (`format.state`). */
export function formFromState(st: Record<string, unknown>, text = ""): FontForm {
  const kern = num(st.kern);
  const lang = typeof navigator !== "undefined" ? navigator.language : "";
  const fontEa = str(st.fontEastAsia);
  return {
    font: str(st.font),
    fontEa,
    asian: /^(zh|ja|ko)/.test(lang) || !!fontEa || EAST_ASIAN.test(text),
    size: num(st.size),
    bold: bool(st.bold),
    italic: bool(st.italic),
    // `format.state` names the style (`underlineStyle`); a resolved style's props give it as `underline`.
    underline: typeof st.underlineStyle === "string" ? st.underlineStyle : typeof st.underline === "string" ? (st.underline === "" ? "none" : st.underline) : bool(st.underline) ? "single" : "none",
    strike: bool(st.strike),
    doubleStrike: bool(st.doubleStrike),
    sup: bool(st.superscript),
    sub: bool(st.subscript),
    smallCaps: bool(st.smallCaps),
    caps: bool(st.caps),
    hidden: bool(st.hidden),
    color: fromEngineColor(st.color),
    spacing: num(st.spacing, 0),
    kern: kern === null ? null : kern > 0,
    kernAt: kern !== null && kern > 0 ? kern : 12,
    scale: num(st.scale, 100),
    position: num(st.position, 0),
    shownAs: typeof st.fontShownAs === "string" ? st.fontShownAs : null,
  };
}

/** Resolved character properties (a style's, CharProps-shaped) as the form. */
export function formFromProps(p: Record<string, unknown>): FontForm {
  const va = str(p.vertAlign);
  const u = p.underline;
  return formFromState({
    ...p,
    underline: typeof u === "string" ? (u.toLowerCase() === "none" ? "none" : u.charAt(0).toLowerCase() + u.slice(1)) : u,
    superscript: va.toLowerCase() === "superscript",
    subscript: va.toLowerCase() === "subscript",
    fontEastAsia: p.fontEa ?? p.fontEastAsia,
  });
}

/** The character properties the fields stand for, as `format.set` takes them. */
export function fontProps(f: FontForm): Record<string, unknown> {
  const props: Record<string, unknown> = {
    bold: f.bold,
    italic: f.italic,
    strike: f.strike,
    doubleStrike: f.doubleStrike,
    underline: f.underline,
    vertAlign: f.sup ? "superscript" : f.sub ? "subscript" : "baseline",
    smallCaps: f.smallCaps,
    caps: f.caps,
    hidden: f.hidden,
    spacing: f.spacing ?? 0,
    scale: f.scale ?? 100,
    position: f.position ?? 0,
  };
  if (f.kern === true) props.kern = Math.min(1638, Math.max(1, f.kernAt ?? 12));
  else if (f.kern === false) props.kern = 0;
  if (f.font.trim()) props.font = f.font.trim();
  if (f.fontEa.trim()) props.fontEa = f.fontEa.trim();
  if (f.size !== null) props.size = f.size;
  if (f.color.startsWith("#")) props.color = f.color.slice(1);
  else if (f.color === "auto") props.color = "auto";
  return props;
}

/** What changed between two prop maps (format.set sends only those). */
export function changedProps(now: Record<string, unknown>, start: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(now)) if (JSON.stringify(start[k]) !== JSON.stringify(v)) out[k] = v;
  if ("font" in out) out.fontCs = out.font;
  return out;
}

let fontList: string[] | null = null;
async function loadFonts(editor: EditorController): Promise<string[]> {
  if (fontList) return fontList;
  try {
    const list = await editor.client.run("query.fonts", {});
    fontList = [...new Set(list.map((f) => f.family))].sort((a, b) => a.localeCompare(b));
  } catch {
    fontList = [];
  }
  return fontList;
}

/** Word's Font dialog: `format.state` in, one `format.set` out; Define New Bullet's and Modify Style's child modes. */
export const docxFont: FontBinding = {
  options: WORD_FONT_OPTIONS,
  fonts: loadFonts,
  async load(editor, props) {
    const initial = obj(props.initial);
    if (props.styleMode) return formFromProps(initial);
    const st = obj(await query(editor, "format.state").catch(() => ({})));
    const f = formFromState(st, editor.state.selection.text ?? "");
    if (props.forBullet) {
      if (str(initial.font)) f.font = str(initial.font);
      f.size = num(initial.size);
      f.bold = bool(initial.bold);
      f.italic = bool(initial.italic);
      f.color = fromEngineColor(initial.color) || "auto";
    }
    return f;
  },
  async ok({ editor, props, form, start, close }) {
    const onResult = props.onResult as ((v: unknown) => void) | undefined;
    const diff = changedProps(fontProps(form), fontProps(start));
    if (props.forBullet) {
      onResult?.({ font: "font" in diff ? form.font.trim() : undefined, size: form.size, bold: form.bold, italic: form.italic, color: form.color });
      return;
    }
    if (onResult) {
      onResult({ props: diff });
      return;
    }
    if (Object.keys(diff).length) await editor.run("format.set", { props: diff });
    close();
  },
  footer({ editor, props, form, close, setError }) {
    return (
      !props.forBullet &&
      !props.onResult && (
        <button
          type="button"
          className="kdx-button"
          disabled={!form}
          title="Make these the Normal style's font settings"
          onClick={async () => {
            if (!form) return;
            const diff = changedProps(fontProps(form), {});
            delete diff.fontCs;
            try {
              await editor.run("styles.modify", { style: "Normal", chr: diff });
              close();
            } catch (e) {
              setError(String(e));
            }
          }}
        >
          Set As Default
        </button>
      )
    );
  },
  sampleText: (editor, props) => (props.forBullet ? undefined : editor.state.selection.text ?? ""),
  addFont: (editor) => void editor.run("font.add", {}),
};

registerFontDialog(docxRegistry, "font", docxFont);
