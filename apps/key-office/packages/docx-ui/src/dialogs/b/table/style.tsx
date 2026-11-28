// New / Modify Table Style (egui dialogs_table_style.rs): one table style part at a time ("Apply
// formatting to"), its font, size, bold/italic/underline, colour, shading, borders and cell
// alignment, over a live preview. OK runs `table.newStyle` / `table.modifyStyle` with only what changed.
//
// Host query `tableStyles` → { current: id|null, look: TableLook, styles: [{ id, name, basedOn, regions: Region[13] }] }
// (regions in PARTS order, each part resolved through the based-on chain, its text over the whole table's).
// Hosts that leave out `regions` get them computed from `styles.get` (see ./regions.ts).
import { useMemo, useState } from "react";
import type { DialogComponent, EditorController } from "../../../state/editor";
import { tableRegions } from "./regions";
import { arr, bool, Btn, Choice, dialog, obj, query, Row, Section, Sheet, str, TextField, useAsync, useRun } from "../kit";

export interface Line {
  style: string;
  width: number;
  color: string | null;
}
type Edge = "top" | "bottom" | "left" | "right" | "insideH" | "insideV";
const EDGE_KEYS: Edge[] = ["top", "bottom", "left", "right", "insideH", "insideV"];
export type Borders = Partial<Record<Edge, Line | null>>;

export interface Region {
  font: string;
  size: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  color: string;
  fill: string;
  borders: Borders;
  align: string;
}

/** "Apply formatting to" parts, in order, with their param names. */
export const PARTS: [string, string][] = [
  ["wholeTable", "Whole Table"],
  ["firstRow", "Header Row"],
  ["lastRow", "Total Row"],
  ["firstCol", "First Column"],
  ["lastCol", "Last Column"],
  ["band1Horz", "Odd Banded Rows"],
  ["band2Horz", "Even Banded Rows"],
  ["band1Vert", "Odd Banded Columns"],
  ["band2Vert", "Even Banded Columns"],
  ["nwCell", "Top Left Cell"],
  ["neCell", "Top Right Cell"],
  ["swCell", "Bottom Left Cell"],
  ["seCell", "Bottom Right Cell"],
];
const PART_ALIASES: Record<string, string> = { headerRow: "firstRow", totalRow: "lastRow", firstColumn: "firstCol", lastColumn: "lastCol", bandedRows: "band1Horz", bandedColumns: "band1Vert", topLeftCell: "nwCell", topRightCell: "neCell", bottomLeftCell: "swCell", bottomRightCell: "seCell" };

const EDGES: [string, string][] = [
  ["all", "All Borders"],
  ["none", "No Border"],
  ["outside", "Outside Borders"],
  ["inside", "Inside Borders"],
  ["top", "Top Border"],
  ["bottom", "Bottom Border"],
  ["left", "Left Border"],
  ["right", "Right Border"],
  ["insideH", "Inside Horizontal Border"],
  ["insideV", "Inside Vertical Border"],
];
const LINE_STYLES: [string, string][] = [
  ["single", "Single"],
  ["dotted", "Dotted"],
  ["dashed", "Dashed"],
  ["dotDash", "Dot dash"],
  ["double", "Double"],
  ["triple", "Triple"],
  ["thick", "Thick"],
  ["wave", "Wave"],
];
const WIDTHS = [0.25, 0.5, 0.75, 1, 1.5, 2.25, 3, 4.5, 6];
const SIZES = [8, 9, 10, 10.5, 11, 12, 14, 16, 18, 20, 22, 24, 26, 28, 36, 48, 72];
const CELL_ALIGNS: [string, string][] = [
  ["topLeft", "Top left"],
  ["topCenter", "Top"],
  ["topRight", "Top right"],
  ["centerLeft", "Left"],
  ["center", "Center"],
  ["centerRight", "Right"],
  ["bottomLeft", "Bottom left"],
  ["bottomCenter", "Bottom"],
  ["bottomRight", "Bottom right"],
];

const visible = (l: Line | null | undefined) => !!l && l.style !== "none" && l.width > 0;
const sameLine = (a: Line | null | undefined, b: Line | null | undefined) => (a == null && b == null) || (!!a && !!b && a.style === b.style && a.width === b.width && (a.color ?? "") === (b.color ?? ""));

function region(v: unknown): Region {
  const o = obj(v);
  const b = obj(o.borders);
  const borders: Borders = {};
  for (const k of EDGE_KEYS) {
    const l = b[k] ?? (k === "insideH" ? b.between : undefined);
    if (l && typeof l === "object") {
      const x = obj(l);
      borders[k] = { style: str(x.style, "single"), width: typeof x.width === "number" ? x.width : 0.5, color: typeof x.color === "string" && x.color ? x.color : null };
    }
  }
  return { font: str(o.font), size: str(o.size), bold: bool(o.bold), italic: bool(o.italic), underline: bool(o.underline), color: str(o.color), fill: str(o.fill), borders, align: str(o.align) };
}
const emptyRegions = () => PARTS.map(() => region({}));

/** Apply the border picker's choice with `pen`: All, None, Outside and Inside set their edges; a single edge toggles. */
function pickEdges(b: Borders, edges: string, pen: Line): Borders {
  const none: Line = { style: "none", width: 0, color: null };
  const n = { ...b };
  const toggle = (e: Edge) => (n[e] = visible(n[e]) ? none : { ...pen });
  if (edges === "all") EDGE_KEYS.forEach((e) => (n[e] = { ...pen }));
  else if (edges === "none") EDGE_KEYS.forEach((e) => (n[e] = none));
  else if (edges === "outside") (["top", "bottom", "left", "right"] as Edge[]).forEach((e) => (n[e] = { ...pen }));
  else if (edges === "inside") (["insideH", "insideV"] as Edge[]).forEach((e) => (n[e] = { ...pen }));
  else toggle(edges as Edge);
  return n;
}

function edgesOn(b: Borders, edges: string): boolean {
  const on = (e: Edge) => visible(b[e]);
  switch (edges) {
    case "all": return EDGE_KEYS.every(on);
    case "none": return EDGE_KEYS.every((e) => b[e] != null && !visible(b[e]));
    case "outside": return (["top", "bottom", "left", "right"] as Edge[]).every(on);
    case "inside": return on("insideH") && on("insideV");
    default: return on(edges as Edge);
  }
}

/** The params for what changed in one part. */
function regionChanges(r: Region, b: Region): Record<string, unknown> {
  const v: Record<string, unknown> = {};
  const color = (c: string) => (c ? c : null);
  if (r.font.trim() !== b.font.trim()) v.font = r.font.trim() || null;
  const pt = parseFloat(r.size.trim().replace(",", "."));
  if (r.size.trim() !== b.size.trim() && Number.isFinite(pt) && pt > 0) v.size = pt;
  for (const k of ["bold", "italic", "underline"] as const) if (r[k] !== b[k]) v[k] = r[k];
  if (r.color !== b.color) v.color = color(r.color);
  if (r.fill !== b.fill) v.fill = color(r.fill);
  if (r.align !== b.align) v.cellAlign = r.align || null;
  const changed = EDGE_KEYS.filter((e) => !sameLine(r.borders[e], b.borders[e]))
    .map((e) => {
      const l = r.borders[e];
      if (visible(l)) return { edges: e, style: l!.style, width: l!.width, color: l!.color };
      if (l) return { edges: e, style: "none" };
      return null;
    })
    .filter(Boolean);
  if (changed.length) v.borders = changed;
  return v;
}

function styleParams(id: string | null, name: string, basedOn: string, regions: Region[], basis: Region[]): Record<string, unknown> {
  const v: Record<string, unknown> = { name: name.trim() };
  if (basedOn.trim()) v.basedOn = basedOn.trim();
  PARTS.forEach(([part], i) => {
    const ch = regionChanges(regions[i], basis[i]);
    if (Object.keys(ch).length) v[part] = ch;
  });
  if (id) v.style = id;
  return v;
}

// ── preview ─────────────────────────────────────────────────────────────

interface Look {
  headerRow: boolean;
  totalRow: boolean;
  firstColumn: boolean;
  lastColumn: boolean;
  bandedRows: boolean;
  bandedColumns: boolean;
}
function lookFor(look: Look, part: string): Look {
  const l = { ...look };
  if (part === "firstRow") l.headerRow = true;
  if (part === "lastRow") l.totalRow = true;
  if (part === "firstCol") l.firstColumn = true;
  if (part === "lastCol") l.lastColumn = true;
  if (part.startsWith("band") && part.endsWith("Horz")) l.bandedRows = true;
  if (part.startsWith("band") && part.endsWith("Vert")) l.bandedColumns = true;
  if (part === "nwCell") (l.headerRow = true), (l.firstColumn = true);
  if (part === "neCell") (l.headerRow = true), (l.lastColumn = true);
  if (part === "swCell") (l.totalRow = true), (l.firstColumn = true);
  if (part === "seCell") (l.totalRow = true), (l.lastColumn = true);
  return l;
}

const TEXT = [
  ["", "Mon", "Tue", "Wed", "Sum"],
  ["North", "4", "7", "2", "13"],
  ["South", "6", "1", "5", "12"],
  ["West", "3", "8", "4", "15"],
  ["Total", "13", "16", "11", "40"],
];

/** Parts that apply to a cell, lowest first (Word's order: whole table, bands, columns, rows, corners). */
function partsOf(look: Look, r: number, c: number, rows: number, cols: number): string[] {
  const first = look.headerRow && r === 0;
  const last = look.totalRow && r === rows - 1;
  const fc = look.firstColumn && c === 0;
  const lc = look.lastColumn && c === cols - 1;
  const out = ["wholeTable"];
  const br = r - (look.headerRow ? 1 : 0);
  const bc = c - (look.firstColumn ? 1 : 0);
  if (look.bandedColumns && !fc && !lc) out.push(bc % 2 === 0 ? "band1Vert" : "band2Vert");
  if (look.bandedRows && !first && !last) out.push(br % 2 === 0 ? "band1Horz" : "band2Horz");
  if (fc) out.push("firstCol");
  if (lc) out.push("lastCol");
  if (first) out.push("firstRow");
  if (last) out.push("lastRow");
  if (first && fc) out.push("nwCell");
  if (first && lc) out.push("neCell");
  if (last && fc) out.push("swCell");
  if (last && lc) out.push("seCell");
  return out;
}

const css = (l: Line | null | undefined) => {
  if (!visible(l)) return "none";
  const style = l!.style === "double" || l!.style === "triple" ? "double" : l!.style === "dotted" ? "dotted" : l!.style === "dashed" || l!.style === "dotDash" ? "dashed" : "solid";
  const w = Math.max(1, Math.min(4, l!.width * 1.3));
  // Document content keeps its own colours (automatic = black).
  return `${style === "double" ? Math.max(3, w) : w}px ${style} ${l!.color ? "#" + l!.color.replace(/^#/, "") : "black"}`;
};

export function TableStylePreview({ regions, look }: { regions: Region[]; look: Look }) {
  const rows = TEXT.length;
  const cols = TEXT[0].length;
  const whole = regions[0];
  return (
    <div style={{ background: "white", padding: "10px 14px", borderRadius: 3, boxShadow: "var(--kx-shadow-card)" }}>
      <table style={{ width: "100%", borderCollapse: "collapse", tableLayout: "fixed", fontFamily: "Calibri, Aptos, Helvetica, sans-serif", fontSize: 11 }}>
        <tbody>
          {TEXT.map((row, r) => (
            <tr key={r}>
              {row.map((t, c) => {
                let fill = "";
                let bold = false;
                let italic = false;
                let underline = false;
                let color = "";
                let font = "";
                let align = "";
                const b: Borders = {
                  top: r === 0 ? whole.borders.top : whole.borders.insideH,
                  bottom: r === rows - 1 ? whole.borders.bottom : whole.borders.insideH,
                  left: c === 0 ? whole.borders.left : whole.borders.insideV,
                  right: c === cols - 1 ? whole.borders.right : whole.borders.insideV,
                };
                for (const part of partsOf(look, r, c, rows, cols)) {
                  const i = PARTS.findIndex(([p]) => p === part);
                  const f = regions[i];
                  if (!f) continue;
                  fill = f.fill || fill;
                  bold = f.bold;
                  italic = f.italic;
                  underline = f.underline;
                  color = f.color || color;
                  font = f.font || font;
                  align = f.align || align;
                  if (part !== "wholeTable") {
                    const rowPart = part === "firstRow" || part === "lastRow" || part.endsWith("Horz");
                    const colPart = part === "firstCol" || part === "lastCol" || part.endsWith("Vert");
                    const rb = f.borders;
                    const over: Borders = {
                      top: colPart && r > 0 ? rb.insideH : rb.top,
                      bottom: colPart && r < rows - 1 ? rb.insideH : rb.bottom,
                      left: rowPart && c > 0 ? rb.insideV : rb.left,
                      right: rowPart && c < cols - 1 ? rb.insideV : rb.right,
                    };
                    for (const e of ["top", "bottom", "left", "right"] as Edge[]) if (over[e] != null) b[e] = over[e];
                  }
                }
                const [v, h] = align ? [align.startsWith("bottom") ? "bottom" : align.startsWith("center") ? "middle" : "top", /Center$|^center$/.test(align) ? "center" : /Right$/.test(align) ? "right" : "left"] : ["top", "left"];
                return (
                  <td
                    key={c}
                    style={{
                      height: 18,
                      padding: "1px 4px",
                      background: fill ? `#${fill.replace(/^#/, "")}` : undefined,
                      color: color ? `#${color.replace(/^#/, "")}` : "black",
                      fontWeight: bold ? 700 : 400,
                      fontStyle: italic ? "italic" : undefined,
                      textDecoration: underline ? "underline" : undefined,
                      fontFamily: font || undefined,
                      textAlign: h as "left",
                      verticalAlign: v,
                      borderTop: css(b.top),
                      borderBottom: css(b.bottom),
                      borderLeft: css(b.left),
                      borderRight: css(b.right),
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                    }}
                  >
                    {t}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ── colour field ────────────────────────────────────────────────────────

/** A colour as hex without `#` ("" = none/automatic). Document colours, so shown as they are. */
export function ColorField({ value, onChange, empty = "No Color" }: { value: string; onChange: (hex: string) => void; empty?: string }) {
  return (
    <span className="kdxb-inline" style={{ gap: 4, flexWrap: "nowrap" }}>
      <input
        type="color"
        aria-label="Color"
        value={value ? `#${value.replace(/^#/, "")}` : "#000000"}
        onChange={(e) => onChange(e.target.value.slice(1).toUpperCase())}
        style={{ width: 28, height: 22, padding: 0, border: 0, background: "transparent", opacity: value ? 1 : 0.5 }}
      />
      <Btn size="small" variant="ghost" disabled={!value} onClick={() => onChange("")}>
        {empty}
      </Btn>
    </span>
  );
}

// ── the dialog ──────────────────────────────────────────────────────────

interface StyleInfo {
  id: string;
  name: string;
  basedOn: string;
  regions: Region[];
  /** The host sent the regions itself. */
  sent?: boolean;
}

async function loadStyles(editor: EditorController) {
  const v = obj(await query(editor, "tableStyles"));
  const styles: StyleInfo[] = arr(v.styles).map((s) => {
    const o = obj(s);
    const rs = arr(o.regions).map(region);
    return { id: str(o.id), name: str(o.name, str(o.id)), basedOn: str(o.basedOn), regions: rs.length === PARTS.length ? rs : emptyRegions(), sent: rs.length === PARTS.length };
  });
  // A host that sends no regions: resolve each style's parts from the raw styles (`styles.get`).
  const cache = new Map<string, Record<string, unknown>>();
  for (const st of styles) {
    if (st.sent) continue;
    try {
      const rs = await tableRegions(editor, st.id, cache);
      if (rs.length === PARTS.length) st.regions = rs;
    } catch {
      /* keep the empty regions */
    }
  }
  const l = obj(v.look);
  const look: Look = { headerRow: bool(l.headerRow, true), totalRow: bool(l.totalRow), firstColumn: bool(l.firstColumn, true), lastColumn: bool(l.lastColumn), bandedRows: bool(l.bandedRows, true), bandedColumns: bool(l.bandedColumns) };
  const fonts = await editor.client.run("query.fonts", {}).then((f) => f.map((x) => x.family), () => [] as string[]);
  return { current: typeof v.current === "string" ? v.current : null, look, styles, fonts };
}

function tableStyle(modify: boolean): DialogComponent {
  return ({ editor, props, close }) => {
    const data = useAsync(() => loadStyles(editor), []);
    const title = modify ? "Modify Table Style" : "New Table Style";
    if (data.loading) return <Sheet title={title} size="lg" onCancel={close}><div className="kdxb-loading">Loading…</div></Sheet>;
    const d = data.data;
    if (!d || (modify && !d.styles.some((s) => s.id === d.current)))
      return <Sheet title={title} onCancel={close} error={data.error ?? "Put the cursor in a table that has a style first."}>{null}</Sheet>;
    const partParam = str(props?.part);
    const part = Math.max(0, PARTS.findIndex(([p]) => p === (PART_ALIASES[partParam] ?? partParam)));
    return <TableStyleForm editor={editor} close={close} modify={modify} data={d} initialPart={part} />;
  };
}

function TableStyleForm({ editor, close, modify, data, initialPart }: { editor: EditorController; close: () => void; modify: boolean; data: Awaited<ReturnType<typeof loadStyles>>; initialPart: number }) {
  const init = useMemo(() => {
    if (modify) {
      const st = data.styles.find((s) => s.id === data.current)!;
      return { id: st.id, name: st.name, basedOn: st.basedOn, regions: st.regions };
    }
    const basedOn = data.current ?? (data.styles.find((s) => s.id === "TableGrid") ? "TableGrid" : data.styles[0]?.id ?? "");
    const names = new Set(data.styles.map((s) => s.name.toLowerCase()));
    let n = 1;
    while (names.has(`table style ${n}`.toLowerCase()) && n < 1000) n++;
    return { id: null as string | null, name: `Table Style ${n}`, basedOn, regions: data.styles.find((s) => s.id === basedOn)?.regions ?? emptyRegions() };
  }, [data, modify]);
  const [name, setName] = useState(init.name);
  const [basedOn, setBasedOn] = useState(init.basedOn);
  const [regions, setRegions] = useState<Region[]>(init.regions);
  const [basis, setBasis] = useState<Region[]>(init.regions);
  const [part, setPart] = useState(initialPart);
  const [pen, setPen] = useState<Line>({ style: "single", width: 0.5, color: null });
  const { run, error } = useRun(editor, close);
  const r = regions[part];
  const setR = (patch: Partial<Region>) => setRegions((rs) => rs.map((x, i) => (i === part ? { ...x, ...patch } : x)));
  const bases = data.styles.filter((s) => s.id !== init.id);
  const alignLabel = CELL_ALIGNS.find(([n]) => n === r.align)?.[1] ?? "Auto";
  const look = lookFor(data.look, PARTS[part][0]);

  return (
    <Sheet
      title={modify ? "Modify Table Style" : "New Table Style"}
      size="lg"
      onCancel={close}
      acceptDisabled={!name.trim()}
      onAccept={() => run(modify ? "table.modifyStyle" : "table.newStyle", styleParams(init.id, name, basedOn, regions, basis))}
      error={error}
    >
      <Section title="Properties">
        <Row label="Name">
          <TextField value={name} onChange={setName} style={{ maxWidth: 280 }} />
        </Row>
        <Row label="Style based on">
          <Choice
            value={basedOn}
            options={[...(bases.some((b) => b.id === basedOn) ? [] : [{ value: basedOn, label: basedOn || "(none)" }]), ...bases.map((b) => ({ value: b.id, label: b.name }))]}
            onChange={(id) => {
              setBasedOn(id);
              if (!modify) {
                const rs = data.styles.find((s) => s.id === id)?.regions ?? emptyRegions();
                setRegions(rs);
                setBasis(rs);
              }
            }}
          />
        </Row>
        <Row label="Apply formatting to">
          <Choice value={part} options={PARTS.map(([, label], i) => ({ value: i, label }))} onChange={setPart} />
        </Row>
      </Section>
      <Section title="Formatting">
        <Row label="Font">
          <input className="kdxb-input" list="kdxb-tstyle-fonts" value={r.font} placeholder="(inherited)" onChange={(e) => setR({ font: e.target.value })} style={{ width: 170 }} />
          <datalist id="kdxb-tstyle-fonts">{data.fonts.map((f) => <option key={f} value={f} />)}</datalist>
          <input className="kdxb-input" list="kdxb-tstyle-sizes" value={r.size} aria-label="Size" onChange={(e) => setR({ size: e.target.value })} style={{ width: 52, textAlign: "right" }} />
          <datalist id="kdxb-tstyle-sizes">{SIZES.map((s) => <option key={s} value={s} />)}</datalist>
          <span className="kdxb-seg" role="group">
            <button type="button" aria-pressed={r.bold} title="Bold" onClick={() => setR({ bold: !r.bold })} style={{ fontWeight: 700 }}>B</button>
            <button type="button" aria-pressed={r.italic} title="Italic" onClick={() => setR({ italic: !r.italic })} style={{ fontStyle: "italic", fontFamily: "var(--kx-font-serif)" }}>I</button>
            <button type="button" aria-pressed={r.underline} title="Underline" onClick={() => setR({ underline: !r.underline })} style={{ textDecoration: "underline" }}>U</button>
          </span>
        </Row>
        <Row label="Font color">
          <ColorField value={r.color} onChange={(color) => setR({ color })} empty="Automatic" />
        </Row>
        <Row label="Fill color">
          <ColorField value={r.fill} onChange={(fill) => setR({ fill })} />
        </Row>
        <Row label="Border line">
          <Choice value={pen.style} options={LINE_STYLES.map(([value, label]) => ({ value, label }))} onChange={(style) => setPen((p) => ({ ...p, style }))} />
          <Choice value={pen.width} options={WIDTHS.map((w) => ({ value: w, label: `${w} pt` }))} onChange={(width) => setPen((p) => ({ ...p, width }))} />
          <ColorField value={pen.color ?? ""} onChange={(c) => setPen((p) => ({ ...p, color: c || null }))} empty="Auto" />
        </Row>
        <Row label="Borders">
          <span style={{ display: "grid", gridTemplateColumns: "repeat(5, auto)", gap: 3 }}>
            {EDGES.map(([edges, label]) => (
              <button key={edges} type="button" className="kdxb-btn" data-size="small" title={label} aria-label={label} aria-pressed={edgesOn(r.borders, edges)} style={edgesOn(r.borders, edges) ? { background: "var(--kx-accent-soft)" } : undefined} onClick={() => setR({ borders: pickEdges(r.borders, edges, pen) })}>
                <EdgeGlyph edges={edges} />
              </button>
            ))}
          </span>
        </Row>
        <Row label="Alignment" hint={alignLabel}>
          <span style={{ display: "grid", gridTemplateColumns: "repeat(3, 22px)", gap: 2 }}>
            {CELL_ALIGNS.map(([n, label]) => (
              <button key={n} type="button" title={label} aria-label={label} aria-pressed={r.align === n} onClick={() => setR({ align: r.align === n ? "" : n })} style={{ width: 22, height: 18, border: 0, borderRadius: 4, background: r.align === n ? "var(--kx-accent)" : "var(--kx-fill-2)", cursor: "default" }} />
            ))}
          </span>
        </Row>
      </Section>
      <Section title="Preview" pad>
        <TableStylePreview regions={regions} look={look} />
      </Section>
    </Sheet>
  );
}

/** A square showing which edges a border choice draws (drawn edges solid, the others faint). */
function EdgeGlyph({ edges }: { edges: string }) {
  const segs: [Edge, number, number, number, number][] = [
    ["top", 2, 2, 14, 2],
    ["bottom", 2, 14, 14, 14],
    ["left", 2, 2, 2, 14],
    ["right", 14, 2, 14, 14],
    ["insideH", 2, 8, 14, 8],
    ["insideV", 8, 2, 8, 14],
  ];
  const on = (e: Edge) => edges === "all" || (edges === "outside" && ["top", "bottom", "left", "right"].includes(e)) || (edges === "inside" && (e === "insideH" || e === "insideV")) || edges === e;
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      {segs.map(([e, x1, y1, x2, y2]) => (
        <line key={e} x1={x1} y1={y1} x2={x2} y2={y2} stroke="currentColor" strokeWidth={on(e) ? 1.5 : 1} strokeDasharray={on(e) ? undefined : "1 1.5"} opacity={on(e) ? 1 : 0.35} />
      ))}
    </svg>
  );
}

dialog("newTableStyle", tableStyle(false), { "table.newStyle": (p) => p == null || (p as Record<string, unknown>).name == null });
dialog("modifyTableStyle", tableStyle(true), { "table.modifyStyle": (p) => p == null || Object.keys(p as object).filter((k) => k !== "style" && k !== "part").length === 0 });
