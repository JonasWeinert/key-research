// Paragraph (Home › Paragraph ↘) and its Asian Typography tab. Port of egui's dialogs/paragraph.rs:
// opens on the caret paragraph's resolved formatting (`para.state`, engine ResolvedPara); OK runs
// one `para.set` with only the fields that changed, alignment and indents as seen on the page
// (`onPage`), sent again when the direction turns so they stay where the dialog shows them.
// Tabs… applies first and then opens Tabs.
// Child mode (Modify Style → Format → Paragraph…): `styleMode` + `initial` (ResolvedPara-shaped)
// answers `{props}` (ParaProps-shaped, only what changed) through `onResult`.
// The dialog's body is the office kit's (`@key/office-kit/dialogs/shared`); this is Word's binding.
import { ALIGNS, LINE_RULES, ParagraphDialog, registerParagraphDialog, type AlignV, type LineRule, type ParaForm, type ParagraphBinding, type ParagraphOptions } from "@key/office-kit/dialogs/shared/paragraph";
import { docxRegistry, registerDialog } from "../../state/editor";
import { bool, num, obj, query, str } from "../shared";

export { ParagraphPreview, type ParaForm } from "@key/office-kit/dialogs/shared/paragraph";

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

/** Word's Paragraph dialog has every page and field. */
export const WORD_PARAGRAPH_OPTIONS: ParagraphOptions = {
  pages: [
    ["indents", "Indents and Spacing"],
    ["breaks", "Line and Page Breaks"],
    ["asian", "Asian Typography"],
  ],
  aligns: ALIGNS,
  rules: LINE_RULES,
  direction: true,
  mirror: true,
  contextual: true,
};

/** Word's Paragraph dialog: `para.state` in, one `para.set` out; Modify Style's child mode. */
export const docxParagraph: ParagraphBinding = {
  options: WORD_PARAGRAPH_OPTIONS,
  initialPage: (props) => (str(props.id) === "asianTypography" || str(props.name) === "asianTypography" ? "asian" : "indents"),
  async load(editor, props) {
    const styleMode = !!props.styleMode;
    const rp = styleMode ? obj(props.initial) : obj(await query(editor, "para.state"));
    return paraForm(rp, !styleMode);
  },
  async apply({ editor, props, form, start }) {
    const onResult = props.onResult as ((v: unknown) => void) | undefined;
    if (props.styleMode || onResult) {
      onResult?.({ props: styleProps(form, start) });
      return false;
    }
    const params = paraSetParams(form, start);
    if (params) await editor.run("para.set", params);
    return true;
  },
  footer({ editor, props, form, close, setError, apply }) {
    const own = !props.styleMode && !props.onResult;
    const tabsButton = own && (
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
    const defaultButton = own && (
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
    return (
      <>
        {tabsButton}
        {defaultButton}
      </>
    );
  },
};

registerParagraphDialog(docxRegistry, "paragraph", docxParagraph);
registerDialog("asianTypography", (p) => <ParagraphDialog {...p} binding={docxParagraph} props={{ ...p.props, tab: "asian" }} />);
