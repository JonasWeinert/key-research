// Insert › Illustrations › Chart (`insertChart`), Chart Design › Change Chart Type
// (`changeChartType`) and Edit Data (`chartData`): the office kit's chart dialogs bound to DeckCraft
// (egui ribbon/insert.rs chart menu, ribbon/chart.rs, `dlg_chart_data`). The picker offers
// DeckCraft's types and runs `insert.chart {type}` or `chart.type {type, id}`; Edit Data reads the
// selected chart (`shape.inspect`) and runs `chart.data {id, categories, series}`. `insert.chart` and
// `chart.type` without `type`, and `chart.data` with no data, open them.
import { registerChartDialogs, type ChartBinding, type ChartData } from "@key/office-kit/dialogs/shared/chart";
import { arr, num, obj, query, str } from "@key/office-kit/dialogs/engine";
import type { EditorController } from "@key/office-kit/state/editor";
import { pptxRegistry, registerInputDialog } from "../../state/controller";

/** DeckCraft's chart types (model ChartType: the menus' main and Office 2016 types, with their variants). */
export const PPTX_CHART_TYPES: [string, string][] = [
  ["column", "Clustered Column"],
  ["stackedColumn", "Stacked Column"],
  ["percentColumn", "100% Stacked Column"],
  ["bar", "Clustered Bar"],
  ["stackedBar", "Stacked Bar"],
  ["percentBar", "100% Stacked Bar"],
  ["line", "Line"],
  ["lineMarkers", "Line with Markers"],
  ["stackedLine", "Stacked Line"],
  ["area", "Area"],
  ["stackedArea", "Stacked Area"],
  ["pie", "Pie"],
  ["doughnut", "Doughnut"],
  ["scatter", "Scatter"],
  ["bubble", "Bubble"],
  ["radar", "Radar"],
  ["filledRadar", "Filled Radar"],
  ["waterfall", "Waterfall"],
  ["funnel", "Funnel"],
  ["histogram", "Histogram"],
  ["pareto", "Pareto"],
  ["boxWhisker", "Box and Whisker"],
  ["treemap", "Treemap"],
  ["sunburst", "Sunburst"],
];

/** The current theme's accents 1–6 (`design.variants`: the applied variant's colours dk1, lt1, dk2, lt2, accent1–6…). */
export async function themeAccents(editor: EditorController): Promise<string[]> {
  const v = obj(await query(editor, "design.variants", {}));
  const list = arr(v.variants);
  const at = num(v.current);
  if (at === null) return [];
  const colors = arr(obj(list[at]).colors).map((c) => str(c));
  return colors.length >= 10 && colors.every((c) => /^#[0-9a-f]{6}$/i.test(c)) ? colors.slice(4, 10) : [];
}

/** The selected chart's shape id: the format state's shape, else a chart handle. */
export function selectedChartId(editor: EditorController): number | null {
  const shape = editor.state.format.extra?.shape as { id?: number; kind?: string } | null | undefined;
  if (shape?.kind === "chart" && typeof shape.id === "number") return shape.id;
  const h = editor.state.selection.handles?.find((x) => x.kind === "chart" && typeof x.id === "number");
  return h?.id ?? null;
}

/** A `shape.inspect` answer's chart (the shape JSON's `kind: {type: "chart", kind, categories, series}`). */
export function chartOfShape(v: unknown, id: number): ChartData | null {
  const k = obj(obj(obj(v).shape).kind);
  if (k.type !== "chart") return null;
  return {
    id,
    type: str(k.kind, "column"),
    categories: arr(k.categories).map((x) => str(x)),
    series: arr(k.series).map((s) => {
      const o = obj(s);
      return { name: str(o.name), values: arr(o.values).map((x) => (typeof x === "number" ? x : null)) };
    }),
  };
}

export const pptxChartBinding: ChartBinding = {
  types: PPTX_CHART_TYPES,
  accents: themeAccents,
  selected: async (editor) => {
    const id = selectedChartId(editor);
    if (id === null) return null;
    try {
      return chartOfShape(await query(editor, "shape.inspect", { id }), id);
    } catch {
      return null;
    }
  },
  hasChart: (editor) => selectedChartId(editor) !== null,
  insert: async (editor, type) => void (await editor.run("insert.chart", { type })),
  changeType: async (editor, type) => {
    const id = selectedChartId(editor);
    await editor.run("chart.type", id === null ? { type } : { type, id });
  },
  setData: async (editor, data, chart) => void (await editor.run("chart.data", { ...(chart.id !== undefined ? { id: chart.id } : {}), categories: data.categories, series: data.series })),
  dataNote: "Type the categories down the side and a column of values per series; an empty cell has no value.",
};

registerChartDialogs(pptxRegistry, { insert: "insertChart", change: "changeChartType", data: "chartData" }, pptxChartBinding);

registerInputDialog((id, params) => {
  const p = obj(params);
  if (id === "insert.chart") return p.type || p.series ? null : "insertChart";
  if (id === "chart.type") return p.type ? null : "changeChartType";
  if (id === "chart.data") return p.categories !== undefined || p.series !== undefined || p.levels !== undefined ? null : "chartData";
  return null;
});
