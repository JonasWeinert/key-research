// Format Shape pane (egui format_shape.rs): Shape Options (Fill & Line, Effects, Size &
// Properties), Text Options (Text Fill & Outline, Text Effects, Text Box) and, for a picture,
// Picture (corrections, colour, transparency, crop). It reads the selection as the patch reports it
// (`format.shape`: resolved fill, line, effects and text body, blank where several shapes differ),
// the first selected shape's model (`shape.inspect`) for what that doesn't carry, and the deck's
// theme, and refreshes on every patch; each change runs one command (one undo step), a drag once,
// when it ends. Opened by `ui.pane {id: "formatShape"}`
// (ribbon launchers, the context menu) and by the engine's `{kind: "pane", id: "format"}`.
import "./format-shape.css";
import { useState } from "react";
import { Check, Choice, NumField, Radios, Row, type Option } from "@key/office-kit/dialogs/form";
import { ColorInput } from "@key/office-kit/dialogs/color";
import { DASHES, FillSection, PresetSelect, SolidFill, TransparencyRow, css, type ShapeFill } from "@key/office-kit/panes/fill-line";
import { Notice, PaneButton, PaneTabs, Placeholder, read, useLive } from "@key/office-kit/panes/kit";
import { useEditorState, type EditorController } from "@key/office-kit/state/editor";
import type { FormatState, ShapeFormat } from "../engine/protocol";
import { deckTheme, errorOf, selectedIds, selectionKey, onEditor, pane, pickPicture, remember, remembered, runIn, selectedShape } from "./common";
import { EffectsTab } from "./format-effects";
import { PictureTab, SizeTab, TextBoxSection, TextFillTab, TextEffectsTab } from "./format-props";
import { fillParams, hexParam, refParam, selectionFill, selectionLine, type FillView, type PatternView, type PictureFillView, type Theme } from "./model";
import { Group, MaybeNum } from "./fields";

/** The selected shape's model (`shape.inspect`), the patch's summary of the selected shapes, the
 *  selection's text formatting and the deck's theme. */
export interface Inspected {
  shape: Record<string, unknown>;
  box: { x: number; y: number; w: number; h: number };
  format: ShapeFormat | null;
  /** The text's formatting where the selection agrees (null fields are mixed). */
  text: FormatState | null;
  theme: Theme;
}
export type Run = (id: string, params: unknown) => Promise<void>;

type Top = "shape" | "text" | "picture";
type ShapeTab = "fill" | "effects" | "size";
type TextTab = "fill" | "effects" | "box";

async function inspect(editor: EditorController): Promise<Inspected | null> {
  const format = selectedShape(editor);
  const id = selectedIds(editor.state.selection)[0] ?? format?.id;
  if (id == null) return null;
  const [found, theme] = await Promise.all([read<{ shape: Record<string, unknown>; box: Inspected["box"] }>(editor, "shape.inspect", { id }), deckTheme(editor)]);
  return found?.shape ? { shape: found.shape, box: found.box, format, text: (editor.state.format as unknown as FormatState) ?? null, theme } : null;
}

const kindOf = (s: Record<string, unknown>) => String((s.kind as { type?: string } | undefined)?.type ?? "shape");

function FormatShape({ editor }: { editor: EditorController }) {
  const selection = useEditorState((s) => `${selectionKey(s.selection)}|${(s.selection as { editing?: { shape?: number } }).editing?.shape ?? ""}`);
  const { data, error, reload } = useLive(editor, () => inspect(editor), [selection]);
  const [failure, setFailure] = useState<string | null>(null);
  const [top, setTop] = useState<Top>(() => remembered("fs.top", "shape"));
  const [shapeTab, setShapeTab] = useState<ShapeTab>(() => remembered("fs.shape", "fill"));
  const [textTab, setTextTab] = useState<TextTab>(() => remembered("fs.text", "fill"));
  const run: Run = async (id, params) => {
    try {
      setFailure(null);
      await runIn(editor, id, params);
    } catch (e) {
      setFailure(errorOf(e));
    }
    reload();
  };
  if (error) return <Notice tone="bad">{error}</Notice>;
  if (data === undefined) return null;
  if (!data) return <Placeholder>Select a shape, picture or text box to format it.</Placeholder>;
  const picture = kindOf(data.shape) === "picture";
  const shownTop: Top = top === "picture" && !picture ? "shape" : top;
  // PowerPoint's "Shape Options" and "Text Options"; short beside a picture's third tab.
  const tops: [Top, string][] = picture ? [["shape", "Shape"], ["text", "Text"], ["picture", "Picture"]] : [["shape", "Shape Options"], ["text", "Text Options"]];
  const hasText = ["shape", "group"].includes(kindOf(data.shape)) || !!data.shape.text;
  return (
    <div className="kpxp-format" key={String(data.shape.id)}>
      <PaneTabs value={shownTop} tabs={tops} onChange={(t) => (setTop(t), remember("fs.top", t))} />
      {shownTop === "shape" && <PaneTabs value={shapeTab} tabs={[["fill", "Fill & Line"], ["effects", "Effects"], ["size", "Size"]]} onChange={(t) => (setShapeTab(t), remember("fs.shape", t))} />}
      {shownTop === "text" && <PaneTabs value={textTab} tabs={[["fill", "Fill & Outline"], ["effects", "Effects"], ["box", "Text Box"]]} onChange={(t) => (setTextTab(t), remember("fs.text", t))} />}
      {data.format && data.format.count > 1 && <p className="kpxp-hint">{data.format.count} objects selected: changes apply to all of them.</p>}
      {failure && <Notice tone="bad">{failure}</Notice>}
      {shownTop === "shape" && shapeTab === "fill" && <FillAndLine editor={editor} data={data} run={run} />}
      {shownTop === "shape" && shapeTab === "effects" && <EffectsTab data={data} run={run} />}
      {shownTop === "shape" && shapeTab === "size" && <SizeTab data={data} run={run} hasText={hasText} />}
      {shownTop === "text" && textTab === "fill" && <TextFillTab data={data} run={run} />}
      {shownTop === "text" && textTab === "effects" && <TextEffectsTab data={data} run={run} />}
      {shownTop === "text" && textTab === "box" && (hasText ? <TextBoxSection data={data} run={run} /> : <Placeholder>This object has no text box.</Placeholder>)}
      {shownTop === "picture" && <PictureTab editor={editor} data={data} run={run} />}
    </div>
  );
}

// ── Fill & Line ─────────────────────────────────────────────────────────

const PICTURE = 3, PATTERN = 4, BACKGROUND = 5, AUTOMATIC = 6;

/** A group shows Slide background fill when every shape in it has one (egui `members_have_background_fill`). */
function membersHaveBackground(shape: Record<string, unknown>): boolean {
  if (kindOf(shape) !== "group") return false;
  let any = false, all = true;
  const walk = (list: unknown[], depth: number) => {
    for (const c of list as Record<string, unknown>[]) {
      if (depth > 64) return;
      const k = kindOf(c);
      if (k === "shape") {
        any = true;
        all &&= (c.fill as { kind?: string } | null)?.kind === "background";
      } else if (k === "group") walk(((c.kind as { children?: unknown[] }).children ?? []), depth + 1);
    }
  };
  walk(((shape.kind as { children?: unknown[] }).children ?? []), 0);
  return any && all;
}
/** Only a shape or text box keeps a slide background fill; a group offers it when it holds one. */
function takesBackground(shape: Record<string, unknown>): boolean {
  const k = kindOf(shape);
  if (k === "shape") return true;
  if (k !== "group") return false;
  return ((shape.kind as { children?: unknown[] }).children ?? []).some((c) => takesBackground(c as Record<string, unknown>));
}

function FillAndLine({ editor, data, run }: { editor: EditorController; data: Inspected; run: Run }) {
  const { shape, theme, format } = data;
  const fv: FillView = membersHaveBackground(shape) ? { kind: "background", model: null } : selectionFill(format, shape, theme);
  const mixed = fv.kind === "mixed";
  const current = fv.kind === "picture" ? PICTURE : fv.kind === "pattern" ? PATTERN : fv.kind === "background" ? BACKGROUND : fv.kind === "auto" || fv.kind === "group" ? AUTOMATIC : undefined;
  const more: Option<number>[] = [{ value: PICTURE, label: "Picture or texture fill" }, { value: PATTERN, label: "Pattern fill" }];
  if (takesBackground(shape)) more.push({ value: BACKGROUND, label: "Slide background fill" });
  more.push({ value: AUTOMATIC, label: "Automatic" });
  const pick = async (k: number) => {
    if (k === PICTURE) {
      const picked = await pickPicture(editor).catch(() => null);
      if (picked) await run("shape.fill", picked);
    } else if (k === PATTERN) await run("shape.fill", { pattern: { preset: "pct25", fg: "accent1", bg: "bg1" } });
    else if (k === BACKGROUND) await run("shape.fill", { background: true });
    else if (k === AUTOMATIC) await run("shape.fill", { reset: true });
  };
  const shown = typeof format?.fill === "string" && format.fill.startsWith("#") ? format.fill : null;
  const body =
    current === AUTOMATIC && shown ? (
      <SolidFill fill={{ type: "solid", color: shown.slice(1), transparency: 0 }} apply={(f) => f?.type === "solid" && void run("shape.fill", f.transparency ? { transparency: f.transparency / 100 } : { color: `#${f.color}` })} />
    ) : current === PATTERN && fv.pattern ? (
      <PatternEditor pattern={fv.pattern} apply={(p) => run("shape.fill", { pattern: p })} />
    ) : current === PICTURE && fv.picture ? (
      <PictureFillEditor editor={editor} pf={fv.picture} command="shape.fill" run={run} />
    ) : null;
  return (
    <>
      <FillSection fill={fv.model} mixed={mixed} theme={theme} apply={(f: ShapeFill) => void run("shape.fill", fillParams(f, fv))} more={{ options: more, current, onPick: (k) => void pick(k), body }} />
      <LineSection data={data} run={run} />
    </>
  );
}

// ── pattern and picture fills (Format Shape and Format Background) ─────

const PATTERNS = [
  "pct5", "pct10", "pct20", "pct25", "pct30", "pct40", "pct50", "pct60", "pct70", "pct75", "pct80", "pct90",
  "horz", "vert", "ltHorz", "ltVert", "dkHorz", "dkVert", "narHorz", "narVert", "dashHorz", "dashVert",
  "cross", "dnDiag", "upDiag", "ltDnDiag", "ltUpDiag", "dkDnDiag", "dkUpDiag", "wdDnDiag", "wdUpDiag", "dashDnDiag", "dashUpDiag", "diagCross",
  "smCheck", "lgCheck", "smGrid", "lgGrid", "dotGrid", "smConfetti", "lgConfetti", "horzBrick", "diagBrick",
  "solidDmnd", "openDmnd", "dotDmnd", "plaid", "sphere", "weave", "divot", "shingle", "wave", "trellis", "zigZag",
];
const PATTERN_WORDS: Record<string, string> = { pct: "", horz: "Horizontal", vert: "Vertical", lt: "Light", dk: "Dark", nar: "Narrow", wd: "Wide", dash: "Dashed", dn: "Downward", up: "Upward", diag: "Diagonal", sm: "Small", lg: "Large", dmnd: "Diamond", solid: "Solid", open: "Outlined", dot: "Dotted", horzBrick: "Horizontal Brick", diagBrick: "Diagonal Brick", zigZag: "Zig Zag", smConfetti: "Small Confetti", lgConfetti: "Large Confetti", dotGrid: "Dotted Grid", diagCross: "Diagonal Cross" };
/** "ltDnDiag" → "Light Downward Diagonal", "pct25" → "25%". */
export function patternLabel(p: string): string {
  if (/^pct\d+$/.test(p)) return `${p.slice(3)}%`;
  if (PATTERN_WORDS[p]) return PATTERN_WORDS[p]!;
  const words = p.match(/^[a-z]+|[A-Z][a-z]*/g) ?? [p];
  return words.map((w) => PATTERN_WORDS[w.toLowerCase()] ?? w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
}
const PATTERN_OPTIONS: Option<string>[] = PATTERNS.map((p) => ({ value: p, label: patternLabel(p) }));

export function PatternEditor({ pattern, apply }: { pattern: PatternView; apply: (p: { preset: string; fg: unknown; bg: unknown }) => void }) {
  const base = { preset: pattern.preset, fg: refParam(pattern.fgRef), bg: refParam(pattern.bgRef) };
  return (
    <>
      <Row label="Pattern">
        <PresetSelect value={pattern.preset} options={PATTERN_OPTIONS} onChange={(preset) => apply({ ...base, preset })} />
      </Row>
      <Row label="Foreground">
        <ColorInput value={css(pattern.fg)} empty={null} label="Foreground color" onChange={(c) => c.startsWith("#") && apply({ ...base, fg: c })} />
      </Row>
      <Row label="Background">
        <ColorInput value={css(pattern.bg)} empty={null} label="Background color" onChange={(c) => c.startsWith("#") && apply({ ...base, bg: c })} />
      </Row>
    </>
  );
}

const ALIGNS: Option<string>[] = [["tl", "Top Left"], ["t", "Top"], ["tr", "Top Right"], ["l", "Left"], ["ctr", "Center"], ["r", "Right"], ["bl", "Bottom Left"], ["b", "Bottom"], ["br", "Bottom Right"]].map(([value, label]) => ({ value: value!, label: label! }));
const MIRRORS: Option<string>[] = [["none", "None"], ["x", "Horizontal"], ["y", "Vertical"], ["xy", "Both"]].map(([value, label]) => ({ value: value!, label: label! }));

/** Picture or texture fill: source, transparency, tiling (offsets, scale, alignment, mirror) or
 *  stretch offsets, rotate with shape. `command` is `shape.fill` or `design.background`. */
export function PictureFillEditor({ editor, pf, command, run, background }: { editor: EditorController; pf: PictureFillView; command: string; run: Run; background?: boolean }) {
  const props = (p: Record<string, unknown>) => run(command, { pictureProps: p });
  const insert = async () => {
    const picked = await pickPicture(editor).catch(() => null);
    if (picked) await run(command, picked);
  };
  return (
    <>
      <Row label="Picture source">
        <PaneButton onClick={() => void insert()}>Insert…</PaneButton>
      </Row>
      <TransparencyRow value={pf.transparency} onCommit={(t) => void run(command, { transparency: t / 100 })} />
      <Row>
        <Check checked={pf.tile} onChange={(tile) => void props({ tile })} label="Tile picture as texture" />
      </Row>
      {pf.tile ? (
        <>
          <Row label="Offset X">
            <NumField value={pf.tx} onChange={(v) => v !== pf.tx && void props({ offsetX: v })} step={1} unit="pt" digits={1} width={56} />
          </Row>
          <Row label="Offset Y">
            <NumField value={pf.ty} onChange={(v) => v !== pf.ty && void props({ offsetY: v })} step={1} unit="pt" digits={1} width={56} />
          </Row>
          <Row label="Scale X">
            <NumField value={pf.sx} onChange={(v) => v !== pf.sx && void props({ scaleX: v / 100 })} min={1} max={1000} step={5} unit="%" digits={0} width={56} />
          </Row>
          <Row label="Scale Y">
            <NumField value={pf.sy} onChange={(v) => v !== pf.sy && void props({ scaleY: v / 100 })} min={1} max={1000} step={5} unit="%" digits={0} width={56} />
          </Row>
          <Row label="Alignment">
            <Choice value={pf.align} options={ALIGNS} onChange={(align) => void props({ align })} />
          </Row>
          <Row label="Mirror type">
            <Choice value={pf.mirror} options={MIRRORS} onChange={(mirror) => void props({ mirror })} />
          </Row>
        </>
      ) : (
        ["Offset left", "Offset top", "Offset right", "Offset bottom"].map((label, i) => (
          <Row key={label} label={label}>
            <NumField
              value={pf.stretch[i] ?? 0}
              onChange={(v) => {
                if (v === pf.stretch[i]) return;
                const rect = pf.stretch.map((x, j) => (j === i ? v : x) / 100);
                void props({ stretch: rect });
              }}
              min={-100}
              max={100}
              unit="%"
              digits={0}
              width={56}
            />
          </Row>
        ))
      )}
      {!background && (
        <Row>
          <Check checked={pf.rotateWithShape} onChange={(rotateWithShape) => void props({ rotateWithShape })} label="Rotate with shape" />
        </Row>
      )}
    </>
  );
}

// ── Line ────────────────────────────────────────────────────────────────

const opts = (pairs: string[][]): Option<string>[] => pairs.map(([label, value]) => ({ value: value!, label: label! }));
const COMPOUNDS = opts([["Single", "single"], ["Double", "double"], ["Thick Thin", "thickThin"], ["Thin Thick", "thinThick"], ["Triple", "triple"]]);
const CAPS = opts([["Flat", "flat"], ["Round", "round"], ["Square", "square"]]);
const JOINS = opts([["Round", "round"], ["Bevel", "bevel"], ["Miter", "miter"]]);
const ARROWS = opts([["None", "none"], ["Arrow", "triangle"], ["Open Arrow", "arrow"], ["Stealth Arrow", "stealth"], ["Diamond Arrow", "diamond"], ["Oval Arrow", "oval"]]);
const SIZES = opts([["Small", "sm"], ["Medium", "med"], ["Large", "lg"]]);

const NO_LINE = 0, SOLID_LINE = 1, GRADIENT_LINE = 2, AUTO_LINE = 3;

function LineSection({ data, run }: { data: Inspected; run: Run }) {
  const lv = selectionLine(data.format, data.shape, data.theme);
  const mixedKind = lv.mixed.has("kind");
  const mixedStyle = lv.mixed.has("style");
  const kind = mixedKind ? -1 : lv.kind === "none" ? NO_LINE : lv.kind === "solid" ? SOLID_LINE : lv.kind === "gradient" ? GRADIENT_LINE : lv.kind === "auto" ? AUTO_LINE : -1;
  const line = (p: Record<string, unknown>) => void run("shape.line", p);
  const options: Option<number>[] = [{ value: NO_LINE, label: "No line" }, { value: SOLID_LINE, label: "Solid line" }];
  if (kind === GRADIENT_LINE) options.push({ value: GRADIENT_LINE, label: "Gradient line", disabled: true });
  options.push({ value: AUTO_LINE, label: "Automatic" });
  const drawn = kind !== NO_LINE;
  return (
    <Group title="Line">
      <Radios
        value={kind}
        options={options}
        onChange={(v) => {
          if (v === kind) return;
          if (v === NO_LINE) line({ none: true });
          if (v === SOLID_LINE) line({ color: lv.color, width: lv.width > 0 ? lv.width : 0.75 });
          if (v === AUTO_LINE) line({ reset: true });
        }}
      />
      {kind === GRADIENT_LINE && <p className="kpxp-hint">This line has a gradient from the file. Choose Solid line to give it one colour.</p>}
      {drawn && kind !== GRADIENT_LINE && (
        <>
          <Row label="Color">
            <ColorInput value={mixedKind ? "" : css(lv.color)} empty="none" emptyLabel="No Outline" label="Line color" onChange={(c) => line(c.startsWith("#") ? { color: hexParam(c, mixedKind ? 0 : lv.transparency) } : { none: true })} />
          </Row>
          {mixedKind || lv.mixed.has("transparency") ? (
            <Row label="Transparency" disabled>
              <MaybeNum value={null} onChange={() => {}} disabled unit="%" width={44} />
            </Row>
          ) : (
            <TransparencyRow value={lv.transparency} disabled={kind !== SOLID_LINE} onCommit={(t) => line({ color: refParam(lv.ref, t) })} />
          )}
        </>
      )}
      {drawn && (
        <>
          <Row label="Width">
            <MaybeNum value={lv.mixed.has("width") ? null : lv.width} onChange={(w) => (lv.mixed.has("width") || w !== lv.width) && line({ width: w })} min={0} max={1584} step={0.25} unit="pt" digits={2} width={56} />
          </Row>
          <Row label="Compound type">
            <PresetSelect value={mixedStyle ? "" : lv.compound} options={COMPOUNDS} mixed={mixedStyle} onChange={(compound) => line({ compound })} />
          </Row>
          <Row label="Dash type">
            <PresetSelect value={mixedStyle ? "" : lv.dash} options={DASHES} mixed={mixedStyle} onChange={(dash) => line({ dash })} />
          </Row>
          <Row label="Cap type">
            <PresetSelect value={mixedStyle ? "" : lv.cap} options={CAPS} mixed={mixedStyle} onChange={(cap) => line({ cap })} />
          </Row>
          <Row label="Join type">
            <PresetSelect value={mixedStyle ? "" : lv.join} options={JOINS} mixed={mixedStyle} onChange={(join) => line({ join })} />
          </Row>
          <Row label="Begin arrow type">
            <PresetSelect value={mixedStyle ? "" : lv.head?.kind ?? "none"} options={ARROWS} custom="Other" mixed={mixedStyle} onChange={(head) => line({ head })} />
          </Row>
          {lv.head && !mixedStyle && (
            <Row label="Begin arrow size">
              <PresetSelect value={lv.head.w} options={SIZES} onChange={(headSize) => line({ headSize })} />
            </Row>
          )}
          <Row label="End arrow type">
            <PresetSelect value={mixedStyle ? "" : lv.tail?.kind ?? "none"} options={ARROWS} custom="Other" mixed={mixedStyle} onChange={(tail) => line({ tail })} />
          </Row>
          {lv.tail && !mixedStyle && (
            <Row label="End arrow size">
              <PresetSelect value={lv.tail.w} options={SIZES} onChange={(tailSize) => line({ tailSize })} />
            </Row>
          )}
        </>
      )}
    </Group>
  );
}

pane({ id: "formatShape", title: "Format Shape", side: "right", width: 300, component: FormatShape });

// The engine asks for its Format Shape pane as `format` (a double click on a shape's edge, egui's id).
onEditor((editor) => {
  const normalize = () => {
    if (!editor.state.panes.includes("format")) return;
    editor.togglePane("format", false);
    editor.togglePane("formatShape", true);
  };
  normalize();
  const offRequest = editor.onUiRequest((r) => {
    if (r.kind !== "pane" || r.id !== "format") return false;
    editor.togglePane("formatShape", true);
    return true;
  });
  const offState = editor.subscribe(normalize);
  return () => {
    offRequest();
    offState();
  };
});
