// Insert › Chart (`insertChart`), Chart Design › Change Chart Type (`changeChartType`) and Edit
// Data (`chartData`), the office kit's bodies bound to Word. The type picker runs `insert.chart
// {type}` or `chart.type {type}`; the data sheet runs `chart.editData {data: {categories, series:
// [{name, values}]}}`; the selected chart comes from the host query `chart.get`.
import { parseDataForm, registerChartDialogs, type ChartBinding, type ChartData, type DataForm } from "@key/office-kit/dialogs/shared/chart";
import { docxRegistry, type EditorController } from "../../state/editor";
import { arr, fromEngineColor, obj, query, str } from "../shared";
import { OFFICE_ACCENTS } from "./insert-util";

export { ChartSample, type ChartData } from "@key/office-kit/dialogs/shared/chart";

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

/** The selected chart (host query `chart.get`): its type and data. */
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

export function dataParams(f: DataForm): { data: { categories: string[]; series: { name: string; values: (number | null)[] }[] } } {
  return { data: parseDataForm(f) };
}

/** The document's theme accent colours 1–6 (`#RRGGBB`), from `doc.settings` themeColors. */
async function accents(editor: EditorController): Promise<string[]> {
  const theme = arr(obj(await query(editor, "doc.settings")).themeColors).map((c) => fromEngineColor(c));
  return theme.length >= 10 && theme.every(Boolean) ? (theme.slice(4, 10) as string[]) : OFFICE_ACCENTS;
}

export const docxChartBinding: ChartBinding = {
  types: CHART_TYPES,
  accents,
  selected: selectedChart,
  currentType: (editor) => {
    const v = editor.command("chart.type").value;
    return typeof v === "string" ? v : null;
  },
  hasChart: (editor) => editor.command("chart.type").enabled !== false,
  insert: async (editor, type) => void (await editor.run("insert.chart", { type })),
  changeType: async (editor, type) => void (await editor.run("chart.type", { type })),
  setData: async (editor, data) => void (await editor.run("chart.editData", { data })),
};

registerChartDialogs(docxRegistry, { insert: "insertChart", change: "changeChartType", data: "chartData" }, docxChartBinding);
