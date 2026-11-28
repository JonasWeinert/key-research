// Insert › Chart (`insertChart`), Chart Design › Change Chart Type (`changeChartType`) and Edit
// Data (`chartData`). The type picker runs `insert.chart {type}` or `chart.type {type}`; the data
// sheet runs `chart.editData {data: {categories, series: [{name, values}]}}`.
import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import { registerDialog, type DialogComponent, type EditorController } from "../../state/editor";
import { arr, Button, errorText, Note, obj, query, Sheet, str } from "../shared";
import { useAccents } from "./insert-util";

export const CHART_TYPES: [string, string][] = [
  ["column", "Clustered Column"],
  ["columnStacked", "Stacked Column"],
  ["bar", "Clustered Bar"],
  ["barStacked", "Stacked Bar"],
  ["line", "Line"],
  ["area", "Area"],
  ["pie", "Pie"],
  ["doughnut", "Doughnut"],
  ["scatter", "Scatter"],
];
const MAX_SERIES = 255;
const MAX_POINTS = 4000;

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
  if (["column", "columnStacked", "bar", "barStacked"].includes(type)) {
    const stacked = type.endsWith("Stacked");
    const horizontal = type.startsWith("bar");
    for (let i = 0; i < 3; i++) {
      const band = i / 3;
      let base = 0;
      col.forEach((c, j) => {
        const v = (data[j]?.[i] ?? 0.5) * (stacked ? 0.4 : 1);
        const [a0, a1] = stacked ? [band + 0.06, band + 0.27] : [band + 0.04 + j * 0.085, band + 0.04 + (j + 1) * 0.085];
        out.push(horizontal ? rect(base, 1 - a1, base + v, 1 - a0, c, `${i}${j}`) : rect(a0, 1 - base - v, a1, 1 - base, c, `${i}${j}`));
        if (stacked) base += v;
      });
    }
    out.push(horizontal ? axis(at(0, 0), at(0, 1), "ax") : axis(at(0, 1), at(1, 1), "ax"));
  } else if (type === "line" || type === "area") {
    col.slice(0, 2).forEach((c, j) => {
      const pts = data[j].map((v, i) => at(i / 3, 1 - v));
      if (type === "area") {
        const floor = inset + h;
        const d = `M${pts[0][0]},${floor} ` + pts.map(([x, y]) => `L${x},${y}`).join(" ") + ` L${pts[pts.length - 1][0]},${floor} Z`;
        out.push(<path key={j} d={d} fill={c} />);
      } else out.push(<polyline key={j} points={pts.map((p) => p.join(",")).join(" ")} fill="none" stroke={c} strokeWidth={2.5} strokeLinejoin="round" />);
    });
    out.push(axis(at(0, 1), at(1, 1), "ax"));
  } else if (type === "pie" || type === "doughnut") {
    const [cx, cy] = at(0.5, 0.5);
    const r = Math.min(w, h) / 2;
    const inner = type === "doughnut" ? r * 0.5 : 0;
    let a = -Math.PI / 2;
    [0.42, 0.33, 0.25].forEach((share, k) => {
      const b = a + share * Math.PI * 2;
      const large = b - a > Math.PI ? 1 : 0;
      const p = (rad: number, ang: number) => `${cx + rad * Math.cos(ang)},${cy + rad * Math.sin(ang)}`;
      const d = inner
        ? `M${p(r, a)} A${r},${r} 0 ${large} 1 ${p(r, b)} L${p(inner, b)} A${inner},${inner} 0 ${large} 0 ${p(inner, a)} Z`
        : `M${cx},${cy} L${p(r, a)} A${r},${r} 0 ${large} 1 ${p(r, b)} Z`;
      out.push(<path key={k} d={d} fill={col[k] ?? col[0]} />);
      a = b;
    });
  } else if (type === "scatter") {
    col.slice(0, 2).forEach((c, j) => {
      for (let i = 0; i < 5; i++) {
        const x = 0.08 + i * 0.2;
        const y = 0.85 - i * 0.15 - j * 0.2 + (i % 2 === 0 ? 0.05 : -0.05);
        const [px, py] = at(x, Math.min(0.95, Math.max(0.05, y)));
        out.push(<circle key={`${j}${i}`} cx={px} cy={py} r={3} fill={c} />);
      }
    });
    out.push(axis(at(0, 1), at(1, 1), "x"), axis(at(0, 0), at(0, 1), "y"));
  }
  return (
    <svg className="kdx-chart-sample" width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      {out}
    </svg>
  );
}

/** The selected chart (host query `chart.get`): its type and data. */
export interface ChartData {
  type: string;
  categories: string[];
  series: { name: string; values: (number | null)[] }[];
}
export async function selectedChart(editor: EditorController): Promise<ChartData | null> {
  try {
    const c = obj(await query(editor, "chart.get"));
    if (!c.type && !c.series) return null;
    return {
      type: str(c.type, "column"),
      categories: arr(c.categories).map((x) => str(x)),
      series: arr(c.series).map((s) => {
        const o = obj(s);
        return { name: str(o.name), values: arr(o.values).map((v) => (typeof v === "number" ? v : null)) };
      }),
    };
  } catch {
    return null;
  }
}

function ChartTypeDialog({ editor, close, change }: { editor: EditorController; close: () => void; change: boolean }) {
  const accents = useAccents(editor);
  const [type, setType] = useState("column");
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    if (!change) return;
    const fromState = editor.command("chart.type").value;
    if (typeof fromState === "string") setType(fromState);
    void selectedChart(editor).then((c) => {
      if (c) setType(c.type);
      else if (typeof fromState !== "string" && editor.command("chart.type").enabled === false) setMissing(true);
    });
  }, [editor, change]);
  const ok = async (t = type) => {
    await editor.run(change ? "chart.type" : "insert.chart", { type: t });
    close();
  };
  return (
    <Sheet title={change ? "Change Chart Type" : "Insert Chart"} width={600} onOk={() => ok()} okDisabled={missing} close={close} name={change ? "changeChartType" : "insertChart"}>
      {missing && <Note tone="warning">Select a chart first.</Note>}
      <div className="kdx-choices kdx-choices-3" role="listbox" aria-label="Chart types" style={{ marginTop: 12 }}>
        {CHART_TYPES.map(([id, label]) => (
          <button key={id} type="button" role="option" className="kdx-choice" aria-selected={id === type} aria-pressed={id === type} onClick={() => setType(id)} onDoubleClick={() => void ok(id)}>
            <ChartSample type={id} colors={accents} />
            {label}
          </button>
        ))}
      </div>
    </Sheet>
  );
}

interface DataForm {
  categories: string[];
  names: string[];
  /** Row per category, a cell per series. */
  cells: string[][];
}

export function dataParams(f: DataForm): { data: { categories: string[]; series: { name: string; values: (number | null)[] }[] } } {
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
  return { data: { categories: f.categories, series } };
}

const ChartDataDialog: DialogComponent = ({ editor, close }) => {
  const [f, setF] = useState<DataForm | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void selectedChart(editor).then((c) => {
      if (!c) return setError("Select a chart to edit its data.");
      const points = Math.max(c.categories.length, ...c.series.map((s) => s.values.length));
      setF({
        categories: Array.from({ length: points }, (_, i) => c.categories[i] ?? ""),
        names: c.series.map((s) => s.name),
        cells: Array.from({ length: points }, (_, i) => c.series.map((s) => (s.values[i] === null || s.values[i] === undefined ? "" : String(s.values[i])))),
      });
    });
  }, [editor]);
  let problem: string | null = null;
  if (f)
    try {
      dataParams(f);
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
        if (!f) return;
        await editor.run("chart.editData", dataParams(f));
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
      <Note>Type the categories down the side and a column of values per series.</Note>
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
                        ×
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
                      ×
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
};

registerDialog("insertChart", ({ editor, close }) => <ChartTypeDialog editor={editor} close={close} change={false} />);
registerDialog("changeChartType", ({ editor, close }) => <ChartTypeDialog editor={editor} close={close} change />);
registerDialog("chartData", ChartDataDialog);
