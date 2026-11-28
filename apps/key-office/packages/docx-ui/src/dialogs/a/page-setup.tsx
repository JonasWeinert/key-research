// Page Setup (Layout › Page Setup launcher, `pageSetup`): Margins, Paper, Layout and Document Grid
// for the caret's section. OK runs only what changed, ordered so no margin or size command is
// refused on the way (egui `page_layout_commands`), as one undo step where the host allows.
import { useState } from "react";
import { registerDialog, type DialogComponent, type EditorController } from "../../state/editor";
import { Check, Columns, Field, Grid, MeasureInput, Note, NumberInput, num, obj, PageThumb, query, Radios, Section, Select, Sheet, useLoad } from "../shared";
import { readSection, readSettings, runSteps } from "./layout-util";
import "./layout.css";

export const PAPER_SIZES: [string, number, number][] = [
  ["Letter", 612, 792],
  ["Legal", 612, 1008],
  ["Executive", 522, 756],
  ["A3", 841.89, 1190.55],
  ["A4", 595.28, 841.89],
  ["A5", 419.53, 595.28],
  ["B4 (JIS)", 728.5, 1031.8],
  ["B5 (JIS)", 515.9, 728.5],
  ["Tabloid", 792, 1224],
  ["Statement", 396, 612],
  ["Envelope #10", 297, 684],
  ["Envelope DL", 311.8, 623.6],
  ["A0", 2383.94, 3370.39],
  ["A1", 1683.78, 2383.94],
  ["A2", 1190.55, 1683.78],
  ["A6", 297.638, 419.528],
  ["B5", 498.898, 708.661],
  ["Letter - Half", 396, 612],
  ["Legal - Half", 504, 612],
  ["US Business Card", 144, 252],
];
const MIN_SIDE = 7.2;
const MAX_SIDE = 1584;
const MIN_TEXT_ROOM = 36;
const MAX_GRID = 1000;
export const MARGINS_DONT_FIT = "The margins don't fit on a page this size; make the margins smaller first.";

type Size = [number, number];
interface Margins {
  top: number;
  bottom: number;
  left: number;
  right: number;
}
type GridKind = "none" | "lines" | "linesAndChars" | "snapToChars";
interface Setup {
  width: number;
  height: number;
  landscape: boolean;
  margins: Margins;
  gutter: number;
  mirrored: boolean;
  valign: "top" | "center" | "justify" | "bottom";
  differentFirst: boolean;
  differentOddEven: boolean;
  rtl: boolean;
  grid: { kind: GridKind; lines: number; chars: number };
}

/** The paper `w`×`h` is, either way round, within half a point; the first wins (Statement before Letter - Half). */
export function paperNamed(w: number, h: number): number {
  return PAPER_SIZES.findIndex(([, pw, ph]) => (Math.abs(pw - w) < 0.5 && Math.abs(ph - h) < 0.5) || (Math.abs(pw - h) < 0.5 && Math.abs(ph - w) < 0.5));
}

export function marginsFit([w, h]: Size, m: Margins, gutter: number): boolean {
  return m.left + m.right + gutter <= w - MIN_TEXT_ROOM && m.top + m.bottom <= h - MIN_TEXT_ROOM;
}

const turned = (on: boolean, [a, b]: Size): Size => (on ? [Math.max(a, b), Math.min(a, b)] : [Math.min(a, b), Math.max(a, b)]);

/** The paper, orientation and margins commands in an order none is refused in (egui `page_layout_commands`). */
export function pageLayoutCommands(cur: { size: Size; landscape: boolean; margins: Margins; gutter: number }, paper: Size, was: Size, landscape: boolean, m: Margins): [string, Record<string, unknown>][] {
  if (!marginsFit(paper, m, cur.gutter)) throw new Error(MARGINS_DONT_FIT);
  const [w0, h0] = turned(false, paper);
  const [w1, h1] = turned(false, was);
  const newSize = Math.abs(w0 - w1) >= 0.01 || Math.abs(h0 - h1) >= 0.01;
  const size: [string, Record<string, unknown>] = ["layout.size", { width: paper[0], height: paper[1] }];
  const orientation: [string, Record<string, unknown>] = ["layout.orientation", { value: landscape ? "landscape" : "portrait" }];
  const margins: [string, Record<string, unknown>] = ["layout.margins", { ...m }];
  if (!newSize || marginsFit(turned(cur.landscape, paper), cur.margins, cur.gutter)) return [...(newSize ? [size] : []), orientation, margins];
  if (marginsFit(turned(landscape, cur.size), m, cur.gutter)) return [orientation, margins, size];
  return [orientation, ["layout.margins", { top: 0, bottom: 0, left: 0, right: 0 }], size, margins];
}

/** Turns the page and its margins (egui `PageSetup::set_orientation`). */
function setOrientation(s: Setup, landscape: boolean): Setup {
  if (landscape === s.landscape) return s;
  const { top, bottom, left, right } = s.margins;
  return {
    ...s,
    width: s.height,
    height: s.width,
    landscape,
    margins: landscape ? { top: left, bottom: right, left: bottom, right: top } : { top: right, bottom: left, left: top, right: bottom },
  };
}

/** The Normal style's font size (the character grid's pitch base); 10.5 pt when the host can't say. */
async function normalSize(editor: EditorController): Promise<number> {
  try {
    const st = obj(await query(editor, "styles.get", { name: "Normal" }));
    const size = num(st.size) ?? num(obj(st.char).size) ?? num(obj(st.charProps).size) ?? num(obj(st.rPr).size);
    return size && size > 0 ? size : 10.5;
  } catch {
    return 10.5;
  }
}

async function read(editor: EditorController) {
  const [sp, settings] = await Promise.all([readSection(editor), readSettings(editor)]);
  const g = sp.docGrid;
  const kind: GridKind = g?.type === "lines" || g?.type === "linesAndChars" || g?.type === "snapToChars" ? g.type : "none";
  const pitch = Math.min(1584, Math.max(1, g?.linePitch ?? 18));
  const normal = await normalSize(editor);
  const charPitch = Math.max(1, normal + (g?.charSpace ?? 0) / 4096);
  const textW = Math.max(18, sp.pageW - sp.marginLeft - sp.marginRight - sp.gutter);
  const textH = Math.max(18, sp.pageH - sp.marginTop - sp.marginBottom);
  const setup: Setup = {
    width: sp.pageW,
    height: sp.pageH,
    landscape: sp.landscape,
    margins: { top: sp.marginTop, bottom: sp.marginBottom, left: sp.marginLeft, right: sp.marginRight },
    gutter: sp.gutter,
    mirrored: settings.mirrorMargins === true,
    valign: sp.valign,
    differentFirst: sp.titlePage,
    differentOddEven: settings.evenOddHeaders === true,
    rtl: sp.rtl,
    grid: { kind, lines: Math.min(MAX_GRID, Math.max(1, Math.floor(textH / pitch + 0.001))), chars: Math.min(MAX_GRID, Math.max(1, Math.floor(textW / charPitch + 0.001))) },
  };
  return setup;
}

const PageSetupDialog: DialogComponent = ({ editor, props, close }) => {
  const loaded = useLoad(() => read(editor), []);
  const [tab, setTab] = useState(typeof props?.tab === "string" ? props.tab : "margins");
  const [edit, setEdit] = useState<Setup | null>(null);
  const [custom, setCustom] = useState(false);
  const was = loaded.data;
  const s = edit ?? was;
  const set = (patch: Partial<Setup>) => s && setEdit({ ...s, ...patch });

  const ok = async () => {
    if (!s || !was) return close();
    const cmds = pageLayoutCommands(
      { size: [was.width, was.height], landscape: was.landscape, margins: was.margins, gutter: was.gutter },
      [s.width, s.height],
      [was.width, was.height],
      s.landscape,
      s.margins,
    ) as [string, Record<string, unknown>][];
    // Mirror margins and the gutter go with the margins.
    const margins = [...cmds].reverse().find(([id]) => id === "layout.margins");
    if (margins) {
      margins[1].mirror = s.mirrored;
      if (Math.abs(s.gutter - was.gutter) > 1e-6) margins[1].gutter = s.gutter;
    }
    if (JSON.stringify(s.grid) !== JSON.stringify(was.grid)) {
      const v: Record<string, unknown> = { type: s.grid.kind };
      if (s.grid.lines !== was.grid.lines) v.linesPerPage = Math.min(MAX_GRID, s.grid.lines);
      if (s.grid.chars !== was.grid.chars) v.charsPerLine = Math.min(MAX_GRID, s.grid.chars);
      cmds.push(["layout.documentGrid", v]);
    }
    if (s.rtl !== was.rtl) cmds.push(["layout.sectionRtl", { value: s.rtl }]);
    if (s.valign !== was.valign) cmds.push(["layout.verticalAlign", { value: s.valign }]);
    if (s.differentOddEven !== was.differentOddEven) cmds.push(["layout.differentOddEven", { value: s.differentOddEven }]);
    if (s.differentFirst !== was.differentFirst) cmds.push(["layout.differentFirstPage", { value: s.differentFirst }]);
    await runSteps(editor, cmds);
    close();
  };

  const fits = s ? marginsFit([s.width, s.height], s.margins, s.gutter) : true;
  const named = s ? paperNamed(s.width, s.height) : -1;
  const paperChoice = !s ? null : named >= 0 && !custom ? named : -1;
  const side = (k: keyof Margins) => (v: number | null) => v !== null && s && set({ margins: { ...s.margins, [k]: v } });
  const preview = s && (
    <div className="kdx-page-preview">
      <PageThumb w={s.width} h={s.height} margins={s.margins} gutter={s.gutter} maxW={110} maxH={140} />
    </div>
  );

  return (
    <Sheet
      title="Page Setup"
      width={560}
      tabs={[
        { id: "margins", label: "Margins" },
        { id: "paper", label: "Paper" },
        { id: "layout", label: "Layout" },
        { id: "grid", label: "Document Grid" },
      ]}
      tab={tab}
      onTab={setTab}
      onOk={ok}
      okDisabled={!s || !fits}
      close={close}
      error={loaded.error}
      name="pageSetup"
    >
      {s && tab === "margins" && (
        <Columns template="1fr auto">
          <div>
            <Section title="Margins">
              <div className="kdx-pad">
                <Grid cols={2}>
                  <Field label="Top">
                    <MeasureInput value={s.margins.top} onChange={side("top")} min={0} max={MAX_SIDE} label="Top" />
                  </Field>
                  <Field label="Bottom">
                    <MeasureInput value={s.margins.bottom} onChange={side("bottom")} min={0} max={MAX_SIDE} label="Bottom" />
                  </Field>
                  <Field label={s.mirrored ? "Inside" : "Left"}>
                    <MeasureInput value={s.margins.left} onChange={side("left")} min={0} max={MAX_SIDE} label={s.mirrored ? "Inside" : "Left"} />
                  </Field>
                  <Field label={s.mirrored ? "Outside" : "Right"}>
                    <MeasureInput value={s.margins.right} onChange={side("right")} min={0} max={MAX_SIDE} label={s.mirrored ? "Outside" : "Right"} />
                  </Field>
                  <Field label="Gutter">
                    <MeasureInput value={s.gutter} onChange={(v) => v !== null && set({ gutter: v })} min={0} max={MAX_SIDE} label="Gutter" />
                  </Field>
                </Grid>
              </div>
            </Section>
            {!fits && <Note tone="error">{MARGINS_DONT_FIT}</Note>}
            <Section title="Orientation">
              <div className="kdx-pad">
                <Radios row value={s.landscape ? "landscape" : "portrait"} onChange={(v) => setEdit(setOrientation(s, v === "landscape"))} options={[["portrait", "Portrait"], ["landscape", "Landscape"]]} />
              </div>
            </Section>
            <Section title="Pages">
              <div className="kdx-pad">
                <Check checked={s.mirrored} onChange={(v) => set({ mirrored: v })} label="Mirror margins" />
              </div>
            </Section>
          </div>
          {preview}
        </Columns>
      )}
      {s && tab === "paper" && (
        <Columns template="1fr auto">
          <Section title="Paper size">
            <div className="kdx-pad kdx-stack">
              <Select
                value={paperChoice}
                label="Paper size"
                options={[...PAPER_SIZES.map(([n], i) => [i, n] as [number, string]), [-1, "Custom size"]]}
                onChange={(i) => {
                  if (i < 0) return setCustom(true);
                  setCustom(false);
                  const [, pw, ph] = PAPER_SIZES[i];
                  const [w, h] = turned(s.landscape, [pw, ph]);
                  set({ width: w, height: h });
                }}
              />
              <Grid cols={2}>
                <Field label="Width">
                  <MeasureInput value={s.width} onChange={(v) => v !== null && set({ width: v })} min={MIN_SIDE} max={MAX_SIDE} label="Width" />
                </Field>
                <Field label="Height">
                  <MeasureInput value={s.height} onChange={(v) => v !== null && set({ height: v })} min={MIN_SIDE} max={MAX_SIDE} label="Height" />
                </Field>
              </Grid>
              {!fits && <Note tone="error">{MARGINS_DONT_FIT}</Note>}
            </div>
          </Section>
          {preview}
        </Columns>
      )}
      {s && tab === "layout" && (
        <>
          <Section title="Headers and footers">
            <div className="kdx-pad kdx-stack">
              <Check checked={s.differentOddEven} onChange={(v) => set({ differentOddEven: v })} label="Different odd and even" />
              <Check checked={s.differentFirst} onChange={(v) => set({ differentFirst: v })} label="Different first page" />
            </div>
          </Section>
          <Section title="Page">
            <div className="kdx-pad">
              <Grid cols={2}>
                <Field label="Vertical alignment">
                  <Select
                    value={s.valign}
                    onChange={(v) => set({ valign: v })}
                    options={[
                      ["top", "Top"],
                      ["center", "Center"],
                      ["justify", "Justified"],
                      ["bottom", "Bottom"],
                    ]}
                  />
                </Field>
                <Field label="Section direction">
                  <Radios row value={s.rtl ? "rtl" : "ltr"} onChange={(v) => set({ rtl: v === "rtl" })} options={[["ltr", "Left-to-right"], ["rtl", "Right-to-left"]]} />
                </Field>
              </Grid>
            </div>
          </Section>
        </>
      )}
      {s && tab === "grid" && (
        <Section title="Grid">
          <div className="kdx-pad kdx-stack">
            <Radios
              value={s.grid.kind}
              onChange={(kind) => set({ grid: { ...s.grid, kind } })}
              options={[
                ["none", "No grid"],
                ["lines", "Specify line grid only"],
                ["linesAndChars", "Specify line and character grid"],
                ["snapToChars", "Text snaps to character grid"],
              ]}
            />
            <Grid cols={2}>
              <Field label="Characters per line" disabled={!(s.grid.kind === "linesAndChars" || s.grid.kind === "snapToChars")}>
                <NumberInput value={s.grid.chars} min={1} max={MAX_GRID} decimals={0} disabled={!(s.grid.kind === "linesAndChars" || s.grid.kind === "snapToChars")} onChange={(v) => v !== null && set({ grid: { ...s.grid, chars: v } })} />
              </Field>
              <Field label="Lines per page" disabled={s.grid.kind === "none"}>
                <NumberInput value={s.grid.lines} min={1} max={MAX_GRID} decimals={0} disabled={s.grid.kind === "none"} onChange={(v) => v !== null && set({ grid: { ...s.grid, lines: v } })} />
              </Field>
            </Grid>
          </div>
        </Section>
      )}
    </Sheet>
  );
};

registerDialog("pageSetup", PageSetupDialog);
