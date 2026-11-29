// Font (Home › Font ↘): the character formatting of the selection. Port of egui's dialogs/font.rs,
// with Word's two tabs (Font; Advanced). OK runs one `format.set` with only what the user changed
// (a changed Latin font also sets the complex-script font).
// Child modes (openChild): `forBullet` (Define New Bullet → Font…) answers
// `{font?, size, bold, italic, color}`; `styleMode` (Modify Style → Format → Font…) answers
// `{props}` (format.set-shaped, only what changed). Both open on `props.initial`.
import type { CSSProperties } from "react";
import { useEffect, useMemo, useState } from "react";
import { registerDialog, type DialogComponent, type EditorController } from "../../state/editor";
import { bool, Check, ColorInput, Columns, Combo, Field, fromEngineColor, Grid, isDark, NumberInput, num, obj, Preview, query, Section, Select, Sheet, str, Note } from "../shared";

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
const SIZES = ["8", "9", "10", "10.5", "11", "12", "14", "16", "18", "20", "22", "24", "26", "28", "36", "48", "72"];
const STYLES: [string, string][] = [
  ["regular", "Regular"],
  ["italic", "Italic"],
  ["bold", "Bold"],
  ["boldItalic", "Bold Italic"],
];

export interface FontForm {
  font: string;
  fontEa: string;
  asian: boolean;
  size: number | null;
  bold: boolean;
  italic: boolean;
  underline: string;
  strike: boolean;
  doubleStrike: boolean;
  sup: boolean;
  sub: boolean;
  smallCaps: boolean;
  caps: boolean;
  hidden: boolean;
  /** `#RRGGBB`, `auto`, or "" when mixed. */
  color: string;
  spacing: number | null;
  /** null: the selection differs (shown off until ticked). */
  kern: boolean | null;
  kernAt: number | null;
  scale: number | null;
  position: number | null;
  /** Text the font's substitute is drawn in, when it isn't installed. */
  shownAs?: string | null;
}

const EAST_ASIAN = /[ᄀ-ᇿ⺀-鿿ꥠ-꥿가-퟿豈-﫿︰-﹏＀-￯]/u;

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

/** CSS for the sample (document content: real colours). */
export function sampleStyle(f: FontForm, paperDark = false): CSSProperties {
  const auto = paperDark ? "#FFFFFF" : "#000000";
  const deco: string[] = [];
  if (f.underline !== "none") deco.push("underline");
  if (f.strike || f.doubleStrike) deco.push("line-through");
  if (f.hidden && f.underline === "none") deco.push("underline");
  const style: CSSProperties = {
    fontFamily: f.font ? [f.font, f.shownAs, f.fontEa].filter(Boolean).map((x) => `"${x}"`).join(", ") + ", sans-serif" : undefined,
    fontSize: `${Math.min(40, Math.max(6, f.size ?? 12))}pt`,
    fontWeight: f.bold ? 700 : 400,
    fontStyle: f.italic ? "italic" : "normal",
    textDecorationLine: deco.join(" ") || "none",
    textDecorationStyle: f.hidden && f.underline === "none" ? "dotted" : f.underline === "double" || f.doubleStrike ? "double" : f.underline === "wave" || f.underline === "doubleWave" ? "wavy" : f.underline === "dotted" ? "dotted" : f.underline.startsWith("dash") || f.underline.includes("Dash") ? "dashed" : "solid",
    textDecorationThickness: f.underline === "thick" ? "2px" : undefined,
    textTransform: f.caps ? "uppercase" : undefined,
    fontVariantCaps: f.smallCaps && !f.caps ? "small-caps" : undefined,
    letterSpacing: f.spacing ? `${f.spacing}pt` : undefined,
    color: f.color.startsWith("#") ? f.color : auto,
    display: "inline-block",
    transform: f.scale && f.scale !== 100 ? `scaleX(${f.scale / 100})` : undefined,
    position: "relative",
    top: f.position ? `${-f.position}pt` : undefined,
    whiteSpace: "nowrap",
  };
  return style;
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

export function FontFields({ form, set, fonts, tab, onAddFont }: { form: FontForm; set: (patch: Partial<FontForm>) => void; fonts: string[]; tab: string; onAddFont?: () => void }) {
  const style = form.bold && form.italic ? "boldItalic" : form.bold ? "bold" : form.italic ? "italic" : "regular";
  if (tab === "advanced") {
    return (
      <>
        <Section title="Character Spacing">
          <div className="kdx-pad">
            <Grid cols={2}>
              <Field label="Scale">
                <NumberInput value={form.scale} onChange={(v) => set({ scale: v })} min={1} max={600} step={10} suffix="%" label="Scale" />
              </Field>
              <Field label="Spacing (pt; negative condenses)">
                <NumberInput value={form.spacing} onChange={(v) => set({ spacing: v })} min={-20} max={20} step={0.5} suffix="pt" label="Spacing" />
              </Field>
              <Field label="Position (pt; negative lowers)">
                <NumberInput value={form.position} onChange={(v) => set({ position: v })} min={-1584} max={1584} step={1} suffix="pt" label="Position" />
              </Field>
              <div className="kdx-stack" style={{ gap: 4 }}>
                <Check checked={form.kern === true} onChange={(v) => set({ kern: v })} label="Kerning for fonts:" />
                <span className="kdx-inline">
                  <NumberInput value={form.kernAt} onChange={(v) => set({ kernAt: v })} min={1} max={1638} step={1} disabled={form.kern !== true} suffix="pt" label="Points and above" />
                  <span className="kdx-muted">and above</span>
                </span>
              </div>
            </Grid>
          </div>
        </Section>
      </>
    );
  }
  return (
    <>
      <Section>
        <div className="kdx-pad">
          <Grid cols={form.asian ? 2 : 3}>
            {form.asian && (
              <Field label="Asian text font" wide>
                <Combo value={form.fontEa} onChange={(v) => set({ fontEa: v })} options={fonts} label="Asian text font" />
              </Field>
            )}
            <Field label={form.asian ? "Latin text font" : "Font"}>
              <Combo value={form.font} onChange={(v) => set({ font: v, shownAs: null })} options={fonts} label="Font" placeholder="(mixed)" />
            </Field>
            <Field label="Font style">
              <Select
                value={style}
                options={STYLES}
                onChange={(v) => set({ bold: v === "bold" || v === "boldItalic", italic: v === "italic" || v === "boldItalic" })}
                label="Font style"
              />
            </Field>
            <Field label="Size">
              <Combo
                value={form.size === null ? "" : String(form.size)}
                onChange={(v) => {
                  const n = Number(v.replace(",", "."));
                  set({ size: v.trim() === "" ? null : Number.isFinite(n) && n >= 1 && n <= 1638 ? Math.round(n * 2) / 2 : form.size });
                }}
                options={SIZES}
                label="Size"
              />
            </Field>
            {form.asian && <span />}
          </Grid>
          {form.shownAs && (
            <Note tone="warning">
              “{form.font}” isn't installed; text shows in {form.shownAs}.{" "}
              {onAddFont && (
                <button type="button" className="kdx-button" data-variant="ghost" onClick={onAddFont}>
                  Add Font…
                </button>
              )}
            </Note>
          )}
        </div>
        <div className="kdx-pad">
          <Grid cols={2}>
            <Field label="Font color">
              <ColorInput value={form.color} onChange={(v) => set({ color: v })} empty="auto" label="Font color" />
            </Field>
            <Field label="Underline style">
              <Select value={form.underline} options={UNDERLINES} onChange={(v) => set({ underline: v })} label="Underline style" />
            </Field>
          </Grid>
        </div>
      </Section>
      <Section title="Effects">
        <div className="kdx-checks kdx-pad" style={{ ["--kdx-check-cols" as string]: 3 }}>
          <Check checked={form.strike} onChange={(v) => set({ strike: v, doubleStrike: v ? false : form.doubleStrike })} label="Strikethrough" />
          <Check checked={form.sup} onChange={(v) => set({ sup: v, sub: v ? false : form.sub })} label="Superscript" />
          <Check checked={form.smallCaps} onChange={(v) => set({ smallCaps: v, caps: v ? false : form.caps })} label="Small caps" />
          <Check checked={form.doubleStrike} onChange={(v) => set({ doubleStrike: v, strike: v ? false : form.strike })} label="Double strikethrough" />
          <Check checked={form.sub} onChange={(v) => set({ sub: v, sup: v ? false : form.sup })} label="Subscript" />
          <Check checked={form.caps} onChange={(v) => set({ caps: v, smallCaps: v ? false : form.smallCaps })} label="All caps" />
          <span />
          <span />
          <Check checked={form.hidden} onChange={(v) => set({ hidden: v })} label="Hidden" />
        </div>
      </Section>
    </>
  );
}

export function FontPreview({ form, text }: { form: FontForm; text?: string }) {
  const sample = (text ?? "").trim().split(/\s+/).slice(0, 6).join(" ").slice(0, 40) || "AaBbYyZz";
  return (
    <Section title="Preview">
      <Preview height={72}>
        <span>
          <span style={sampleStyle(form, isDark("#FFFFFF"))}>{sample}</span>
          {(form.sup || form.sub) && <span style={{ ...sampleStyle({ ...form, sup: false, sub: false }), verticalAlign: form.sup ? "super" : "sub", fontSize: "0.6em" }}>2</span>}
        </span>
      </Preview>
      {form.hidden && <Note>Hidden text is not shown unless you display it.</Note>}
    </Section>
  );
}

const FontDialog: DialogComponent = ({ editor, props, close }) => {
  const onResult = props?.onResult as ((v: unknown) => void) | undefined;
  const forBullet = !!props?.forBullet;
  const styleMode = !!props?.styleMode;
  const initial = obj(props?.initial);
  const [tab, setTab] = useState(str(props?.tab) === "advanced" ? "advanced" : "font");
  const [form, setForm] = useState<FontForm | null>(null);
  const [start, setStart] = useState<Record<string, unknown>>({});
  const [fonts, setFonts] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const text = editor.state.selection.text ?? "";

  useEffect(() => {
    let live = true;
    void loadFonts(editor).then((f) => live && setFonts(f));
    (async () => {
      let f: FontForm;
      if (styleMode) f = formFromProps(initial);
      else {
        const st = obj(await query(editor, "format.state").catch(() => ({})));
        f = formFromState(st, text);
        if (forBullet) {
          if (str(initial.font)) f.font = str(initial.font);
          f.size = num(initial.size);
          f.bold = bool(initial.bold);
          f.italic = bool(initial.italic);
          f.color = fromEngineColor(initial.color) || "auto";
        }
      }
      if (!live) return;
      setForm(f);
      setStart(fontProps(f));
    })().catch((e) => live && setError(String(e)));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const set = (patch: Partial<FontForm>) => setForm((f) => (f ? { ...f, ...patch } : f));
  const now = useMemo(() => (form ? fontProps(form) : {}), [form]);

  const ok = async () => {
    if (!form) return;
    const diff = changedProps(now, start);
    if (forBullet) {
      onResult?.({ font: "font" in diff ? form.font.trim() : undefined, size: form.size, bold: form.bold, italic: form.italic, color: form.color });
      return;
    }
    if (onResult) {
      onResult({ props: diff });
      return;
    }
    if (Object.keys(diff).length) await editor.run("format.set", { props: diff });
    close();
  };
  const defaultButton = !forBullet && !onResult && (
    <button
      type="button"
      className="kdx-button"
      disabled={!form}
      title="Make these the Normal style's font settings"
      onClick={async () => {
        if (!form) return;
        const diff = changedProps(now, {});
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
  );
  return (
    <Sheet
      title="Font"
      width={560}
      tabs={[
        { id: "font", label: "Font" },
        { id: "advanced", label: "Advanced" },
      ]}
      tab={tab}
      onTab={setTab}
      onOk={ok}
      okDisabled={!form}
      close={close}
      error={error}
      footerStart={defaultButton}
      name="font"
    >
      {form ? (
        <Columns template="1fr">
          <FontFields form={form} set={set} fonts={fonts} tab={tab} onAddFont={() => void editor.run("font.add", {})} />
          <FontPreview form={form} text={forBullet ? undefined : text} />
        </Columns>
      ) : (
        <div className="kdx-pad kdx-muted">Loading…</div>
      )}
    </Sheet>
  );
};

registerDialog("font", FontDialog);
