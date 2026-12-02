// Font: the shared body of Word's and PowerPoint's Font dialog (Home › Font ↘). The form is the
// superset of what the editors format; a binding says how its editor loads the starting form,
// which fields it has (`FontOptions`), and what OK runs (or hands back to a parent dialog).
// Two tabs: Font, and the character spacing page ("Advanced" in Word, "Character Spacing" in
// PowerPoint).
import type { CSSProperties, ReactNode } from "react";
import { useEffect, useState } from "react";
import type { DialogComponent, EditorController, EditorRegistry } from "../../state/editor";
import { ColorInput, isDark } from "../color";
import { str } from "../engine";
import { Check, Combo, NumberInput, Select } from "../fields";
import { Preview } from "../Preview";
import { Columns, Field, Grid, Note, Section, Sheet } from "../Sheet";

export const FONT_SIZES = ["8", "9", "10", "10.5", "11", "12", "14", "16", "18", "20", "22", "24", "26", "28", "36", "48", "72"];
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
  /** The editor's underline style name (Word's `single`…, DeckCraft's `sng`…), `none` for none. */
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

/** The fields an editor's Font dialog has. */
export interface FontOptions {
  /** Underline styles: [value, label]. */
  underlines: [string, string][];
  /** An Asian text font beside the Latin one (when the form's `asian`). */
  eastAsian: boolean;
  doubleStrike: boolean;
  smallCaps: boolean;
  caps: boolean;
  hidden: boolean;
  /** On the spacing page besides Spacing. */
  scale: boolean;
  position: boolean;
  kerning: boolean;
  /** The colour box's empty choice: Automatic (Word), or none. */
  colorEmpty: "auto" | null;
  /** Named spacings offered beside the number (PowerPoint's Very Tight … Very Loose): [pt, label]. */
  spacingPresets?: [number, string][];
}

/** Word's underline names as DeckCraft's (`sng`, `dbl`, `heavy`, `wavy`) map for the sample. */
const UNDERLINE_LOOK: Record<string, string> = { sng: "single", dbl: "double", heavy: "thick", wavy: "wave" };

/** CSS for the sample (document content: real colours). */
export function sampleStyle(f: FontForm, paperDark = false): CSSProperties {
  const auto = paperDark ? "#FFFFFF" : "#000000";
  const underline = UNDERLINE_LOOK[f.underline] ?? f.underline;
  const deco: string[] = [];
  if (underline !== "none") deco.push("underline");
  if (f.strike || f.doubleStrike) deco.push("line-through");
  if (f.hidden && underline === "none") deco.push("underline");
  const style: CSSProperties = {
    fontFamily: f.font ? [f.font, f.shownAs, f.fontEa].filter(Boolean).map((x) => `"${x}"`).join(", ") + ", sans-serif" : undefined,
    fontSize: `${Math.min(40, Math.max(6, f.size ?? 12))}pt`,
    fontWeight: f.bold ? 700 : 400,
    fontStyle: f.italic ? "italic" : "normal",
    textDecorationLine: deco.join(" ") || "none",
    textDecorationStyle: f.hidden && underline === "none" ? "dotted" : underline === "double" || f.doubleStrike ? "double" : underline === "wave" || underline === "doubleWave" ? "wavy" : underline === "dotted" ? "dotted" : underline.startsWith("dash") || underline.includes("Dash") ? "dashed" : "solid",
    textDecorationThickness: underline === "thick" ? "2px" : undefined,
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

/** The fields of one page: `tab` is "font" or "advanced" (the spacing page). */
export function FontFields({ form, set, fonts, tab, onAddFont, options }: { form: FontForm; set: (patch: Partial<FontForm>) => void; fonts: string[]; tab: string; onAddFont?: () => void; options: FontOptions }) {
  const style = form.bold && form.italic ? "boldItalic" : form.bold ? "bold" : form.italic ? "italic" : "regular";
  const asian = options.eastAsian && form.asian;
  if (tab === "advanced") {
    const presets = options.spacingPresets;
    const preset = presets?.find(([pt]) => form.spacing !== null && Math.abs(pt - form.spacing) < 1e-6);
    return (
      <>
        <Section title="Character Spacing">
          <div className="kdx-pad">
            <Grid cols={2}>
              {options.scale && (
                <Field label="Scale">
                  <NumberInput value={form.scale} onChange={(v) => set({ scale: v })} min={1} max={600} step={10} suffix="%" label="Scale" />
                </Field>
              )}
              {presets && (
                <Field label="Spacing">
                  <Select
                    value={preset ? String(preset[0]) : "custom"}
                    options={[...presets.map(([pt, label]): [string, string] => [String(pt), label]), ["custom", "Custom"]]}
                    onChange={(v) => v !== "custom" && set({ spacing: Number(v) })}
                    label="Spacing preset"
                  />
                </Field>
              )}
              <Field label={presets ? "By (pt; negative condenses)" : "Spacing (pt; negative condenses)"}>
                <NumberInput value={form.spacing} onChange={(v) => set({ spacing: v })} min={-20} max={20} step={0.5} suffix="pt" label="Spacing" />
              </Field>
              {options.position && (
                <Field label="Position (pt; negative lowers)">
                  <NumberInput value={form.position} onChange={(v) => set({ position: v })} min={-1584} max={1584} step={1} suffix="pt" label="Position" />
                </Field>
              )}
              {options.kerning && (
                <div className="kdx-stack" style={{ gap: 4 }}>
                  <Check checked={form.kern === true} onChange={(v) => set({ kern: v })} label="Kerning for fonts:" />
                  <span className="kdx-inline">
                    <NumberInput value={form.kernAt} onChange={(v) => set({ kernAt: v })} min={1} max={1638} step={1} disabled={form.kern !== true} suffix="pt" label="Points and above" />
                    <span className="kdx-muted">and above</span>
                  </span>
                </div>
              )}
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
          <Grid cols={asian ? 2 : 3}>
            {asian && (
              <Field label="Asian text font" wide>
                <Combo value={form.fontEa} onChange={(v) => set({ fontEa: v })} options={fonts} label="Asian text font" />
              </Field>
            )}
            <Field label={asian ? "Latin text font" : "Font"}>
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
                options={FONT_SIZES}
                label="Size"
              />
            </Field>
            {asian && <span />}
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
              <ColorInput value={form.color} onChange={(v) => set({ color: v })} empty={options.colorEmpty} label="Font color" />
            </Field>
            <Field label="Underline style">
              <Select value={form.underline} options={options.underlines} onChange={(v) => set({ underline: v })} label="Underline style" />
            </Field>
          </Grid>
        </div>
      </Section>
      <Section title="Effects">
        <div className="kdx-checks kdx-pad" style={{ ["--kdx-check-cols" as string]: 3 }}>
          <Check checked={form.strike} onChange={(v) => set({ strike: v, doubleStrike: v ? false : form.doubleStrike })} label="Strikethrough" />
          <Check checked={form.sup} onChange={(v) => set({ sup: v, sub: v ? false : form.sub })} label="Superscript" />
          {options.smallCaps && <Check checked={form.smallCaps} onChange={(v) => set({ smallCaps: v, caps: v ? false : form.caps })} label="Small caps" />}
          {options.doubleStrike && <Check checked={form.doubleStrike} onChange={(v) => set({ doubleStrike: v, strike: v ? false : form.strike })} label="Double strikethrough" />}
          <Check checked={form.sub} onChange={(v) => set({ sub: v, sup: v ? false : form.sup })} label="Subscript" />
          {options.caps && <Check checked={form.caps} onChange={(v) => set({ caps: v, smallCaps: v ? false : form.smallCaps })} label="All caps" />}
          {options.hidden && (
            <>
              <span />
              <span />
              <Check checked={form.hidden} onChange={(v) => set({ hidden: v })} label="Hidden" />
            </>
          )}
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

/** What a binding's OK and footer see. */
export interface FontContext {
  editor: EditorController;
  props: Record<string, unknown>;
  /** The form now; null while it loads (footer only). */
  form: FontForm | null;
  /** The form as it opened. */
  start: FontForm | null;
  close: () => void;
  setError: (e: string | null) => void;
}

/** How an editor drives the Font dialog. */
export interface FontBinding {
  options: FontOptions;
  /** The spacing page's tab label ("Advanced" in Word, "Character Spacing" in PowerPoint). */
  advancedLabel?: string;
  /** The starting form, from the editor's state or the dialog's props (an engine seed, a parent's `initial`). */
  load(editor: EditorController, props: Record<string, unknown>): Promise<FontForm>;
  /** The font families offered. */
  fonts(editor: EditorController): Promise<string[]>;
  /** OK (the form has loaded): run the commands, or answer the parent; close when done. */
  ok(ctx: FontContext & { form: FontForm; start: FontForm }): Promise<void>;
  /** Buttons at the footer's start (Set As Default). */
  footer?(ctx: FontContext): ReactNode;
  /** The words the preview shows (else AaBbYyZz). */
  sampleText?(editor: EditorController, props: Record<string, unknown>): string | undefined;
  /** "Add Font…" beside a font that isn't installed. */
  addFont?(editor: EditorController): void;
}

export function FontDialog({ editor, props: given, close, binding }: { editor: EditorController; props?: Record<string, unknown>; close: () => void; binding: FontBinding }) {
  const props = given ?? {};
  const [tab, setTab] = useState(str(props.tab) === "advanced" ? "advanced" : "font");
  const [form, setForm] = useState<FontForm | null>(null);
  const [start, setStart] = useState<FontForm | null>(null);
  const [fonts, setFonts] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void binding.fonts(editor).then((f) => live && setFonts(f));
    binding
      .load(editor, props)
      .then((f) => {
        if (!live) return;
        setForm(f);
        setStart(f);
      })
      .catch((e) => live && setError(String(e)));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const set = (patch: Partial<FontForm>) => setForm((f) => (f ? { ...f, ...patch } : f));
  const ctx: FontContext = { editor, props, form, start, close, setError };
  const ok = async () => {
    if (!form || !start) return;
    await binding.ok({ ...ctx, form, start });
  };
  const addFont = binding.addFont;
  return (
    <Sheet
      title="Font"
      width={560}
      tabs={[
        { id: "font", label: "Font" },
        { id: "advanced", label: binding.advancedLabel ?? "Advanced" },
      ]}
      tab={tab}
      onTab={setTab}
      onOk={ok}
      okDisabled={!form}
      close={close}
      error={error}
      footerStart={binding.footer?.(ctx)}
      name="font"
    >
      {form ? (
        <Columns template="1fr">
          <FontFields form={form} set={set} fonts={fonts} tab={tab} options={binding.options} onAddFont={addFont && (() => addFont(editor))} />
          <FontPreview form={form} text={binding.sampleText?.(editor, props)} />
        </Columns>
      ) : (
        <div className="kdx-pad kdx-muted">Loading…</div>
      )}
    </Sheet>
  );
}

/** The Font dialog on `binding`, as a registrable dialog. */
export function fontDialog(binding: FontBinding): DialogComponent {
  return ({ editor, props, close }) => <FontDialog editor={editor} props={props} close={close} binding={binding} />;
}

/** Registers the Font dialog under `id` on an editor's registry. */
export function registerFontDialog(registry: EditorRegistry, id: string, binding: FontBinding): void {
  registry.registerDialog(id, fontDialog(binding));
}
