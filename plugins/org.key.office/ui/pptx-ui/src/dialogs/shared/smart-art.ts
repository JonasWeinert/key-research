// Insert › Illustrations › SmartArt (`insertSmartArt`) and Diagram
// Design › Layouts (`smartArtLayout`): the office kit's SmartArt dialog bound to DeckCraft (egui
// `dlg_smartart`). Insert runs `insert.smartArt {kind, items}` with the items typed one per line
// (leading tabs: sub-points); Change Layout runs `smartArt.layout {kind}` on the selected diagram.
// `insert.smartArt` and `smartArt.layout` without `kind` open them.
import { registerSmartArtDialog, type DiagramLayout, type SmartArtBinding } from "@key/office-kit/dialogs/shared/smart-art";
import { obj, str } from "@key/office-kit/dialogs/engine";
import { pptxRegistry, registerInputDialog } from "../../state/controller";
import { themeAccents } from "./chart";

const L = (id: string, label: string, category: string, sample: string, description: string): DiagramLayout => ({ id, label, category, sample, description });

/** DeckCraft's diagram layouts (engine `smartart::LAYOUTS`), by PowerPoint's categories. */
export const PPTX_LAYOUTS: DiagramLayout[] = [
  L("list", "Vertical Bullet List", "List", "basicList", "Shows items as stacked blocks, each with its sub-points."),
  L("blockList", "Basic Block List", "List", "basicList", "Shows items of equal weight as blocks in rows."),
  L("hBulletList", "Horizontal Bullet List", "List", "basicList", "Shows items side by side, each with its sub-points under it."),
  L("verticalBoxList", "Vertical Box List", "List", "basicList", "Shows items in boxes down the slide, sub-points in each box."),
  L("trapezoidList", "Trapezoid List", "List", "basicList", "Shows items of equal weight as trapezoids in a row."),
  L("tableList", "Table List", "List", "matrix", "Shows the first item across the top and the others as columns under it."),
  L("process", "Basic Process", "Process", "process", "Shows steps in order, left to right, with arrows between them."),
  L("chevron", "Basic Chevron Process", "Process", "process", "Shows steps in order as chevrons."),
  L("verticalProcess", "Vertical Process", "Process", "process", "Shows steps in order, top to bottom."),
  L("stepUp", "Step Up Process", "Process", "process", "Shows steps that climb, each higher than the one before."),
  L("accentProcess", "Accent Process", "Process", "process", "Shows steps in order with their sub-points under each step."),
  L("continuousBlockProcess", "Continuous Block Process", "Process", "process", "Shows steps in order over one long arrow."),
  L("bendingProcess", "Basic Bending Process", "Process", "process", "Shows many steps in order, wrapping onto new rows."),
  L("timeline", "Basic Timeline", "Process", "process", "Shows events in order along a line."),
  L("cycle", "Basic Cycle", "Cycle", "cycle", "Shows steps that repeat, around a circle."),
  L("blockCycle", "Block Cycle", "Cycle", "cycle", "Shows steps that repeat as blocks around a circle."),
  L("textCycle", "Text Cycle", "Cycle", "cycle", "Shows steps that repeat as text joined by arrows."),
  L("continuousCycle", "Continuous Cycle", "Cycle", "cycle", "Shows steps that repeat on one continuous ring."),
  L("segmentedCycle", "Segmented Cycle", "Cycle", "cycle", "Shows parts of a repeating whole as segments of a ring."),
  L("multidirectionalCycle", "Multidirectional Cycle", "Cycle", "cycle", "Shows steps that can go either way."),
  L("pie", "Basic Pie", "Cycle", "cycle", "Shows parts of a whole as slices."),
  L("hierarchy", "Hierarchy", "Hierarchy", "hierarchy", "Shows a tree: each item below the item it belongs to."),
  L("horizontalHierarchy", "Horizontal Hierarchy", "Hierarchy", "hierarchy", "Shows a tree from left to right."),
  L("orgChart", "Organization Chart", "Hierarchy", "hierarchy", "Shows who reports to whom, assistants included."),
  L("halfCircleOrgChart", "Half Circle Organization Chart", "Hierarchy", "hierarchy", "Shows an organization with half circles round each name."),
  L("nameTitleOrgChart", "Name and Title Organization Chart", "Hierarchy", "hierarchy", "Shows an organization with each person's name and title."),
  L("radial", "Basic Radial", "Relationship", "radial", "Shows items around a central idea: the first item is the centre."),
  L("venn", "Basic Venn", "Relationship", "venn", "Shows overlapping ideas as overlapping circles."),
  L("linearVenn", "Linear Venn", "Relationship", "venn", "Shows overlapping ideas as circles in a row."),
  L("stackedVenn", "Stacked Venn", "Relationship", "venn", "Shows ideas that grow from one another as nested circles."),
  L("target", "Basic Target", "Relationship", "venn", "Shows parts that contain each other, as rings of a target."),
  L("nestedTarget", "Nested Target", "Relationship", "venn", "Shows parts that contain each other, as nested boxes."),
  L("gear", "Gear", "Relationship", "cycle", "Shows ideas that work together, as interlocking gears."),
  L("funnel", "Funnel", "Relationship", "pyramid", "Shows items that flow into one result."),
  L("matrix", "Basic Matrix", "Matrix", "matrix", "Shows parts of a whole as quadrants."),
  L("titledMatrix", "Titled Matrix", "Matrix", "matrix", "Shows four quadrants round a title (the first item)."),
  L("gridMatrix", "Grid Matrix", "Matrix", "matrix", "Shows four quadrants on a grid with axes."),
  L("cycleMatrix", "Cycle Matrix", "Matrix", "matrix", "Shows four parts round a centre that cycle."),
  L("pyramid", "Basic Pyramid", "Pyramid", "pyramid", "Shows parts that build on each other, largest at the bottom."),
  L("invertedPyramid", "Inverted Pyramid", "Pyramid", "pyramid", "Shows parts that narrow down, largest at the top."),
  L("segmentedPyramid", "Segmented Pyramid", "Pyramid", "pyramid", "Shows parts of a whole as segments of a pyramid."),
  L("pictureList", "Vertical Picture List", "Picture", "basicList", "Shows items down the slide, each with a picture."),
  L("pictureCaption", "Picture Caption List", "Picture", "basicList", "Shows pictures with their captions under them."),
  L("pictureProcess", "Picture Accent Process", "Picture", "process", "Shows steps in order, each with a picture."),
  L("pictureHList", "Horizontal Picture List", "Picture", "basicList", "Shows items side by side, each with a picture."),
];
const CATEGORIES = ["All", "List", "Process", "Cycle", "Hierarchy", "Relationship", "Matrix", "Pyramid", "Picture"];

/** Word's layout names (the shared Layouts gallery's) as DeckCraft's kinds. */
export function diagramKind(name: string): string | null {
  const n = name === "basicList" ? "blockList" : name;
  return PPTX_LAYOUTS.some((l) => l.id === n) ? n : null;
}

export const pptxSmartArtBinding: SmartArtBinding = {
  layouts: PPTX_LAYOUTS,
  categories: CATEGORIES,
  defaultLayout: "process",
  initialLayout: (props) => diagramKind(str(props?.kind) || str(props?.layout)),
  accents: themeAccents,
  items: { default: "Plan\nBuild\nLaunch", label: "Items, one per line" },
  apply: async (editor, kind, items) => void (await editor.run("insert.smartArt", items?.length ? { kind, items } : { kind })),
};

export const pptxSmartArtLayoutBinding: SmartArtBinding = {
  title: "Change Layout",
  layouts: PPTX_LAYOUTS,
  // The Layouts gallery's tiles name Word's layouts (`{layout: "basicList"}`): open on that one.
  initialLayout: (props) => diagramKind(str(props?.kind) || str(props?.layout)),
  categories: CATEGORIES,
  defaultLayout: "process",
  accents: themeAccents,
  apply: async (editor, kind) => void (await editor.run("smartArt.layout", { kind })),
};

registerSmartArtDialog(pptxRegistry, "insertSmartArt", pptxSmartArtBinding);
registerSmartArtDialog(pptxRegistry, "smartArtLayout", pptxSmartArtLayoutBinding);

registerInputDialog((id, params) => {
  const p = obj(params);
  if (id === "insert.smartArt") return str(p.kind) ? null : "insertSmartArt";
  if (id === "smartArt.layout") return str(p.kind) ? null : "smartArtLayout";
  return null;
});
