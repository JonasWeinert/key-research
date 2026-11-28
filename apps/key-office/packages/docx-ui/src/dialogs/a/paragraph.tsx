// Paragraph (Home › Paragraph ↘) and its Asian Typography tab. Port of egui's dialogs/paragraph.rs:
// opens on the caret paragraph's resolved formatting (`para.state`, engine ResolvedPara); OK runs
// one `para.set` with only the fields that changed, alignment and indents as seen on the page
// (`onPage`), sent again when the direction turns so they stay where the dialog shows them.
// Tabs… applies first and then opens Tabs.
// Child mode (Modify Style → Format → Paragraph…): `styleMode` + `initial` (ResolvedPara-shaped)
// answers `{props}` (ParaProps-shaped, only what changed) through `onResult`.
import { useEffect, useMemo, useState } from "react";
import { registerDialog, type DialogComponent } from "../../state/editor";
import { bool, Check, Field, GreyText, Grid, MeasureInput, NumberInput, num, obj, Preview, query, Section, Select, Sheet, str } from "../shared";

type AlignV = "left" | "center" | "right" | "justify" | "distribute";
type Special = "none" | "firstLine" | "hanging";
type LineRule = "single" | "onePointFive" | "double" | "atLeast" | "exactly" | "multiple";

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

function lower(v: unknown): string {
  const s = str(v);
  return s.charAt(0).toLowerCase() + s.slice(1);
}

/** The form from a ResolvedPara (`para.state`, or a style's `resolvedPara`). `visual`: swap sides for right-to-left. */
export function paraForm(rp: Record<string, unknown>, visual = true): ParaForm {
  const rtl = bool(rp.bidi);
  let align = (lower(rp.align) || "left") as AlignV;
  let left = num(rp.indentLeft, 0);
  let right = num(rp.indentRight, 0);
  if (visual && rtl) {
    [left, right] = [right, left];
    if (align === "left") align = "right";
    else if (align === "right") align = "left";
  }
  const first = num(rp.indentFirst, 0) ?? 0;
  const ls = obj(rp.lineSpacing);
  const kind = lower(ls.rule);
  const value = num(ls.value, 1) ?? 1;
  let rule: LineRule = "multiple";
  if (kind === "atLeast") rule = "atLeast";
  else if (kind === "exactly") rule = "exactly";
  else if (Math.abs(value - 1) < 1e-3) rule = "single";
  else if (Math.abs(value - 1.5) < 1e-3) rule = "onePointFive";
  else if (Math.abs(value - 2) < 1e-3) rule = "double";
  return {
    align,
    left,
    right,
    special: first > 0 ? "firstLine" : first < 0 ? "hanging" : "none",
    by: Math.abs(first),
    mirror: bool(rp.mirrorIndents),
    before: num(rp.spaceBefore, 0),
    after: num(rp.spaceAfter, 0),
    rule,
    at: value,
    contextual: bool(rp.contextualSpacing),
    rtl,
    widow: bool(rp.widowControl, true),
    keepNext: bool(rp.keepNext),
    keepLines: bool(rp.keepLines),
    pageBreakBefore: bool(rp.pageBreakBefore),
    suppressLineNumbers: bool(rp.suppressLineNumbers),
    suppressHyphens: bool(rp.suppressHyphens),
    kinsoku: bool(rp.kinsoku, true),
    wordWrap: bool(rp.wordWrap, true),
    overflowPunct: bool(rp.overflowPunct, true),
    topLinePunct: bool(rp.topLinePunct),
    autoSpaceDE: bool(rp.autoSpaceDE, true),
    autoSpaceDN: bool(rp.autoSpaceDN, true),
  };
}

function lineSpacing(f: ParaForm): unknown {
  switch (f.rule) {
    case "single":
      return { rule: "multiple", value: 1 };
    case "onePointFive":
      return { rule: "multiple", value: 1.5 };
    case "double":
      return { rule: "multiple", value: 2 };
    case "atLeast":
      return { rule: "atLeast", value: f.at ?? 12 };
    case "exactly":
      return { rule: "exactly", value: f.at ?? 12 };
    default:
      return { rule: "multiple", value: f.at ?? 1 };
  }
}

/** The fields as `para.set` takes them. */
export function paraFields(f: ParaForm): Record<string, unknown> {
  const m: Record<string, unknown> = {
    bidi: f.rtl,
    align: f.align,
    mirrorIndents: f.mirror,
    contextualSpacing: f.contextual,
    widowControl: f.widow,
    keepNext: f.keepNext,
    keepLines: f.keepLines,
    pageBreakBefore: f.pageBreakBefore,
    suppressLineNumbers: f.suppressLineNumbers,
    suppressHyphens: f.suppressHyphens,
    kinsoku: f.kinsoku,
    wordWrap: f.wordWrap,
    overflowPunct: f.overflowPunct,
    topLinePunct: f.topLinePunct,
    autoSpaceDE: f.autoSpaceDE,
    autoSpaceDN: f.autoSpaceDN,
    lineSpacing: lineSpacing(f),
  };
  if (f.left !== null) m.left = f.left;
  if (f.right !== null) m.right = f.right;
  if (f.by !== null || f.special === "none") m.indentFirst = f.special === "none" ? 0 : f.special === "firstLine" ? f.by : -(f.by ?? 0);
  if (f.before !== null) m.spaceBefore = f.before;
  if (f.after !== null) m.spaceAfter = f.after;
  return m;
}

const ON_PAGE = ["align", "left", "right"];

/** `para.set` params for what changed (null when nothing did). */
export function paraSetParams(now: ParaForm, start: ParaForm): { props: Record<string, unknown>; onPage: Record<string, unknown> } | null {
  const a = paraFields(now);
  const b = paraFields(start);
  const turned = a.bidi !== b.bidi;
  const props: Record<string, unknown> = {};
  const onPage: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(a)) {
    const page = ON_PAGE.includes(k);
    if (JSON.stringify(b[k]) === JSON.stringify(v) && !(turned && page)) continue;
    (page ? onPage : props)[k] = v;
  }
  return Object.keys(props).length || Object.keys(onPage).length ? { props, onPage } : null;
}

/** Style mode: logical ParaProps names for what changed. */
function styleProps(now: ParaForm, start: ParaForm): Record<string, unknown> {
  const a = paraFields(now);
  const b = paraFields(start);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(a)) {
    if (JSON.stringify(b[k]) === JSON.stringify(v)) continue;
    const key = k === "left" ? "indentLeft" : k === "right" ? "indentRight" : k;
    out[key] = v;
  }
  return out;
}

const ALIGNS: [AlignV, string][] = [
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
const RULES: [LineRule, string][] = [
  ["single", "Single"],
  ["onePointFive", "1.5 lines"],
  ["double", "Double"],
  ["atLeast", "At least"],
  ["exactly", "Exactly"],
  ["multiple", "Multiple"],
];

function ParagraphPreview({ f }: { f: ParaForm }) {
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
              width: f.align === "justify" || f.align === "distribute" || i < lines - 1 ? undefined : "55%",
              minWidth: f.align === "center" || f.align === "right" ? `${[90, 80, 86, 50][i]}%` : undefined,
            }}
          />
        ))}
      </div>
      <GreyText lines={2} />
    </Preview>
  );
}

const ParagraphDialog: DialogComponent = ({ editor, props, close }) => {
  const onResult = props?.onResult as ((v: unknown) => void) | undefined;
  const styleMode = !!props?.styleMode;
  const [tab, setTab] = useState(str(props?.tab) || (str(props?.id) === "asianTypography" || str(props?.name) === "asianTypography" ? "asian" : "indents"));
  const [start, setStart] = useState<ParaForm | null>(null);
  const [form, setForm] = useState<ParaForm | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    (async () => {
      const rp = styleMode ? obj(props?.initial) : obj(await query(editor, "para.state"));
      const f = paraForm(rp, !styleMode);
      if (live) (setStart(f), setForm(f));
    })().catch((e) => live && setError(String(e)));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const set = (patch: Partial<ParaForm>) => setForm((f) => (f ? { ...f, ...patch } : f));
  const params = useMemo(() => (form && start ? paraSetParams(form, start) : null), [form, start]);

  const apply = async () => {
    if (!form || !start) return;
    if (styleMode || onResult) {
      onResult?.({ props: styleProps(form, start) });
      return false;
    }
    if (params) await editor.run("para.set", params);
    return true;
  };
  const ok = async () => {
    if ((await apply()) !== false) close();
  };
  const tabsButton = !styleMode && !onResult && (
    <button
      type="button"
      className="kdx-button"
      disabled={!form}
      onClick={async () => {
        try {
          await apply();
          close();
          editor.openDialog("tabs");
        } catch (e) {
          setError(String(e));
        }
      }}
    >
      Tabs…
    </button>
  );
  const defaultButton = !styleMode && !onResult && (
    <button
      type="button"
      className="kdx-button"
      disabled={!form}
      title="Make these the Normal style's paragraph settings"
      onClick={async () => {
        if (!form) return;
        const p = paraFields(form);
        try {
          await editor.run("styles.modify", { style: "Normal", para: { ...p, indentLeft: p.left, indentRight: p.right, left: undefined, right: undefined } });
          close();
        } catch (e) {
          setError(String(e));
        }
      }}
    >
      Set As Default
    </button>
  );
  const f = form;
  const atIsPoints = f?.rule === "atLeast" || f?.rule === "exactly";
  return (
    <Sheet
      title="Paragraph"
      width={600}
      tabs={[
        { id: "indents", label: "Indents and Spacing" },
        { id: "breaks", label: "Line and Page Breaks" },
        { id: "asian", label: "Asian Typography" },
      ]}
      tab={tab}
      onTab={setTab}
      onOk={ok}
      okDisabled={!form}
      close={close}
      error={error}
      footerStart={
        <>
          {tabsButton}
          {defaultButton}
        </>
      }
      name="paragraph"
    >
      {!f ? (
        <div className="kdx-pad kdx-muted">Loading…</div>
      ) : tab === "indents" ? (
        <>
          <Section title="General">
            <div className="kdx-pad">
              <Grid cols={2}>
                <Field label="Alignment">
                  <Select value={f.align} options={ALIGNS} onChange={(v) => set({ align: v })} label="Alignment" />
                </Field>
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
              </Grid>
            </div>
          </Section>
          <Section title="Indentation">
            <div className="kdx-pad">
              <Grid cols={4}>
                <Field label={f.mirror ? "Inside" : "Left"}>
                  <MeasureInput value={f.left} onChange={(v) => set({ left: v })} min={-1584} max={1584} label="Left indent" />
                </Field>
                <Field label={f.mirror ? "Outside" : "Right"}>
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
              <div style={{ marginTop: 8 }}>
                <Check checked={f.mirror} onChange={(v) => set({ mirror: v })} label="Mirror indents" />
              </div>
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
                    options={RULES}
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
              <div style={{ marginTop: 8 }}>
                <Check checked={f.contextual} onChange={(v) => set({ contextual: v })} label="Don't add space between paragraphs of the same style" />
              </div>
            </div>
          </Section>
          <Section title="Preview">
            <ParagraphPreview f={f} />
          </Section>
        </>
      ) : tab === "breaks" ? (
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
      ) : (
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
      )}
    </Sheet>
  );
};

registerDialog("paragraph", ParagraphDialog);
registerDialog("asianTypography", (p) => <ParagraphDialog {...p} props={{ ...p.props, tab: "asian" }} />);
