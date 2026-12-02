// Chart Design › Add Chart Element: the ribbon's menu (title, legend, data labels, gridlines, read
// from the chart) and its More Options… dialog for all four at once. `chart.options` with what
// changed (`title: null` removes the title, `legend: null` the legend).
import { useEffect, useState } from "react";
import { Check, Select, TextInput } from "@key/office-kit/dialogs/fields";
import { Row, Section, Sheet } from "@key/office-kit/dialogs/Sheet";
import { item, sep, sub, type MenuItem } from "@key/office-kit/ribbon/model";
import type { DialogComponent, EditorController } from "@key/office-kit/state/editor";
import { registerDialog } from "../../state/controller";
import { inspectShape, targetIds } from "./common";
import { changedOnly, chartElementsSeed, seedOf, type ChartElements } from "./params";

const LEGEND: [ChartElements["legend"] | "none", string][] = [["none", "None"], ["r", "Right"], ["t", "Top"], ["l", "Left"], ["b", "Bottom"]];

async function chartOf(editor: EditorController, id?: number): Promise<ChartElements | null> {
  const target = id ?? targetIds(editor)[0];
  if (target === undefined) return null;
  const v = await inspectShape(editor, target);
  return v ? chartElementsSeed(v) : null;
}

/** The Add Chart Element menu, checked from the selected chart. */
export async function chartElementsMenu(editor: EditorController): Promise<MenuItem[]> {
  const c = await chartOf(editor).catch(() => null);
  const title = c?.title ?? null;
  return [
    sub("Chart Title", [
      item("chart.options", "None", { title: null }, { checked: () => c?.title === null }),
      item("chart.options", "Above Chart", { title: title || "Chart Title" }, { checked: () => typeof c?.title === "string" }),
    ], { icon: "chartTitle" }),
    sub("Data Labels", [
      item("chart.options", "None", { dataLabels: false }, { checked: () => c?.dataLabels === false }),
      item("chart.options", "Show", { dataLabels: true }, { checked: () => c?.dataLabels === true }),
    ], { icon: "dataLabels" }),
    sub("Gridlines", [
      item("chart.options", "None", { gridlines: false }, { checked: () => c?.gridlines === false }),
      item("chart.options", "Primary Major Horizontal", { gridlines: true }, { checked: () => c?.gridlines === true }),
    ], { icon: "gridlines" }),
    sub("Legend", LEGEND.map(([v, label]) => item("chart.options", label, { legend: v === "none" ? null : v }, { checked: () => (c ? (c.legend ?? "none") === v : false) })), { icon: "legend" }),
    sep,
    item("ui.dialog", "More Options…", { name: "chartElements" }, { about: "chart.options" }),
  ];
}

const ChartElementsDialog: DialogComponent = ({ editor, props, close }) => {
  const seedId = seedOf(props).id;
  const [seed, setSeed] = useState<ChartElements | null>(null);
  const [now, setNow] = useState<ChartElements>({ title: null, legend: "b", dataLabels: false, gridlines: true });
  const [titleText, setTitleText] = useState("Chart Title");
  useEffect(() => {
    let live = true;
    chartOf(editor, typeof seedId === "number" ? seedId : undefined).then((c) => {
      if (!live || !c) return;
      setSeed(c);
      setNow(c);
      if (c.title) setTitleText(c.title);
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const set = (p: Partial<ChartElements>) => setNow((n) => ({ ...n, ...p }));
  return (
    <Sheet
      title="Chart Elements"
      width={400}
      close={close}
      name="chartElements"
      okDisabled={!seed}
      onOk={async () => {
        const params = changedOnly(seed, { ...now, title: now.title === null ? null : titleText.trim() || "Chart Title" });
        if (params) await editor.run("chart.options", typeof seedId === "number" ? { ...params, id: seedId } : params);
        close();
      }}
    >
      <Section>
        <Row label="Chart Title">
          <span className="kpx-fmt-inline">
            <Check checked={now.title !== null} onChange={(on) => set({ title: on ? titleText : null })} label="Show" />
            <TextInput value={titleText} onChange={(v) => (setTitleText(v), set({ title: v }))} disabled={now.title === null} label="Chart title" />
          </span>
        </Row>
        <Row label="Legend">
          <Select value={now.legend ?? "none"} options={LEGEND.map(([value, label]) => ({ value: value ?? "none", label }))} onChange={(v) => set({ legend: v === "none" ? null : (v as ChartElements["legend"]) })} label="Legend" />
        </Row>
        <Row>
          <Check checked={now.dataLabels} onChange={(dataLabels) => set({ dataLabels })} label="Data labels" />
        </Row>
        <Row>
          <Check checked={now.gridlines} onChange={(gridlines) => set({ gridlines })} label="Gridlines" />
        </Row>
      </Section>
    </Sheet>
  );
};

registerDialog("chartElements", ChartElementsDialog);
