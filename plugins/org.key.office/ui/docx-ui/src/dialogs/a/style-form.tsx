// Create New Style (`newStyle {basedOn?}`) and Modify Style (`modifyStyle {style}`), Word's one form
// for both (egui style_forms.rs, widened to Word's layout): name, type, based on, style for the
// following paragraph, a formatting strip (font, size, bold/italic/underline, colour, alignment,
// line spacing, space before/after), a preview and the description; Format ▾ → Font… / Paragraph…
// open those dialogs in style mode for everything else.
//
// New runs `styles.create {name, basedOn, fromSelection: true}` (the style takes the current
// paragraph's formatting, as in egui), then `styles.modify` with what the user changed. Modify runs
// one `styles.modify {style, chr?, para?, name?, next?}` with only what changed. Opened from Manage
// Styles (`onResult`), the form answers `{id}` instead of closing the editor's dialog.
import { useEffect, useMemo, useRef, useState } from "react";
import { registerDialog, type DialogComponent, type EditorController } from "../../state/editor";
import {
  Button,
  Check,
  ColorInput,
  Combo,
  Field,
  Grid,
  GreyText,
  NumberInput,
  obj,
  openChild,
  Preview,
  query,
  Section,
  Segmented,
  Select,
  Sheet,
  str,
  num,
  TextInput,
  useLoad,
  type ChildProps,
} from "../shared";
import { colorOf, fontFamilies, lineSpacingOf, manageList, resolveStyle, sampleCss, type ManagedStyle } from "./style-util";
import { InlineIcon as Icon } from "@key/office-kit/icons";

type Align = "left" | "center" | "right" | "justify" | "distribute";

interface Form {
  name: string;
  basedOn: string;
  next: string;
  font: string;
  size: number | null;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  /** `#RRGGBB` or `auto`. */
  color: string;
  align: Align;
  /** Multiple of single spacing, or null for an exact/at-least rule the strip doesn't edit. */
  line: number | null;
  before: number | null;
  after: number | null;
  gallery: boolean;
  /** More character / paragraph properties from Format ▾ → Font… / Paragraph…. */
  extraChr: Record<string, unknown>;
  extraPara: Record<string, unknown>;
}

interface Loaded {
  kind: ManagedStyle["type"];
  id: string | null;
  builtIn: boolean;
  start: Form;
  styles: ManagedStyle[];
  fonts: string[];
}

const LINES: [number, string][] = [
  [1, "Single"],
  [1.15, "1.15"],
  [1.5, "1.5 lines"],
  [2, "Double"],
];

async function load(editor: EditorController, mode: "new" | "modify", styleName: string, basedOn: string): Promise<Loaded> {
  const [styles, fonts] = await Promise.all([manageList(editor, true), fontFamilies(editor)]);
  if (mode === "modify") {
    const row = styles.find((s) => s.id === styleName || s.name === styleName);
    const r = await resolveStyle(editor, row?.id ?? styleName);
    if (!r) throw new Error(`There is no style “${styleName}”.`);
    const c = r.chr;
    const p = r.para;
    const ls = lineSpacingOf(p.lineSpacing);
    const base = r.style.basedOn ? styles.find((s) => s.id === r.style.basedOn) : undefined;
    return {
      kind: row?.type ?? (r.style.kind === "character" ? "character" : r.style.kind === "table" ? "table" : "paragraph"),
      id: r.style.id,
      builtIn: row?.builtIn ?? r.style.builtin,
      styles,
      fonts,
      start: {
        name: r.style.name,
        basedOn: base?.name ?? r.style.basedOn ?? "",
        next: r.style.next ?? r.style.id,
        font: str(c.font),
        size: num(c.size) ?? 11,
        bold: c.bold === true,
        italic: c.italic === true,
        underline: typeof c.underline === "string" && c.underline !== "none",
        color: colorOf(c.color) || "auto",
        align: (str(p.align, "left") as Align) || "left",
        line: p.lineSpacing ? (ls.rule === "multiple" ? Math.round(ls.value * 100) / 100 : null) : 1,
        before: num(p.spaceBefore) ?? 0,
        after: num(p.spaceAfter) ?? 0,
        gallery: row?.inGallery ?? false,
        extraChr: {},
        extraPara: {},
      },
    };
  }
  // New: the style takes the current paragraph's formatting (styles.create fromSelection).
  const fmt = obj(await query(editor, "format.state").catch(() => ({})));
  const para = obj(await query(editor, "para.state").catch(() => ({})));
  const base = styles.find((s) => s.name === basedOn || s.id === basedOn) ?? styles.find((s) => s.id === "Normal");
  const based = base ? await resolveStyle(editor, base.id) : null;
  const p = { ...(based?.para ?? {}), ...pickPara(para) };
  const ls = lineSpacingOf(p.lineSpacing);
  let n = 1;
  while (styles.some((s) => s.name.toLowerCase() === `style${n}`)) n++;
  return {
    kind: "paragraph",
    id: null,
    builtIn: false,
    styles,
    fonts,
    start: {
      name: `Style${n}`,
      basedOn: base?.name ?? "Normal",
      next: "",
      font: str(fmt.font) || str(based?.chr.font),
      size: num(fmt.size) ?? num(based?.chr.size) ?? 11,
      bold: fmt.bold === true,
      italic: fmt.italic === true,
      underline: fmt.underline === true,
      color: colorOf(fmt.color) || "auto",
      align: (str(p.align, "left") as Align) || "left",
      line: p.lineSpacing ? (ls.rule === "multiple" ? Math.round(ls.value * 100) / 100 : null) : 1,
      before: num(p.spaceBefore) ?? 0,
      after: num(p.spaceAfter) ?? 0,
      gallery: true,
      extraChr: {},
      extraPara: {},
    },
  };
}

/** The paragraph properties of `para.state` the strip shows (tolerant of its shape: ParaProps, or `{props}`). */
function pickPara(v: Record<string, unknown>): Record<string, unknown> {
  const src = v.props && typeof v.props === "object" ? obj(v.props) : v;
  const out: Record<string, unknown> = {};
  for (const k of ["align", "lineSpacing", "spaceBefore", "spaceAfter"]) if (src[k] !== undefined && src[k] !== null) out[k] = src[k];
  return out;
}

function chrOf(f: Form): Record<string, unknown> {
  const c: Record<string, unknown> = { bold: f.bold, italic: f.italic, underline: f.underline ? "single" : "none", color: f.color === "auto" ? "Auto" : f.color };
  if (f.font.trim()) c.font = f.font.trim();
  if (f.size !== null) c.size = f.size;
  return { ...c, ...f.extraChr };
}
function paraOf(f: Form): Record<string, unknown> {
  const p: Record<string, unknown> = { align: f.align, spaceBefore: f.before ?? 0, spaceAfter: f.after ?? 0 };
  if (f.line !== null) p.lineSpacing = { rule: "multiple", value: f.line };
  return { ...p, ...f.extraPara };
}
function diff(now: Record<string, unknown>, was: Record<string, unknown>): Record<string, unknown> | null {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(now)) if (JSON.stringify(v) !== JSON.stringify(was[k])) out[k] = v;
  return Object.keys(out).length ? out : null;
}

/** The description under the preview, Word's "Font: …, Bold, Left, Space Before: … Based on: …". */
function describeForm(f: Form, kind: ManagedStyle["type"]): string {
  const parts: string[] = [];
  parts.push(`Font: ${f.font || "(Default)"}, ${f.size ?? "—"} pt`);
  if (f.bold) parts.push("Bold");
  if (f.italic) parts.push("Italic");
  if (f.underline) parts.push("Underline");
  if (f.color && f.color !== "auto") parts.push(`Font color: ${f.color}`);
  if (kind !== "character") {
    parts.push(f.align === "justify" ? "Justified" : f.align[0].toUpperCase() + f.align.slice(1));
    if (f.line !== null) parts.push(`Line spacing: ${f.line === 1 ? "single" : f.line === 2 ? "double" : `${f.line} lines`}`);
    parts.push(`Space Before: ${f.before ?? 0} pt, After: ${f.after ?? 0} pt`);
  }
  const extra = Object.keys(f.extraChr).length + Object.keys(f.extraPara).length;
  if (extra) parts.push(`${extra} more setting${extra === 1 ? "" : "s"}`);
  if (f.basedOn) parts.push(`Based on: ${f.basedOn}`);
  return parts.join(", ");
}

const KNOWN_CHR = new Set(["font", "size", "bold", "italic", "underline", "color"]);
const KNOWN_PARA = new Set(["align", "spaceBefore", "spaceAfter", "lineSpacing"]);

export const StyleForm: DialogComponent = ({ editor, props, close }) => {
  const mode: "new" | "modify" = props?.mode === "new" ? "new" : "modify";
  const styleName = str(props?.style);
  const onResult = props?.onResult as ChildProps<{ id: string }>["onResult"];
  const loaded = useLoad(() => load(editor, mode, styleName, str(props?.basedOn, "Normal")), [mode, styleName]);
  const [form, setForm] = useState<Form | null>(null);
  const [menu, setMenu] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (loaded.data && !form) setForm(loaded.data.start);
  }, [loaded.data, form]);
  useEffect(() => {
    if (!menu) return;
    const away = (e: MouseEvent) => !menuRef.current?.contains(e.target as Node) && setMenu(false);
    document.addEventListener("mousedown", away, true);
    return () => document.removeEventListener("mousedown", away, true);
  }, [menu]);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => (f ? { ...f, [k]: v } : f));

  const d = loaded.data;
  const kind = d?.kind ?? "paragraph";
  const isChar = kind === "character";
  const paraStyles = useMemo(() => (d?.styles ?? []).filter((s) => s.type === "paragraph" || s.type === "linked"), [d]);
  const sameKind = useMemo(() => (d?.styles ?? []).filter((s) => (isChar ? s.type === "character" || s.type === "linked" : s.type === "paragraph" || s.type === "linked") && s.id !== d?.id), [d, isChar]);

  const title = mode === "new" ? "Create New Style" : "Modify Style";
  if (!form || !d) {
    return (
      <Sheet title={title} width={600} close={close} error={loaded.error} name={mode === "new" ? "newStyle" : "modifyStyle"}>
        <p className="kdx-muted">{loaded.error ? "" : "Loading…"}</p>
      </Sheet>
    );
  }

  const nameTaken = form.name.trim().toLowerCase() !== (mode === "modify" ? d.start.name.toLowerCase() : "") && d.styles.some((s) => s.name.toLowerCase() === form.name.trim().toLowerCase());

  const formatFont = async () => {
    setMenu(false);
    const r = await openChild<{ props: Record<string, unknown> }>(editor, "font", { styleMode: true, initial: chrOf(form) });
    if (!r?.props) return;
    const extra = { ...form.extraChr };
    const next = { ...form };
    for (const [k, v] of Object.entries(r.props)) {
      if (k === "font" && typeof v === "string") next.font = v;
      else if (k === "size" && typeof v === "number") next.size = v;
      else if (k === "bold" || k === "italic") next[k] = v === true;
      else if (k === "underline") next.underline = typeof v === "string" ? v !== "none" : v === true;
      else if (k === "color") next.color = colorOf(v) || "auto";
      else if (!KNOWN_CHR.has(k)) extra[k] = v;
    }
    setForm({ ...next, extraChr: extra });
  };
  const formatParagraph = async () => {
    setMenu(false);
    const r = await openChild<{ props: Record<string, unknown> }>(editor, "paragraph", { styleMode: true, initial: paraOf(form) });
    if (!r?.props) return;
    const extra = { ...form.extraPara };
    const next = { ...form };
    for (const [k, v] of Object.entries(r.props)) {
      if (k === "align" && typeof v === "string") next.align = v as Align;
      else if (k === "spaceBefore") next.before = num(v) ?? 0;
      else if (k === "spaceAfter") next.after = num(v) ?? 0;
      else if (k === "lineSpacing") {
        const ls = lineSpacingOf(v);
        if (ls.rule === "multiple") next.line = ls.value;
        else {
          next.line = null;
          extra.lineSpacing = v;
        }
      } else if (!KNOWN_PARA.has(k)) extra[k] = v;
    }
    setForm({ ...next, extraPara: extra });
  };

  const ok = async () => {
    const name = form.name.trim();
    if (!name) throw new Error("Type a name for the style.");
    if (nameTaken) throw new Error(`A style named “${name}” already exists.`);
    let id = d.id;
    const startChr = chrOf({ ...d.start, extraChr: {} });
    const startPara = paraOf({ ...d.start, extraPara: {} });
    if (mode === "new") {
      const based = d.styles.find((s) => s.name === form.basedOn);
      const created = obj(await editor.run("styles.create", { name, basedOn: based?.id ?? form.basedOn, fromSelection: true }));
      id = str(created.id) || name;
    }
    const chr = diff(chrOf(form), startChr);
    const para = isChar ? null : diff(paraOf(form), startPara);
    const params: Record<string, unknown> = { style: id };
    if (chr) params.chr = chr;
    if (para) params.para = para;
    if (mode === "modify" && name !== d.start.name) params.name = name;
    if (!isChar && form.next && form.next !== d.start.next) params.next = form.next;
    if (Object.keys(params).length > 1) await editor.run("styles.modify", params);
    if (form.gallery !== d.start.gallery && id) await editor.run("styles.setVisibility", { style: id, gallery: form.gallery });
    if (onResult) onResult({ id: id ?? name });
    else close();
  };

  const css = sampleCss(form);
  const align = isChar ? "left" : form.align === "distribute" ? "justify" : form.align;
  return (
    <Sheet
      title={title}
      width={620}
      close={close}
      onOk={ok}
      okDisabled={!form.name.trim() || d.kind === "table"}
      name={mode === "new" ? "newStyle" : "modifyStyle"}
      footerStart={
        <div className="kdx-style-menu" ref={menuRef}>
          <Button onClick={() => setMenu((m) => !m)}>Format <Icon name="chevronDown" size={10} /></Button>
          {menu && (
            <div className="kdx-menu" role="menu">
              <button type="button" role="menuitem" onClick={() => void formatFont()}>
                Font…
              </button>
              {!isChar && (
                <button type="button" role="menuitem" onClick={() => void formatParagraph()}>
                  Paragraph…
                </button>
              )}
            </div>
          )}
        </div>
      }
    >
      <Section title="Properties">
        <div className="kdx-pad">
          <Grid cols={2}>
            <Field label="Name">
              <TextInput value={form.name} onChange={(v) => set("name", v)} autoFocus label="Name" />
            </Field>
            <Field label="Style type">
              <Select
                value={kind}
                options={[
                  ["paragraph", "Paragraph"],
                  ["character", "Character"],
                  ["linked", "Linked (paragraph and character)"],
                  ["table", "Table"],
                ]}
                onChange={() => undefined}
                disabled
                label="Style type"
              />
            </Field>
            <Field label="Style based on" disabled={mode === "modify"}>
              <Select
                value={form.basedOn || ""}
                options={[["", "(no style)"], ...sameKind.map((s) => [s.name, s.name] as [string, string])]}
                onChange={(v) => set("basedOn", v)}
                disabled={mode === "modify"}
                label="Style based on"
              />
            </Field>
            {!isChar && (
              <Field label="Style for following paragraph">
                <Select
                  value={form.next}
                  options={[...(mode === "new" ? [["", "(this style)"] as [string, string]] : []), ...paraStyles.map((s) => [s.id, s.name] as [string, string])]}
                  onChange={(v) => set("next", v)}
                  label="Style for following paragraph"
                />
              </Field>
            )}
          </Grid>
          {nameTaken && <p className="kdx-note" data-tone="error">A style with this name already exists.</p>}
        </div>
      </Section>
      <Section title="Formatting">
        <div className="kdx-pad kdx-stack">
          <div className="kdx-inline">
            <Combo value={form.font} onChange={(v) => set("font", v)} options={d.fonts} width={190} label="Font" placeholder="(Default)" />
            <NumberInput value={form.size} onChange={(v) => set("size", v)} min={1} max={1638} step={0.5} width={72} label="Size" suffix="pt" />
            <div className="kdx-segmented" role="group" aria-label="Font style">
              <button type="button" role="checkbox" aria-checked={form.bold} title="Bold" onClick={() => set("bold", !form.bold)}>
                <b>B</b>
              </button>
              <button type="button" role="checkbox" aria-checked={form.italic} title="Italic" onClick={() => set("italic", !form.italic)}>
                <i>I</i>
              </button>
              <button type="button" role="checkbox" aria-checked={form.underline} title="Underline" onClick={() => set("underline", !form.underline)}>
                <u>U</u>
              </button>
            </div>
            <ColorInput value={form.color} onChange={(v) => set("color", v)} empty="auto" label="Font color" compact />
          </div>
          {!isChar && (
            <div className="kdx-inline">
              <Segmented
                value={form.align === "distribute" ? "justify" : form.align}
                onChange={(v) => set("align", v)}
                label="Alignment"
                options={[
                  ["left", "Left"],
                  ["center", "Center"],
                  ["right", "Right"],
                  ["justify", "Justify"],
                ]}
              />
              <Select
                value={form.line}
                options={LINES.some(([v]) => v === form.line) || form.line === null ? LINES : [...LINES, [form.line, `${form.line} lines`]]}
                onChange={(v) => set("line", v)}
                label="Line spacing"
                width={110}
              />
              <span className="kdx-inline" style={{ flexWrap: "nowrap" }}>
                <span className="kdx-muted">Before</span>
                <NumberInput value={form.before} onChange={(v) => set("before", v)} min={0} max={1584} step={6} width={72} label="Space before" suffix="pt" />
              </span>
              <span className="kdx-inline" style={{ flexWrap: "nowrap" }}>
                <span className="kdx-muted">After</span>
                <NumberInput value={form.after} onChange={(v) => set("after", v)} min={0} max={1584} step={6} width={72} label="Space after" suffix="pt" />
              </span>
            </div>
          )}
        </div>
      </Section>
      <Section title="Preview" plain>
        <Preview height={136} center={false}>
          <GreyText lines={2} />
          <div className="kdx-style-sample" style={{ ...css, textAlign: align, marginTop: isChar ? 4 : Math.min(18, (form.before ?? 0) / 2), marginBottom: isChar ? 4 : Math.min(18, (form.after ?? 0) / 2), lineHeight: form.line ?? 1.15 }}>
            {isChar ? (
              <span>
                <span className="kdx-style-plain">Sample text before </span>
                <span>Sample Text Sample Text</span>
                <span className="kdx-style-plain"> sample text after.</span>
              </span>
            ) : (
              "Sample Text Sample Text Sample Text Sample Text Sample Text Sample Text Sample Text"
            )}
          </div>
          <GreyText lines={2} />
        </Preview>
        <p className="kdx-note">{describeForm(form, kind)}</p>
      </Section>
      <Section plain>
        <Check checked={form.gallery} onChange={(v) => set("gallery", v)} label="Add to the Styles gallery" disabled={kind === "table"} />
      </Section>
      {kind === "table" && <p className="kdx-note" data-tone="warning">Table styles are edited from Table Design.</p>}
    </Sheet>
  );
};

/** Modify Style for the style at the caret when no style is given (Home › Styles › Modify…). */
const ModifyStyle: DialogComponent = (p) => {
  const given = str(p.props?.style);
  const fallback = useLoad(async () => (given ? given : str(obj(await query(p.editor, "format.state")).style, "Normal")), [given]);
  if (!fallback.data) return null;
  return <StyleForm {...p} props={{ ...p.props, mode: "modify", style: fallback.data }} />;
};
const NewStyle: DialogComponent = (p) => <StyleForm {...p} props={{ ...p.props, mode: "new" }} />;

registerDialog("modifyStyle", ModifyStyle);
registerDialog("newStyle", NewStyle);

