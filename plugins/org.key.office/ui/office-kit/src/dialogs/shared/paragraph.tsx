// Paragraph: the shared body of Word's and PowerPoint's Paragraph dialog (Home › Paragraph ↘).
// Indents and Spacing (alignment, indentation, spacing, line spacing, a preview), and Word's Line
// and Page Breaks and Asian Typography pages. A binding says how its editor loads the form, which
// pages and fields it has (`ParagraphOptions`), what OK runs, and the footer's buttons (Tabs…).
import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import type { DialogComponent, EditorController, EditorRegistry } from "../../state/editor";
import { str } from "../engine";
import { Check, MeasureInput, NumberInput, Select } from "../fields";
import { GreyText, Preview } from "../Preview";
import { Field, Grid, Section, Sheet } from "../Sheet";

export type AlignV = "left" | "center" | "right" | "justify" | "distribute" | "justLow";
export type Special = "none" | "firstLine" | "hanging";
export type LineRule = "single" | "onePointFive" | "double" | "atLeast" | "exactly" | "multiple";

export interface ParaForm {
  align: AlignV;
  /** Visual (on-page) indents, points. */
  left: number | null;
  right: number | null;
  special: Special;
  by: number | null;
  mirror: boolean;
  before: number | null;
  after: number | null;
  rule: LineRule;
  /** Points for atLeast/exactly; the multiple otherwise. */
  at: number | null;
  contextual: boolean;
  rtl: boolean;
  widow: boolean;
  keepNext: boolean;
  keepLines: boolean;
  pageBreakBefore: boolean;
  suppressLineNumbers: boolean;
  suppressHyphens: boolean;
  kinsoku: boolean;
  wordWrap: boolean;
  overflowPunct: boolean;
  topLinePunct: boolean;
  autoSpaceDE: boolean;
  autoSpaceDN: boolean;
}

/** A form with the defaults for what an editor doesn't read (PowerPoint has no pagination). */
export function emptyParaForm(patch: Partial<ParaForm> = {}): ParaForm {
  return {
    align: "left",
    left: 0,
    right: 0,
    special: "none",
    by: 0,
    mirror: false,
    before: 0,
    after: 0,
    rule: "single",
    at: 1,
    contextual: false,
    rtl: false,
    widow: true,
    keepNext: false,
    keepLines: false,
    pageBreakBefore: false,
    suppressLineNumbers: false,
    suppressHyphens: false,
    kinsoku: true,
    wordWrap: true,
    overflowPunct: true,
    topLinePunct: false,
    autoSpaceDE: true,
    autoSpaceDN: true,
    ...patch,
  };
}

/** The pages: Indents and Spacing, Line and Page Breaks, Asian Typography. */
export type ParaPage = "indents" | "breaks" | "asian";

/** The fields an editor's Paragraph dialog has. */
export interface ParagraphOptions {
  pages: [ParaPage, string][];
  aligns: [AlignV, string][];
  rules: [LineRule, string][];
  /** Left-to-right / right-to-left. */
  direction: boolean;
  mirror: boolean;
  /** "Don't add space between paragraphs of the same style". */
  contextual: boolean;
  /** The indent fields' labels (Word: Left/Right; PowerPoint: Before text/After text). */
  leftLabel?: string;
  rightLabel?: string;
}

export const ALIGNS: [AlignV, string][] = [
  ["left", "Left"],
  ["center", "Centered"],
  ["right", "Right"],
  ["justify", "Justified"],
  ["distribute", "Distributed"],
];
const SPECIALS: [Special, string][] = [
  ["none", "(none)"],
  ["firstLine", "First line"],
  ["hanging", "Hanging"],
];
export const LINE_RULES: [LineRule, string][] = [
  ["single", "Single"],
  ["onePointFive", "1.5 lines"],
  ["double", "Double"],
  ["atLeast", "At least"],
  ["exactly", "Exactly"],
  ["multiple", "Multiple"],
];

export function ParagraphPreview({ f }: { f: ParaForm }) {
  const scale = 0.18;
  const line = f.rule === "onePointFive" ? 1.5 : f.rule === "double" ? 2 : f.rule === "multiple" ? f.at ?? 1 : 1;
  const gap = Math.max(2, 3 * line);
  const first = f.special === "firstLine" ? f.by ?? 0 : f.special === "hanging" ? -(f.by ?? 0) : 0;
  const lines = 4;
  return (
    <Preview height={120} center={false}>
      <GreyText lines={2} />
      <div
        style={{
          marginLeft: Math.max(0, (f.left ?? 0) * scale),
          marginRight: Math.max(0, (f.right ?? 0) * scale),
          marginTop: Math.min(24, (f.before ?? 0) * scale * 1.5),
          marginBottom: Math.min(24, (f.after ?? 0) * scale * 1.5),
          display: "flex",
          flexDirection: "column",
          gap,
          alignItems: f.align === "center" ? "center" : f.align === "right" ? "flex-end" : "stretch",
        }}
      >
        {Array.from({ length: lines }, (_, i) => (
          <span
            key={i}
            style={{
              display: "block",
              height: 4,
              borderRadius: 2,
              background: "var(--kdx-paper-ink)",
              opacity: 0.75,
              marginLeft: i === 0 ? Math.max(0, first * scale) : f.special === "hanging" ? (f.by ?? 0) * scale : 0,
              width: f.align === "justify" || f.align === "distribute" || f.align === "justLow" || i < lines - 1 ? undefined : "55%",
              minWidth: f.align === "center" || f.align === "right" ? `${[90, 80, 86, 50][i]}%` : undefined,
            }}
          />
        ))}
      </div>
      <GreyText lines={2} />
    </Preview>
  );
}

/** One page of the dialog's fields. */
export function ParagraphFields({ f, set, page, options }: { f: ParaForm; set: (patch: Partial<ParaForm>) => void; page: ParaPage; options: ParagraphOptions }) {
  const atIsPoints = f.rule === "atLeast" || f.rule === "exactly";
  if (page === "indents") {
    return (
      <>
        <Section title="General">
          <div className="kdx-pad">
            <Grid cols={2}>
              <Field label="Alignment">
                <Select value={f.align} options={options.aligns} onChange={(v) => set({ align: v })} label="Alignment" />
              </Field>
              {options.direction && (
                <Field label="Direction">
                  <Select<"ltr" | "rtl">
                    value={f.rtl ? "rtl" : "ltr"}
                    options={[
                      ["ltr", "Left-to-right"],
                      ["rtl", "Right-to-left"],
                    ]}
                    onChange={(v) => set({ rtl: v === "rtl" })}
                    label="Direction"
                  />
                </Field>
              )}
            </Grid>
          </div>
        </Section>
        <Section title="Indentation">
          <div className="kdx-pad">
            <Grid cols={4}>
              <Field label={f.mirror ? "Inside" : options.leftLabel ?? "Left"}>
                <MeasureInput value={f.left} onChange={(v) => set({ left: v })} min={-1584} max={1584} label="Left indent" />
              </Field>
              <Field label={f.mirror ? "Outside" : options.rightLabel ?? "Right"}>
                <MeasureInput value={f.right} onChange={(v) => set({ right: v })} min={-1584} max={1584} label="Right indent" />
              </Field>
              <Field label="Special">
                <Select
                  value={f.special}
                  options={SPECIALS}
                  onChange={(v) => set({ special: v, by: v === "none" ? 0 : f.by && f.by > 0 ? f.by : 36 })}
                  label="Special indent"
                />
              </Field>
              <Field label="By" disabled={f.special === "none"}>
                <MeasureInput value={f.special === "none" ? null : f.by} onChange={(v) => set({ by: v })} min={0} max={1584} disabled={f.special === "none"} label="Indent by" />
              </Field>
            </Grid>
            {options.mirror && (
              <div style={{ marginTop: 8 }}>
                <Check checked={f.mirror} onChange={(v) => set({ mirror: v })} label="Mirror indents" />
              </div>
            )}
          </div>
        </Section>
        <Section title="Spacing">
          <div className="kdx-pad">
            <Grid cols={4}>
              <Field label="Before">
                <NumberInput value={f.before} onChange={(v) => set({ before: v })} min={0} max={1584} step={6} suffix="pt" label="Space before" />
              </Field>
              <Field label="After">
                <NumberInput value={f.after} onChange={(v) => set({ after: v })} min={0} max={1584} step={6} suffix="pt" label="Space after" />
              </Field>
              <Field label="Line spacing">
                <Select
                  value={f.rule}
                  options={options.rules}
                  onChange={(v) => set({ rule: v, at: v === "atLeast" || v === "exactly" ? (atIsPoints ? f.at : 12) : v === "multiple" ? (atIsPoints ? 3 : f.at) : f.at })}
                  label="Line spacing"
                />
              </Field>
              <Field label="At" disabled={!(atIsPoints || f.rule === "multiple")}>
                {atIsPoints ? (
                  <NumberInput value={f.at} onChange={(v) => set({ at: v })} min={0.7} max={1584} step={1} suffix="pt" label="Line spacing at" />
                ) : (
                  <NumberInput value={f.rule === "multiple" ? f.at : null} onChange={(v) => set({ at: v })} min={0.06} max={132} step={0.5} suffix="×" disabled={f.rule !== "multiple"} label="Line spacing multiple" />
                )}
              </Field>
            </Grid>
            {options.contextual && (
              <div style={{ marginTop: 8 }}>
                <Check checked={f.contextual} onChange={(v) => set({ contextual: v })} label="Don't add space between paragraphs of the same style" />
              </div>
            )}
          </div>
        </Section>
        <Section title="Preview">
          <ParagraphPreview f={f} />
        </Section>
      </>
    );
  }
  if (page === "breaks") {
    return (
      <>
        <Section title="Pagination">
          <div className="kdx-checks kdx-pad">
            <Check checked={f.widow} onChange={(v) => set({ widow: v })} label="Widow/Orphan control" />
            <Check checked={f.keepNext} onChange={(v) => set({ keepNext: v })} label="Keep with next" />
            <Check checked={f.keepLines} onChange={(v) => set({ keepLines: v })} label="Keep lines together" />
            <Check checked={f.pageBreakBefore} onChange={(v) => set({ pageBreakBefore: v })} label="Page break before" />
          </div>
        </Section>
        <Section title="Formatting exceptions">
          <div className="kdx-checks kdx-pad">
            <Check checked={f.suppressLineNumbers} onChange={(v) => set({ suppressLineNumbers: v })} label="Suppress line numbers" />
            <Check checked={f.suppressHyphens} onChange={(v) => set({ suppressHyphens: v })} label="Don't hyphenate" />
          </div>
        </Section>
        <Section title="Preview">
          <ParagraphPreview f={f} />
        </Section>
      </>
    );
  }
  return (
    <>
      <Section title="Line break">
        <div className="kdx-stack kdx-pad" style={{ gap: 2 }}>
          <Check checked={f.kinsoku} onChange={(v) => set({ kinsoku: v })} label="Use East Asian rules to control first and last characters" />
          <Check checked={!f.wordWrap} onChange={(v) => set({ wordWrap: !v })} label="Allow Latin text to wrap in the middle of a word" />
          <Check checked={f.overflowPunct} onChange={(v) => set({ overflowPunct: v })} label="Allow punctuation to extend into margin" />
        </div>
      </Section>
      <Section title="Character spacing">
        <div className="kdx-stack kdx-pad" style={{ gap: 2 }}>
          <Check checked={f.topLinePunct} onChange={(v) => set({ topLinePunct: v })} label="Compress punctuation at the start of a line" />
          <Check checked={f.autoSpaceDE} onChange={(v) => set({ autoSpaceDE: v })} label="Automatically adjust space between Asian and Latin text" />
          <Check checked={f.autoSpaceDN} onChange={(v) => set({ autoSpaceDN: v })} label="Automatically adjust space between Asian text and numbers" />
        </div>
      </Section>
    </>
  );
}

/** What a binding's OK and footer see. */
export interface ParagraphContext {
  editor: EditorController;
  props: Record<string, unknown>;
  /** The form now; null while it loads. */
  form: ParaForm | null;
  start: ParaForm | null;
  close: () => void;
  setError: (e: string | null) => void;
  /** The binding's `apply` on the form now (what OK does before closing). */
  apply: () => Promise<boolean | void>;
}

/** How an editor drives the Paragraph dialog. */
export interface ParagraphBinding {
  options: ParagraphOptions;
  /** The page it opens on when `props.tab` doesn't say (Word's Asian Typography entry). */
  initialPage?(props: Record<string, unknown>): ParaPage | undefined;
  load(editor: EditorController, props: Record<string, unknown>): Promise<ParaForm>;
  /** Applies the form (or answers the parent); false keeps the dialog open. */
  apply(ctx: Omit<ParagraphContext, "apply"> & { form: ParaForm; start: ParaForm }): Promise<boolean | void>;
  /** Buttons at the footer's start (Tabs…, Set As Default). */
  footer?(ctx: ParagraphContext): ReactNode;
}

export function ParagraphDialog({ editor, props: given, close, binding }: { editor: EditorController; props?: Record<string, unknown>; close: () => void; binding: ParagraphBinding }) {
  const props = given ?? {};
  const { options } = binding;
  const [tab, setTab] = useState<string>(str(props.tab) || binding.initialPage?.(props) || options.pages[0][0]);
  const [start, setStart] = useState<ParaForm | null>(null);
  const [form, setForm] = useState<ParaForm | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    binding
      .load(editor, props)
      .then((f) => {
        if (live) (setStart(f), setForm(f));
      })
      .catch((e) => live && setError(String(e)));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const set = (patch: Partial<ParaForm>) => setForm((f) => (f ? { ...f, ...patch } : f));

  const base = { editor, props, form, start, close, setError };
  const apply = async (): Promise<boolean | void> => {
    if (!form || !start) return;
    return binding.apply({ ...base, form, start });
  };
  const ok = async () => {
    if ((await apply()) !== false) close();
  };
  const page = (options.pages.length === 1 ? options.pages[0][0] : tab) as ParaPage;
  return (
    <Sheet
      title="Paragraph"
      width={600}
      tabs={options.pages.length > 1 ? options.pages.map(([id, label]) => ({ id, label })) : undefined}
      tab={tab}
      onTab={setTab}
      onOk={ok}
      okDisabled={!form}
      close={close}
      error={error}
      footerStart={binding.footer?.({ ...base, apply })}
      name="paragraph"
    >
      {!form ? <div className="kdx-pad kdx-muted">Loading…</div> : <ParagraphFields f={form} set={set} page={page} options={options} />}
    </Sheet>
  );
}

/** The Paragraph dialog on `binding`, as a registrable dialog. */
export function paragraphDialog(binding: ParagraphBinding): DialogComponent {
  return ({ editor, props, close }) => <ParagraphDialog editor={editor} props={props} close={close} binding={binding} />;
}

/** Registers the Paragraph dialog under `id` on an editor's registry. */
export function registerParagraphDialog(registry: EditorRegistry, id: string, binding: ParagraphBinding): void {
  registry.registerDialog(id, paragraphDialog(binding));
}
