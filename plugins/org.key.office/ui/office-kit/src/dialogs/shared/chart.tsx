// Insert Chart, Change Chart Type and Edit Data, every editor's. The type picker shows each type's
// sample in the theme's accents; the data sheet edits the selected chart's categories and a column
// of values per series. Which types exist, the selected chart, the accents and what OK runs come
// from the editor's binding.
import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import type { DialogComponent, EditorController, EditorRegistry } from "../../state/editor";
import { Button, errorText, Note, Sheet } from "../index";
import "./insert.css";
import { InlineIcon as Icon } from "../../icons";

const MAX_SERIES = 255;
const MAX_POINTS = 4000;

/** The family a type's sample is drawn as (Word's `columnStacked` and PowerPoint's `stackedColumn` alike). */
export function sampleKind(type: string): string {
  const t = type.toLowerCase().replace(/[-_ ]/g, "");
  const table: Record<string, string> = {
    column: "column", clusteredcolumn: "column", columnstacked: "columnStacked", stackedcolumn: "columnStacked", percentcolumn: "columnPercent", columnpercent: "columnPercent",
    bar: "bar", clusteredbar: "bar", barstacked: "barStacked", stackedbar: "barStacked", percentbar: "barPercent", barpercent: "barPercent",
    line: "line", linemarkers: "lineMarkers", linewithmarkers: "lineMarkers", stackedline: "line",
    area: "area", stackedarea: "area", pie: "pie", doughnut: "doughnut", donut: "doughnut", scatter: "scatter", xy: "scatter", bubble: "bubble",
    radar: "radar", filledradar: "filledRadar", waterfall: "waterfall", funnel: "funnel", histogram: "histogram", pareto: "pareto",
    boxwhisker: "boxWhisker", box: "boxWhisker", treemap: "treemap", sunburst: "sunburst", stock: "stock", surface: "area", combo: "combo",
  };
  return table[t] ?? t;
}

/** A sample of a chart type, drawn as the egui picker's `chart_primitives` (colours are the theme's accents). */
export function ChartSample({ type, colors, width = 152, height = 120 }: { type: string; colors: string[]; width?: number; height?: number }) {
  const inset = Math.min(width, height) * 0.12;
  const w = width - 2 * inset;
  const h = height - 2 * inset;
  const at = (x: number, y: number): [number, number] => [inset + x * w, inset + y * h];
  const data = [
    [0.45, 0.6, 0.5, 0.8],
    [0.3, 0.4, 0.65, 0.5],
    [0.2, 0.3, 0.35, 0.6],
  ];
  const col = colors.slice(0, 3);
  const out: ReactNode[] = [];
  const axis = (a: [number, number], b: [number, number], k: string) => <line key={k} x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} className="kdx-chart-axis" />;
  const rect = (x0: number, y0: number, x1: number, y1: number, c: string, k: string) => {
    const [ax, ay] = at(x0, y0);
    const [bx, by] = at(x1, y1);
    return <rect key={k} x={Math.min(ax, bx)} y={Math.min(ay, by)} width={Math.abs(bx - ax)} height={Math.abs(by - ay)} fill={c} />;
  };
  const kind = sampleKind(type);
  const [cx, cy] = at(0.5, 0.5);
  const radius = Math.min(w, h) / 2;
  if (["column", "columnStacked", "bar", "barStacked", "columnPercent", "barPercent"].includes(kind)) {
    const stacked = kind.endsWith("Stacked") || kind.endsWith("Percent");
    const percent = kind.endsWith("Percent");
    const horizontal = kind.startsWith("bar");
    for (let i = 0; i < 3; i++) {
      const band = i / 3;
      let base = 0;
      const total = col.reduce((s, _, j) => s + (data[j]?.[i] ?? 0.5), 0);
      col.forEach((c, j) => {
        const v = percent ? (data[j]?.[i] ?? 0.5) / total : (data[j]?.[i] ?? 0.5) * (stacked ? 0.4 : 1);
        const [a0, a1] = stacked ? [band + 0.06, band + 0.27] : [band + 0.04 + j * 0.085, band + 0.04 + (j + 1) * 0.085];
        out.push(horizontal ? rect(base, 1 - a1, base + v, 1 - a0, c, `${i}${j}`) : rect(a0, 1 - base - v, a1, 1 - base, c, `${i}${j}`));
        if (stacked) base += v;
      });
    }
    out.push(horizontal ? axis(at(0, 0), at(0, 1), "ax") : axis(at(0, 1), at(1, 1), "ax"));
  } else if (kind === "line" || kind === "area" || kind === "lineMarkers") {
    col.slice(0, 2).forEach((c, j) => {
      const pts = data[j].map((v, i) => at(i / 3, 1 - v));
      if (kind === "area") {
        const floor = inset + h;
        const d = `M${pts[0][0]},${floor} ` + pts.map(([x, y]) => `L${x},${y}`).join(" ") + ` L${pts[pts.length - 1][0]},${floor} Z`;
        out.push(<path key={j} d={d} fill={c} />);
      } else {
        out.push(<polyline key={j} points={pts.map((p) => p.join(",")).join(" ")} fill="none" stroke={c} strokeWidth={2.5} strokeLinejoin="round" />);
        if (kind === "lineMarkers") pts.forEach(([x, y], i) => out.push(<circle key={`m${j}${i}`} cx={x} cy={y} r={3} fill={c} />));
      }
    });
    out.push(axis(at(0, 1), at(1, 1), "ax"));
  } else if (kind === "pie" || kind === "doughnut" || kind === "sunburst") {
    const rings = kind === "sunburst" ? [[radius * 0.3, radius * 0.62], [radius * 0.66, radius]] : [[kind === "doughnut" ? radius * 0.5 : 0, radius]];
    rings.forEach(([inner, r], ring) => {
      let a = -Math.PI / 2;
      const shares = ring === 0 ? [0.42, 0.33, 0.25] : [0.22, 0.2, 0.18, 0.15, 0.25];
      shares.forEach((share, k) => {
        const b = a + share * Math.PI * 2;
        const large = b - a > Math.PI ? 1 : 0;
        const p = (rad: number, ang: number) => `${cx + rad * Math.cos(ang)},${cy + rad * Math.sin(ang)}`;
        const d = inner
          ? `M${p(r, a)} A${r},${r} 0 ${large} 1 ${p(r, b)} L${p(inner, b)} A${inner},${inner} 0 ${large} 0 ${p(inner, a)} Z`
          : `M${cx},${cy} L${p(r, a)} A${r},${r} 0 ${large} 1 ${p(r, b)} Z`;
        out.push(<path key={`${ring}${k}`} d={d} fill={col[ring === 0 ? k : Math.floor(k / 2)] ?? col[0]} opacity={ring === 0 ? undefined : 0.75} />);
        a = b;
      });
    });
  } else if (kind === "scatter" || kind === "bubble") {
    col.slice(0, 2).forEach((c, j) => {
      for (let i = 0; i < 5; i++) {
        const x = 0.08 + i * 0.2;
        const y = 0.85 - i * 0.15 - j * 0.2 + (i % 2 === 0 ? 0.05 : -0.05);
        const [px, py] = at(x, Math.min(0.95, Math.max(0.05, y)));
        out.push(<circle key={`${j}${i}`} cx={px} cy={py} r={kind === "bubble" ? 3 + ((i * 3 + j * 2) % 5) * 1.6 : 3} fill={c} fillOpacity={kind === "bubble" ? 0.7 : undefined} />);
      }
    });
    out.push(axis(at(0, 1), at(1, 1), "x"), axis(at(0, 0), at(0, 1), "y"));
  } else if (kind === "radar" || kind === "filledRadar") {
    const spoke = (k: number, f: number) => [cx + Math.cos(-Math.PI / 2 + (k * Math.PI * 2) / 5) * radius * f, cy + Math.sin(-Math.PI / 2 + (k * Math.PI * 2) / 5) * radius * f];
    for (let k = 0; k < 5; k++) out.push(axis([cx, cy], spoke(k, 1) as [number, number], `s${k}`));
    col.slice(0, 2).forEach((c, j) => {
      const pts = [0, 1, 2, 3, 4].map((k) => spoke(k, [0.8, 0.55, 0.7, 0.45, 0.9][(k + j * 2) % 5]).join(",")).join(" ");
      out.push(<polygon key={`r${j}`} points={pts} fill={kind === "filledRadar" ? c : "none"} fillOpacity={0.6} stroke={c} strokeWidth={2} />);
    });
  } else if (kind === "waterfall") {
    const steps = [0.5, 0.2, -0.15, 0.25, -0.1];
    let level = 0;
    steps.forEach((s, i) => {
      const x = 0.04 + i * 0.19;
      const from = level;
      level += s;
      out.push(rect(x, 1 - Math.max(from, level), x + 0.15, 1 - Math.min(from, level), col[s >= 0 ? 0 : 1] ?? col[0], `w${i}`));
    });
    out.push(axis(at(0, 1), at(1, 1), "ax"));
  } else if (kind === "funnel") {
    [0.9, 0.7, 0.5, 0.32].forEach((f, i) => out.push(rect(0.5 - f / 2, 0.05 + i * 0.24, 0.5 + f / 2, 0.24 + i * 0.24, col[0], `f${i}`)));
  } else if (kind === "histogram" || kind === "pareto") {
    const bars = [0.85, 0.6, 0.42, 0.25, 0.12];
    bars.forEach((v, i) => out.push(rect(i * 0.2, 1 - v, i * 0.2 + 0.19, 1, col[0], `h${i}`)));
    if (kind === "pareto") {
      let sum = 0;
      const total = bars.reduce((a, b) => a + b, 0);
      const pts = bars.map((v, i) => ((sum += v), at(i * 0.2 + 0.1, 1 - sum / total)));
      out.push(<polyline key="p" points={pts.map((p) => p.join(",")).join(" ")} fill="none" stroke={col[1] ?? col[0]} strokeWidth={2.5} strokeLinejoin="round" />);
    }
    out.push(axis(at(0, 1), at(1, 1), "ax"));
  } else if (kind === "boxWhisker" || kind === "stock") {
    [
      [0.2, 0.35, 0.55, 0.8],
      [0.1, 0.3, 0.45, 0.7],
      [0.25, 0.45, 0.6, 0.9],
    ].forEach(([lo, q1, q3, hi], i) => {
      const x = 0.15 + i * 0.3;
      out.push(axis(at(x + 0.08, 1 - hi), at(x + 0.08, 1 - lo), `l${i}`));
      out.push(rect(x, 1 - q3, x + 0.16, 1 - q1, col[i] ?? col[0], `b${i}`));
    });
    out.push(axis(at(0, 1), at(1, 1), "ax"));
  } else if (kind === "treemap") {
    out.push(rect(0, 0, 0.55, 1, col[0], "t0"), rect(0.57, 0, 1, 0.55, col[1] ?? col[0], "t1"), rect(0.57, 0.57, 0.78, 1, col[2] ?? col[0], "t2"), rect(0.8, 0.57, 1, 1, col[1] ?? col[0], "t3"));
  } else if (kind === "combo") {
    for (let i = 0; i < 4; i++) out.push(rect(0.04 + i * 0.25, 1 - data[0][i], 0.2 + i * 0.25, 1, col[0], `c${i}`));
    const pts = data[1].map((v, i) => at(0.12 + i * 0.25, 1 - v));
    out.push(<polyline key="l" points={pts.map((p) => p.join(",")).join(" ")} fill="none" stroke={col[1] ?? col[0]} strokeWidth={2.5} strokeLinejoin="round" />);
    out.push(axis(at(0, 1), at(1, 1), "ax"));
  }
  return (
    <svg className="kdx-chart-sample" width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      {out}
    </svg>
  );
}

/** A chart's type and data. */
export interface ChartData {
  /** The chart's shape id, where the editor has one. */
  id?: number;
  type: string;
  categories: string[];
  series: { name: string; values: (number | null)[] }[];
}

/** The data sheet's cells. */
export interface DataForm {
  categories: string[];
  names: string[];
  /** Row per category, a cell per series. */
  cells: string[][];
}

/** The sheet as categories and series; throws on a cell that isn't a number. */
export function parseDataForm(f: DataForm): { categories: string[]; series: { name: string; values: (number | null)[] }[] } {
  const series = f.names.map((name, j) => ({
    name,
    values: f.cells.map((row, i) => {
      const t = (row[j] ?? "").trim();
      if (!t) return null;
      const plain = /^0x/i.test(t) ? NaN : Number(t);
      const v = Number.isFinite(plain) ? plain : Number(t.replace(",", "."));
      if (!Number.isFinite(v)) {
        const at = f.categories[i] || String(i + 1);
        throw new Error(`“${t}” (${at}, ${name}) isn't a number.`);
      }
      return v;
    }),
  }));
  return { categories: f.categories, series };
}

/** A chart's data as the sheet's cells. */
export function dataForm(c: ChartData): DataForm {
  const points = Math.max(c.categories.length, ...c.series.map((s) => s.values.length));
  return {
    categories: Array.from({ length: points }, (_, i) => c.categories[i] ?? ""),
    names: c.series.map((s) => s.name),
    cells: Array.from({ length: points }, (_, i) => c.series.map((s) => (s.values[i] === null || s.values[i] === undefined ? "" : String(s.values[i])))),
  };
}

/** What an editor's chart dialogs can do. */
export interface ChartBinding {
  /** `[type, label]`, in the picker's order. */
  types: [string, string][];
  /** The type picked at first in Insert Chart. */
  defaultType?: string;
  /** The theme's accent colours 1–6 (`#RRGGBB`). */
  accents: (editor: EditorController) => Promise<string[]>;
  /** The selected chart, or null. */
  selected: (editor: EditorController) => Promise<ChartData | null>;
  /** The selected chart's type known at once (a command state), or null. */
  currentType?: (editor: EditorController) => string | null;
  /** Whether a chart is selected, known at once (false: Change Chart Type says to select one). */
  hasChart?: (editor: EditorController) => boolean;
  insert: (editor: EditorController, type: string) => Promise<void>;
  changeType: (editor: EditorController, type: string) => Promise<void>;
  setData: (editor: EditorController, data: { categories: string[]; series: { name: string; values: (number | null)[] }[] }, chart: ChartData) => Promise<void>;
  /** The note over the data sheet. */
  dataNote?: string;
}

/** The theme's accents (Office's until the binding answers). */
export const OFFICE_ACCENTS = ["#4472C4", "#ED7D31", "#A5A5A5", "#FFC000", "#5B9BD5", "#70AD47"];
export function useBindingAccents(editor: EditorController, load: (editor: EditorController) => Promise<string[]>): string[] {
  const [accents, setAccents] = useState(OFFICE_ACCENTS);
  useEffect(() => {
    let live = true;
    load(editor).then(
      (a) => live && a.length >= 6 && setAccents(a),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [editor, load]);
  return accents;
}

export function ChartTypeBody({ editor, close, change, binding }: { editor: EditorController; close: () => void; change: boolean; binding: ChartBinding }) {
  const accents = useBindingAccents(editor, binding.accents);
  const [type, setType] = useState(binding.defaultType ?? binding.types[0]?.[0] ?? "column");
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    if (!change) return;
    const fromState = binding.currentType?.(editor) ?? null;
    if (fromState !== null) setType(fromState);
    void binding.selected(editor).then((c) => {
      if (c) setType(c.type);
      else if (fromState === null && binding.hasChart?.(editor) === false) setMissing(true);
    });
  }, [editor, change, binding]);
  const ok = async (t = type) => {
    await (change ? binding.changeType(editor, t) : binding.insert(editor, t));
    close();
  };
  return (
    <Sheet title={change ? "Change Chart Type" : "Insert Chart"} width={600} onOk={() => ok()} okDisabled={missing} close={close} name={change ? "changeChartType" : "insertChart"}>
      {missing && <Note tone="warning">Select a chart first.</Note>}
      <div className="kdx-choices kdx-choices-3" role="listbox" aria-label="Chart types" style={{ marginTop: 12 }}>
        {binding.types.map(([id, label]) => (
          <button key={id} type="button" role="option" className="kdx-choice" aria-selected={id === type} aria-pressed={id === type} onClick={() => setType(id)} onDoubleClick={() => void ok(id)}>
            <ChartSample type={id} colors={accents} />
            {label}
          </button>
        ))}
      </div>
    </Sheet>
  );
}

export function ChartDataBody({ editor, close, binding }: { editor: EditorController; close: () => void; binding: ChartBinding }) {
  const [chart, setChart] = useState<ChartData | null>(null);
  const [f, setF] = useState<DataForm | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void binding.selected(editor).then((c) => {
      if (!c) return setError("Select a chart to edit its data.");
      setChart(c);
      setF(dataForm(c));
    });
  }, [editor, binding]);
  let problem: string | null = null;
  if (f)
    try {
      parseDataForm(f);
    } catch (e) {
      problem = errorText(e);
    }
  const update = (fn: (d: DataForm) => void) =>
    setF((d) => {
      if (!d) return d;
      const next = { categories: [...d.categories], names: [...d.names], cells: d.cells.map((r) => [...r]) };
      fn(next);
      return next;
    });
  return (
    <Sheet
      title="Edit Data"
      width={680}
      presentation="window"
      onOk={async () => {
        if (!f || !chart) return;
        await binding.setData(editor, parseDataForm(f), chart);
        close();
      }}
      okDisabled={!f || !!problem}
      close={close}
      error={error}
      name="chartData"
      footerStart={
        f && (
          <>
            <Button
              disabled={f.categories.length >= MAX_POINTS}
              onClick={() =>
                update((d) => {
                  d.categories.push(`Category ${d.categories.length + 1}`);
                  d.cells.push(d.names.map(() => ""));
                })
              }
            >
              Add Row
            </Button>
            <Button
              disabled={f.names.length >= MAX_SERIES}
              onClick={() =>
                update((d) => {
                  d.names.push(`Series ${d.names.length + 1}`);
                  d.cells.forEach((r) => r.push(""));
                })
              }
            >
              Add Series
            </Button>
          </>
        )
      }
    >
      <Note>{binding.dataNote ?? "Type the categories down the side and a column of values per series."}</Note>
      {f && (
        <div className="kdx-sheet-table" style={{ marginTop: 10 }}>
          <table>
            <thead>
              <tr>
                <th>Categories</th>
                {f.names.map((n, j) => (
                  <th key={j}>
                    <span className="kdx-inline" style={{ flexWrap: "nowrap", gap: 4 }}>
                      <input className="kdx-textbox" value={n} placeholder="Series name" aria-label="Series name" onChange={(e) => update((d) => void (d.names[j] = e.target.value))} />
                      <button type="button" className="kdx-icon-button" aria-label="Remove series" disabled={f.names.length < 2} onClick={() => update((d) => (d.names.splice(j, 1), d.cells.forEach((r) => r.splice(j, 1))))}>
                        <Icon name="close" size={12} />
                      </button>
                    </span>
                  </th>
                ))}
                <th />
              </tr>
            </thead>
            <tbody>
              {f.categories.map((cat, i) => (
                <tr key={i}>
                  <td>
                    <input className="kdx-textbox" value={cat} aria-label="Category" onChange={(e) => update((d) => void (d.categories[i] = e.target.value))} />
                  </td>
                  {f.names.map((_, j) => (
                    <td key={j}>
                      <input className="kdx-textbox kdx-num" inputMode="decimal" value={f.cells[i]?.[j] ?? ""} aria-label="Value" onChange={(e) => update((d) => void (d.cells[i][j] = e.target.value))} />
                    </td>
                  ))}
                  <td>
                    <button type="button" className="kdx-icon-button" aria-label="Remove row" disabled={f.categories.length < 2} onClick={() => update((d) => (d.categories.splice(i, 1), d.cells.splice(i, 1)))}>
                      <Icon name="close" size={12} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {problem && <Note tone="error">{problem}</Note>}
    </Sheet>
  );
}

/** Registers Insert Chart (`insertId`), Change Chart Type (`changeId`) and Edit Data (`dataId`). */
export function registerChartDialogs(registry: EditorRegistry, ids: { insert: string; change: string; data: string }, binding: ChartBinding): void {
  const Insert: DialogComponent = ({ editor, close }) => <ChartTypeBody editor={editor} close={close} change={false} binding={binding} />;
  const Change: DialogComponent = ({ editor, close }) => <ChartTypeBody editor={editor} close={close} change binding={binding} />;
  const Data: DialogComponent = ({ editor, close }) => <ChartDataBody editor={editor} close={close} binding={binding} />;
  registry.registerDialog(ids.insert, Insert);
  registry.registerDialog(ids.change, Change);
  registry.registerDialog(ids.data, Data);
}
