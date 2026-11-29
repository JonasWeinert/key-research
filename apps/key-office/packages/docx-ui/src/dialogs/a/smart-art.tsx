// Insert › SmartArt (`insertSmartArt`), the office kit's body bound to Word: categories, layout
// tiles and the chosen layout's preview and description. OK (or a double-click) runs
// `insert.smartArt {layout}`.
import { registerSmartArtDialog, type DiagramLayout, type SmartArtBinding } from "@key/office-kit/dialogs/shared/smart-art";
import { docxRegistry } from "../../state/editor";
import { docxChartBinding } from "./chart";

export { DiagramSample } from "@key/office-kit/dialogs/shared/smart-art";

export const LAYOUTS: DiagramLayout[] = [
  { id: "basicList", label: "Basic List", category: "List", description: "Shows items of equal weight as blocks in rows." },
  { id: "process", label: "Basic Process", category: "Process", description: "Shows steps in order, left to right, with arrows between them." },
  { id: "cycle", label: "Basic Cycle", category: "Cycle", description: "Shows steps that repeat, around a circle." },
  { id: "hierarchy", label: "Hierarchy", category: "Hierarchy", description: "Shows a tree: each item below the item it belongs to." },
  { id: "pyramid", label: "Basic Pyramid", category: "Pyramid", description: "Shows parts that build on each other, largest at the bottom." },
  { id: "radial", label: "Basic Radial", category: "Relationship", description: "Shows items around a central idea: the first item is the centre." },
  { id: "matrix", label: "Basic Matrix", category: "Matrix", description: "Shows parts of a whole as quadrants." },
  { id: "venn", label: "Basic Venn", category: "Relationship", description: "Shows overlapping ideas as overlapping circles." },
];

export const docxSmartArtBinding: SmartArtBinding = {
  layouts: LAYOUTS,
  categories: ["All", "List", "Process", "Cycle", "Hierarchy", "Relationship", "Matrix", "Pyramid"],
  defaultLayout: "basicList",
  accents: docxChartBinding.accents,
  apply: async (editor, layout) => void (await editor.run("insert.smartArt", { layout })),
};

registerSmartArtDialog(docxRegistry, "insertSmartArt", docxSmartArtBinding);
