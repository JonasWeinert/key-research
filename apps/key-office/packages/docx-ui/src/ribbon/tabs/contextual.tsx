// Contextual tabs: Table Design, Table Layout, Picture Format, Shape Format, Chart Design,
// SmartArt Design, Equation, Header & Footer and Outlining
// (crates/ui-egui/src/ribbon/{table,picture,shape,charts}.rs, equation_tab.rs).
import { useEffect, useRef, useState } from "react";
import { Icon } from "@key/office-kit/icons";
import { useEditor, type EditorController } from "../../state/editor";
import { MenuPopover } from "@key/office-kit/ribbon/Menu";
import { big, dialog, dialogFor, extra, heading, ico, item, menu, row, sep, small, split, stack, sub, toggle, valueIs, type CheckControl, type ColorControl, type MenuItem, type NumberControl, type TabDef } from "@key/office-kit/ribbon/model";
import { dashItems, paletteItem, weightItems } from "../samples";
import { ask, runCommand } from "@key/office-kit/ribbon/util";
import { arrangeGroup, textDirectionMenu } from "./page";

const look = (key: string, label: string): CheckControl => ({
  type: "check", cmd: "table.look", label,
  checked: (s) => !!(s.commands["table.look"]?.value as Record<string, boolean> | undefined)?.[key],
  apply: (on) => ({ [key]: on }),
});
const size = (label: string, cmd: string, key: "width" | "height", from: string, params: (v: number) => unknown, icon: NumberControl["icon"]): NumberControl => ({
  type: "number", cmd, label, icon, unit: "length", min: 1, value: (s) => extra<Record<string, number>>(s, from)?.[key] ?? null, apply: params,
});

const tableBorders: MenuItem[] = [
  ...([["bottom", "Bottom Border", "borderBottom"], ["top", "Top Border", "borderTop"], ["left", "Left Border", "borderLeft"], ["right", "Right Border", "borderRight"], ["none", "No Border", "borderNone"], ["all", "All Borders", "borderAll"], ["outside", "Outside Borders", "borderOutside"], ["inside", "Inside Borders", "borderInside"]] as const).map(([kind, label, icon]) =>
    item("table.borders", label, { kind }, { icon })),
  sep,
  sub("Pen Weight", weightItems("table.borders", (w) => ({ kind: "all", width: w }))),
  sub("Pen Color", [paletteItem("table.borders", "borderColor", (c) => ({ kind: "all", color: c ?? "000000" }))]),
  sep,
  dialog("borders", "Borders and Shading…"),
];
const tableShading: ColorControl = { type: "color", cmd: "table.shading", label: "Shading", icon: "tableShading", initial: "D9E2F3", remember: "tableShading", noneLabel: "No Color", apply: (c) => ({ color: c }), keytip: "H" };

export const tableDesign: TabDef = {
  name: "Table Design", keytip: "JT", contextual: "table",
  groups: [
    {
      id: "styleOptions", title: "Table Style Options", icon: "tableStyles",
      controls: [stack(look("headerRow", "Header Row"), look("totalRow", "Total Row"), look("bandedRows", "Banded Rows")), stack(look("firstColumn", "First Column"), look("lastColumn", "Last Column"), look("bandedColumns", "Banded Columns"))],
    },
    {
      id: "tableStyles", title: "Table Styles", icon: "tableStyles", priority: 2,
      controls: [
        { type: "gallery", gallery: "tableStyles", label: "Table Styles", footer: [dialogFor("table.modifyStyle", "modifyTableStyle", "Modify Table Style…"), dialogFor("table.newStyle", "newTableStyle", "New Table Style…"), item("table.deleteStyle", "Delete Table Style", {})] },
        tableShading,
      ],
    },
    {
      id: "borders", title: "Borders", icon: "borderAll",
      launcher: { cmd: "ui.dialog", params: { name: "borders" }, tip: "Borders and Shading" },
      controls: [
        split("table.borders", tableBorders, { size: "large", label: "Borders", params: { kind: "all" }, icon: "borderAll", keytip: "B" }),
        toggle("table.borderPainter", { size: "large", label: "Border\nPainter", keytip: "BP" }),
      ],
    },
  ],
};

export const tableLayout: TabDef = {
  name: "Table Layout", keytip: "JL", contextual: "table",
  groups: [
    {
      id: "table", title: "Table", icon: "table",
      controls: [
        stack(
          menu("Select", [item("table.selectCell", "Select Cell", undefined, { icon: "selectCell" }), item("table.selectColumn", "Select Column", undefined, { icon: "selectColumn" }), item("table.selectRow", "Select Row", undefined, { icon: "selectRow" }), item("table.selectTable", "Select Table", undefined, { icon: "selectTable" })], { size: "small", icon: "selectTable", cmd: "table.selectTable", keytip: "K" }),
          toggle("table.viewGridlines", { size: "small", label: "View Gridlines", keytip: "TG" }),
          small("table.properties", { label: "Properties", cmd: "ui.dialog", params: { name: "tableProperties" }, icon: "tableProperties", keytip: "O" }),
        ),
        // A column holds three small buttons; Right-to-Left Table gets its own.
        stack(toggle("table.rtl", { size: "small", label: "Right-to-Left Table" })),
      ],
    },
    {
      id: "draw", title: "Draw", icon: "drawTable",
      controls: [toggle("table.draw", { size: "large", label: "Draw\nTable", keytip: "DT" }), toggle("table.eraser", { size: "large", label: "Eraser", keytip: "E" })],
    },
    {
      id: "rowsColumns", title: "Rows & Columns", icon: "insertAbove", priority: 3,
      launcher: { cmd: "ui.dialog", params: { name: "insertCells" }, tip: "Insert Cells" },
      controls: [
        menu("Delete", [item("table.deleteCells", "Delete Cells…"), item("table.deleteColumn", "Delete Columns"), item("table.deleteRow", "Delete Rows"), item("table.deleteTable", "Delete Table")], { size: "large", icon: "deleteTable", cmd: "table.deleteTable", keytip: "D" }),
        big("table.insertRowAbove", { label: "Insert\nAbove", keytip: "A" }),
        stack(small("table.insertRowBelow", { label: "Insert Below", keytip: "BE" }), small("table.insertColumnLeft", { label: "Insert Left", keytip: "L" }), small("table.insertColumnRight", { label: "Insert Right", keytip: "R" })),
      ],
    },
    {
      id: "merge", title: "Merge", icon: "mergeCells",
      controls: [stack(small("table.merge", { label: "Merge Cells", keytip: "M" }), small("table.split", { label: "Split Cells", cmd: "ui.dialog", params: { name: "splitCells" }, icon: "splitCells", keytip: "P" }), small("table.splitTable", { label: "Split Table", keytip: "Q" }))],
    },
    {
      id: "cellSize", title: "Cell Size", icon: "autofit", priority: 2,
      launcher: { cmd: "ui.dialog", params: { name: "tableProperties", tab: "cell" }, tip: "Table Properties" },
      controls: [
        menu("AutoFit", [item("table.autofit", "AutoFit Contents", { mode: "contents" }), item("table.autofit", "AutoFit Window", { mode: "window" }), item("table.autofit", "Fixed Column Width", { mode: "fixed" })], { size: "large", icon: "autofit", cmd: "table.autofit", keytip: "F" }),
        stack(
          size("Height", "table.rowHeight", "height", "cellSize", (v) => ({ height: v }), "distributeRows"),
          size("Width", "table.columnWidth", "width", "cellSize", (v) => ({ width: v }), "distributeColumns"),
        ),
        stack(small("table.distributeRows", { label: "Distribute Rows", keytip: "AH" }), small("table.distributeColumns", { label: "Distribute Columns", keytip: "AW" })),
      ],
    },
    {
      id: "alignment", title: "Alignment", icon: "cellCenter", priority: 1,
      controls: [
        stack(
          row(ico("table.cellAlign", { params: { value: "topLeft" }, icon: "cellTopLeft", label: "Align Top Left", checked: valueIs("table.cellAlign", "topLeft") }), ico("table.cellAlign", { params: { value: "topCenter" }, icon: "cellTopCenter", label: "Align Top Center", checked: valueIs("table.cellAlign", "topCenter") }), ico("table.cellAlign", { params: { value: "topRight" }, icon: "cellTopRight", label: "Align Top Right", checked: valueIs("table.cellAlign", "topRight") })),
          row(ico("table.cellAlign", { params: { value: "centerLeft" }, icon: "cellCenterLeft", label: "Align Center Left", checked: valueIs("table.cellAlign", "centerLeft") }), ico("table.cellAlign", { params: { value: "center" }, icon: "cellCenter", label: "Align Center", checked: valueIs("table.cellAlign", "center") }), ico("table.cellAlign", { params: { value: "centerRight" }, icon: "cellCenterRight", label: "Align Center Right", checked: valueIs("table.cellAlign", "centerRight") })),
          row(ico("table.cellAlign", { params: { value: "bottomLeft" }, icon: "cellBottomLeft", label: "Align Bottom Left", checked: valueIs("table.cellAlign", "bottomLeft") }), ico("table.cellAlign", { params: { value: "bottomCenter" }, icon: "cellBottomCenter", label: "Align Bottom Center", checked: valueIs("table.cellAlign", "bottomCenter") }), ico("table.cellAlign", { params: { value: "bottomRight" }, icon: "cellBottomRight", label: "Align Bottom Right", checked: valueIs("table.cellAlign", "bottomRight") })),
        ),
        big("table.textDirection", { label: "Text\nDirection", keytip: "X" }),
        big("table.cellMargins", { label: "Cell\nMargins", cmd: "ui.dialog", params: { name: "tableCellMargins" }, icon: "cellMargins", keytip: "M" }),
      ],
    },
    {
      id: "data", title: "Data", icon: "sort", priority: 1,
      controls: [
        big("table.sort", { label: "Sort", cmd: "ui.dialog", params: { name: "tableSort" }, icon: "sort", keytip: "SO" }),
        stack(toggle("table.repeatHeader", { size: "small", label: "Repeat Header Rows", keytip: "H" }), small("table.toText", { label: "Convert to Text", cmd: "ui.dialog", params: { name: "tableToText" }, icon: "toText", keytip: "V" }), small("table.formula", { label: "Formula", cmd: "ui.dialog", params: { name: "tableFormula" }, icon: "formula", keytip: "UL" })),
      ],
    },
  ],
};

const altText = (cmd: string) => ({ id: "accessibility", title: "Accessibility", icon: "altText" as const, controls: [big("view.altTextPane", { label: "Alt\nText", params: { value: true }, icon: "altText" as const, keytip: "AT", enabled: (s: { commands: Record<string, { enabled: boolean }> }) => s.commands[cmd]?.enabled ?? true })] });

export const pictureFormat: TabDef = {
  name: "Picture Format", keytip: "JP", contextual: "picture",
  groups: [
    {
      id: "adjust", title: "Adjust", icon: "corrections", priority: 2,
      controls: [
        big("picture.removeBackground", { label: "Remove\nBackground", params: {}, keytip: "E" }),
        menu("Corrections", [
          heading("Sharpen/Soften"), item("picture.corrections", "Sharpen: 40%", { sharpen: 40 }, { preview: true }), item("picture.corrections", "Soften: 40%", { sharpen: -40 }, { preview: true }),
          heading("Brightness/Contrast"),
          ...([[20, 0, "Brighter +20%"], [-20, 0, "Darker −20%"], [0, 20, "More Contrast +20%"], [0, -20, "Less Contrast −20%"], [20, 20, "Brighter, More Contrast"], [-20, -20, "Darker, Less Contrast"]] as const).map(([b, c, l]) => item("picture.corrections", l, { brightness: b, contrast: c }, { preview: true })),
          sep, item("picture.corrections", "Reset Corrections", { brightness: 0, contrast: 0, sharpen: 0 }), dialog("formatPicture", "Picture Corrections Options…"),
        ], { size: "large", icon: "corrections", cmd: "picture.corrections", keytip: "R" }),
        menu("Color", [
          heading("Color Saturation"), ...([[0, "Saturation: 0%"], [50, "Saturation: 50%"], [100, "Saturation: 100%"], [200, "Saturation: 200%"], [400, "Saturation: 400%"]] as const).map(([v, l]) => item("picture.color", l, { mode: "saturation", saturation: v }, { preview: true })),
          heading("Recolor"), item("picture.color", "Grayscale", { mode: "grayscale" }, { preview: true }), item("picture.color", "Sepia", { mode: "sepia" }, { preview: true }), item("picture.color", "Washout", { mode: "washout" }, { preview: true }), item("picture.color", "Black and White", { mode: "blackAndWhite" }, { preview: true }),
          sep, sub("Icon Color", [paletteItem("picture.iconColor", "iconColor", (c) => ({ color: c ?? "000000" }))]),
        ], { size: "large", icon: "pictureColor", cmd: "picture.color", keytip: "I" }),
        menu("Artistic\nEffects", ([["none", "None"], ["blur", "Blur"], ["sharpen", "Sharpen"], ["invert", "Invert"], ["posterize", "Posterize"], ["pixelate", "Pixelate"]] as const).map(([effect, l]) => item("picture.effects", l, { effect }, { preview: true })), { size: "large", icon: "artisticEffects", cmd: "picture.effects", keytip: "AE" }),
        menu("Transparency", [0, 15, 30, 50, 65, 80, 95].map((p) => item("picture.transparency", `${p}%`, { percent: p }, { preview: true })), { size: "large", icon: "transparency", cmd: "picture.transparency", keytip: "T" }),
        stack(
          small("picture.compress", { label: "Compress Pictures", params: { maxPixels: 2_000_000 }, keytip: "M" }),
          small("ui.changePicture", { label: "Change Picture", icon: "changePicture", keytip: "G", about: "picture.change" }),
          small("picture.reset", { label: "Reset Picture", keytip: "Q" }),
        ),
      ],
    },
    {
      id: "styles", title: "Picture Styles", icon: "pictureStyles", priority: 3,
      launcher: { cmd: "ui.dialog", params: { name: "formatPicture" }, tip: "Format Picture" },
      controls: [
        { type: "gallery", gallery: "pictureStyles", label: "Picture Styles", tileWidth: 52 },
        stack(
          menu("Picture Border", [paletteItem("picture.border", "pictureBorder", (c) => ({ color: c ?? "000000" }), { noneLabel: "No Outline" }), sep, sub("Weight", weightItems("picture.border", (w) => ({ width: w * 1.333 })))], { size: "small", icon: "pictureBorder", cmd: "picture.border", keytip: "SO" }),
        ),
      ],
    },
    altText("picture.altText"),
    arrangeGroup("arrange"),
    {
      id: "size", title: "Size", icon: "crop", priority: 1,
      launcher: { cmd: "ui.dialog", params: { name: "pictureSize" }, tip: "Layout and size" },
      controls: [
        split("ui.crop", [item("ui.crop", "Crop", undefined, { icon: "crop" }), item("picture.crop", "Reset Crop", { left: 0, top: 0, right: 0, bottom: 0 })], { size: "large", label: "Crop", icon: "crop", toggle: true, keytip: "C" }),
        stack(size("Height", "picture.size", "height", "objectSize", (v) => ({ height: v }), "size"), size("Width", "picture.size", "width", "objectSize", (v) => ({ width: v }), "size")),
      ],
    },
  ],
};

const shapeFill: ColorControl = {
  type: "color", cmd: "shape.fill", label: "Shape Fill", icon: "shapeFill", initial: "156082", remember: "shapeFill", noneLabel: "No Fill", apply: (c) => ({ color: c }), keytip: "SI",
  extra: [sep, sub("Gradient", [item("shape.fill", "Light Linear", { gradient: { stops: [{ pos: 0, color: "FFFFFF" }, { pos: 100, color: "156082" }], angle: 90 } }, { preview: true }), item("shape.fill", "Dark Linear", { gradient: { stops: [{ pos: 0, color: "156082" }, { pos: 100, color: "0E2841" }], angle: 90 } }, { preview: true }), item("shape.fill", "Radial", { gradient: { stops: [{ pos: 0, color: "FFFFFF" }, { pos: 100, color: "156082" }], type: "radial" } }, { preview: true }), sep, item("view.formatShapePane", "More Gradients…", { value: true })])],
};
const shapeOutline: ColorControl = {
  type: "color", cmd: "shape.outline", label: "Shape Outline", icon: "shapeOutline", initial: "0E2841", remember: "shapeOutline", noneLabel: "No Outline", apply: (c) => ({ color: c }), keytip: "SO",
  extra: [sep, sub("Weight", weightItems("shape.outline", (w) => ({ width: w }))), sub("Dashes", dashItems("shape.outline"))],
};
const shapeEffects: MenuItem[] = [
  sub("Shadow", [item("shape.effects", "No Shadow", { shadow: null }), ...(["offsetBottomRight", "offsetBottom", "offsetBottomLeft", "offsetRight", "offsetCenter", "offsetLeft", "offsetTopRight", "offsetTop", "offsetTopLeft"] as const).map((p) => item("shape.effects", p.replace("offset", "Offset: ").replace(/([a-z])([A-Z])/g, "$1 $2"), { shadow: p }, { preview: true }))]),
  sub("Glow", [item("shape.effects", "No Glow", { glow: null }), ...[5, 8, 11, 18].map((pt) => item("shape.effects", `Glow: ${pt} pt`, { glow: pt }, { preview: true }))]),
  sub("Soft Edges", [item("shape.effects", "No Soft Edges", { softEdge: null }), ...[1, 2.5, 5, 10, 25, 50].map((pt) => item("shape.effects", `${pt} pt`, { softEdge: pt }, { preview: true }))]),
];
const textFill: ColorControl = { type: "color", cmd: "wordArt.textFill", label: "Text Fill", icon: "textFill", initial: "000000", remember: "textFill", noneLabel: "No Fill", apply: (c) => ({ fill: c ?? "none" }), keytip: "TI" };
const textOutline: ColorControl = { type: "color", cmd: "wordArt.textOutline", label: "Text Outline", icon: "textOutline", initial: "000000", remember: "textOutline", noneLabel: "No Outline", apply: (c) => (c ? { color: c } : { outline: "none" }), keytip: "TO", extra: [sep, sub("Weight", weightItems("wordArt.textOutline", (w) => ({ width: w })))] };
const TRANSFORMS = ["textArchUp", "textArchDown", "textCircle", "textWave1", "textSlantUp", "textSlantDown", "textInflate", "textDeflate", "textChevron", "textChevronInverted", "textTriangle", "textTriangleInverted"];

export const shapeFormat: TabDef = {
  name: "Shape Format", keytip: "JD", contextual: "shape",
  groups: [
    {
      id: "insertShapes", title: "Insert Shapes", icon: "shapes",
      controls: [
        menu("Shapes", [{ kind: "gallery", gallery: "shapes" }], { size: "large", icon: "shapes", cmd: "insert.shape", keytip: "SH", wide: true }),
        stack(
          menu("Edit Shape", [sub("Change Shape", ["rectangle", "roundedRectangle", "ellipse", "triangle", "diamond", "star", "heart"].map((kind) => item("shape.change", kind.replace(/([A-Z])/g, " $1").replace(/^./, (c) => c.toUpperCase()), { kind })))], { size: "icon", icon: "editShape", cmd: "shape.change", keytip: "E" }),
          small("insert.textBox", { label: "Text Box", keytip: "X" }),
        ),
      ],
    },
    {
      id: "shapeStyles", title: "Shape Styles", icon: "shapeFill", priority: 3,
      launcher: { cmd: "view.formatShapePane", params: { value: true }, tip: "Format Shape" },
      controls: [stack(shapeFill, shapeOutline, menu("Shape Effects", shapeEffects, { size: "small", icon: "shapeEffects", cmd: "shape.effects", keytip: "SE" }))],
    },
    {
      id: "canvas", title: "Drawing Canvas", icon: "canvas", when: (s) => (s.format.extra?.contexts as string[] | undefined)?.includes("canvas") ?? false,
      controls: [stack(small("canvas.fit", { label: "Fit" }), small("canvas.expand", { label: "Expand", params: {} }), menu("Scale Drawing", [50, 75, 125, 150, 200].map((p) => item("canvas.scale", `${p}%`, { factor: p / 100 })), { size: "small", icon: "canvasScale", cmd: "canvas.scale" }))],
    },
    {
      id: "wordArtStyles", title: "Decorative Text Styles", icon: "wordArtStyles", priority: 2,
      controls: [
        menu("Quick\nStyles", [{ kind: "gallery", gallery: "wordArt" }], { size: "large", icon: "wordArtStyles", cmd: "wordArt.style", keytip: "Q" }),
        stack(textFill, textOutline, menu("Text Effects", [sub("Transform", [item("wordArt.transform", "No Transform", { preset: "none" }), ...TRANSFORMS.map((preset) => item("wordArt.transform", preset.replace(/^text/, "").replace(/([a-z])([A-Z0-9])/g, "$1 $2"), { preset }, { preview: true }))]), sub("Shadow", [item("format.textEffects", "Outer Shadow", { shadow: "offsetBottomRight" }, { preview: true }), item("format.textEffects", "No Shadow", { shadow: null })]), sub("Glow", [5, 8, 11].map((pt) => item("format.textEffects", `${pt} pt Glow`, { glow: pt }, { preview: true })))], { size: "small", icon: "textEffects", cmd: "wordArt.transform", keytip: "TX" })),
      ],
    },
    {
      id: "text", title: "Text", icon: "shapeTextDirection",
      controls: [
        stack(
          menu("Text Direction", [item("shape.textDirection", "Horizontal", { dir: "horz" }), item("shape.textDirection", "Rotate all text 90°", { dir: "vert" }), item("shape.textDirection", "Rotate all text 270°", { dir: "vert270" }), item("shape.textDirection", "Stacked", { dir: "wordArtVert" })], { size: "small", icon: "shapeTextDirection", cmd: "shape.textDirection", keytip: "D" }),
          menu("Align Text", [item("shape.alignText", "Top", { anchor: "t" }), item("shape.alignText", "Middle", { anchor: "ctr" }), item("shape.alignText", "Bottom", { anchor: "b" })], { size: "small", icon: "alignText", cmd: "shape.alignText", keytip: "AT" }),
          split("ui.linkTextBox", [item("ui.linkTextBox", "Create Link", undefined, { about: "shape.link" }), item("shape.breakLink", "Break Link", {})], { size: "small", label: "Create Link", icon: "createLink", keytip: "CL", about: "shape.link" }),
        ),
      ],
    },
    altText("object.altText"),
    arrangeGroup("arrange"),
    {
      id: "size", title: "Size", icon: "size", priority: 1,
      launcher: { cmd: "ui.dialog", params: { name: "pictureSize" }, tip: "Layout and size" },
      controls: [stack(size("Height", "shape.size", "height", "objectSize", (v) => ({ height: v }), "size"), size("Width", "shape.size", "width", "objectSize", (v) => ({ width: v }), "size"))],
    },
  ],
};

export const chartDesign: TabDef = {
  name: "Chart Design", keytip: "JC", contextual: "chart",
  groups: [
    {
      id: "chartLayouts", title: "Chart Layouts", icon: "chartTitle",
      controls: [
        menu("Add Chart\nElement", [
          sub("Chart Title", [item("chart.title", "None", { text: null }), item("chart.title", "Above Chart", { text: "Chart Title" })]),
          sub("Legend", [item("chart.legend", "None", { pos: "none" }), ...(["right", "top", "left", "bottom"] as const).map((pos) => item("chart.legend", pos[0].toUpperCase() + pos.slice(1), { pos }, { checked: valueIs("chart.legend", pos) }))]),
          sub("Data Labels", [item("chart.dataLabels", "None", { on: false }), item("chart.dataLabels", "Show", { on: true })]),
        ], { size: "large", icon: "chartTitle", keytip: "A" }),
      ],
    },
    { id: "data", title: "Data", icon: "editData", controls: [big("chart.editData", { label: "Edit\nData", cmd: "ui.dialog", params: { name: "chartData" }, icon: "editData", keytip: "D" })] },
    { id: "type", title: "Type", icon: "chartType", controls: [menu("Change\nChart Type", [{ kind: "gallery", gallery: "chartTypes" }], { size: "large", icon: "chartType", cmd: "chart.type", keytip: "C" })] },
    arrangeGroup("arrange"),
    { id: "size", title: "Size", icon: "size", controls: [stack(size("Height", "shape.size", "height", "objectSize", (v) => ({ height: v }), "size"), size("Width", "shape.size", "width", "objectSize", (v) => ({ width: v }), "size"))] },
  ],
};

export const smartArtDesign: TabDef = {
  name: "SmartArt Design", keytip: "JS", contextual: "smartArt",
  groups: [
    {
      id: "createGraphic", title: "Create Graphic", icon: "addShape",
      controls: [
        split("smartArt.addShape", [item("smartArt.addShape", "Add Shape After", {}), item("smartArt.addShape", "Add Shape Below", { below: true })], { size: "large", label: "Add\nShape", params: {}, keytip: "A" }),
        stack(small("smartArt.promote", { label: "Promote", params: {} }), small("smartArt.demote", { label: "Demote", params: {} }), toggle("smartArt.textPane", { size: "small", label: "Text Pane" })),
      ],
    },
    { id: "layouts", title: "Layouts", icon: "smartArtLayouts", controls: [{ type: "gallery", gallery: "smartArtLayouts", label: "Layouts" }] },
    {
      id: "diagramStyles", title: "Diagram Styles", icon: "changeColors",
      controls: [menu("Change\nColors", [...["accent1", "accent2", "accent3", "accent4", "accent5", "accent6"].map((v, i) => item("smartArt.colors", `Accent ${i + 1}`, { variant: v }, { preview: true })), item("smartArt.colors", "Colorful", { variant: "colorful" }, { preview: true }), sep, sub("Item Color", [item("smartArt.itemColor", "Style Color", {}), paletteItem("smartArt.itemColor", "smartArtItem", (c) => (c ? { color: c } : {}))])], { size: "large", icon: "changeColors", cmd: "smartArt.colors", keytip: "C" })],
    },
    { id: "reset", title: "Reset", icon: "resetGraphic", controls: [big("smartArt.reset", { label: "Reset\nGraphic", params: {}, keytip: "R" })] },
  ],
};

// ── Equation ─────────────────────────────────────────────────────────
interface EqGallery {
  structures?: { id: string; label: string; sections: { name: string; templates: { id: string; label: string; linear: string }[] }[] }[];
  symbols?: { name: string; chars: string | string[] }[];
}
let eqCache: Promise<EqGallery> | null = null;
const loadEq = (editor: EditorController) => (eqCache ??= ask<EqGallery>(editor, "equation.gallery", {}, {}));

function useEq() {
  const editor = useEditor();
  const [g, setG] = useState<EqGallery>({});
  useEffect(() => {
    let live = true;
    void loadEq(editor).then((x) => live && setG(x));
    return () => {
      live = false;
    };
  }, [editor]);
  return g;
}

/** One large button per structure family (Fraction, Script, Radical…), each a menu of templates. */
function Structures({ compact }: { compact: boolean }) {
  const g = useEq();
  return (
    <>
      {(g.structures ?? []).map((st) => (
        <StructureButton key={st.id} st={st} compact={compact} />
      ))}
    </>
  );
}
function StructureButton({ st, compact }: { st: NonNullable<EqGallery["structures"]>[number]; compact: boolean }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const spec: MenuItem[] = st.sections.flatMap((sec) => [heading(sec.name), ...sec.templates.map((t) => item("equation.insertStructure", t.label, { id: t.id }, { shortcut: t.linear }))]);
  return (
    <>
      <button ref={ref} type="button" className={`kr-btn ${compact ? "is-small" : "is-large"}${open ? " is-open" : ""}`} data-kt={st.label} onMouseDown={(e) => e.preventDefault()} onClick={() => setOpen(true)} aria-haspopup="menu">
        {!compact && <span className="kr-btn-icon"><span className="kr-eq-glyph">{STRUCT_GLYPH[st.id] ?? "□"}</span></span>}
        <span className="kr-btn-label">{labelLines(st.label, compact)}</span>
      </button>
      {open && <MenuPopover anchor={ref.current} spec={spec} onClose={() => setOpen(false)} label={st.label} />}
    </>
  );
}
/** A large button's label as Word sets it: a name of more than one word on two lines (at its
 *  last space: "Large / Operator", "Limit and / Log"), the menu's caret after the last. */
function labelLines(label: string, compact: boolean) {
  const caret = <Icon name="chevronDown" size={9} className="kr-caret" />;
  const at = label.lastIndexOf(" ");
  if (compact || at < 0) return <span>{label}{caret}</span>;
  return (
    <>
      <span>{label.slice(0, at)}</span>
      <span>{label.slice(at + 1)}{caret}</span>
    </>
  );
}
const STRUCT_GLYPH: Record<string, string> = { fraction: "x⁄y", script: "eˣ", radical: "ⁿ√x", integral: "∫", largeOperator: "∑", bracket: "{()}", function: "sin", accent: "ä", limitLog: "lim", operator: "≜", matrix: "[▦]" };

function Symbols() {
  const editor = useEditor();
  const g = useEq();
  const [set, setSet] = useState(0);
  const sets = g.symbols ?? [];
  const chars = sets[set] ? (Array.isArray(sets[set].chars) ? (sets[set].chars as string[]) : [...(sets[set].chars as string)]) : [];
  return (
    <div className="kr-eq-symbols">
      <select className="kr-eq-set" value={set} onChange={(e) => setSet(+e.currentTarget.value)} aria-label="Symbol set">
        {sets.map((s, i) => <option key={s.name} value={i}>{s.name}</option>)}
      </select>
      <div className="kr-eq-chars">
        {chars.slice(0, 48).map((ch) => (
          <button key={ch} type="button" className="kr-symbol" onMouseDown={(e) => e.preventDefault()} onClick={() => void runCommand(editor, "equation.insertSymbol", { char: ch })}>{ch}</button>
        ))}
      </div>
    </div>
  );
}

export const equation: TabDef = {
  name: "Equation", keytip: "JE", contextual: "equation",
  groups: [
    {
      id: "tools", title: "Tools", icon: "equation",
      controls: [
        split("insert.equation", [{ kind: "gallery", gallery: "equations" }, sep, item("insert.equation", "Insert New Equation", {})], { size: "large", label: "Equation", params: {}, keytip: "E" }),
        stack(
          toggle("equation.inputFormat", { size: "small", label: "Unicode", params: { format: "unicode" }, icon: "unicodeMath", checked: (s) => ["unicode", "linear", undefined].includes(s.commands["equation.inputFormat"]?.value as string | undefined) }),
          toggle("equation.inputFormat", { size: "small", label: "LaTeX", params: { format: "latex" }, icon: "latex", checked: valueIs("equation.inputFormat", "latex") }),
          menu("Convert", [item("equation.convert", "Current – Professional", { to: "professional" }), item("equation.convert", "Current – Linear", { to: "linear" }), item("equation.convert", "All – Professional", { to: "professional", all: true }), item("equation.convert", "All – Linear", { to: "linear", all: true })], { size: "small", icon: "convert", cmd: "equation.convert" }),
        ),
        toggle("equation.normalText", { size: "large", label: "Normal\nText", keytip: "N" }),
      ],
    },
    { id: "symbols", title: "Symbols", icon: "symbol", controls: [{ type: "custom", component: Symbols }] },
    { id: "structures", title: "Structures", icon: "structures", priority: 1, controls: [{ type: "custom", component: Structures }] },
    {
      id: "options", title: "Equation Options", icon: "equationDisplay",
      controls: [
        stack(
          toggle("equation.display", { size: "small", label: "Display", params: { value: true }, icon: "equationDisplay", checked: (s) => !!s.commands["equation.display"]?.checked }),
          toggle("equation.display", { size: "small", label: "Inline", params: { value: false }, icon: "equationInline", checked: (s) => s.commands["equation.display"]?.checked === false }),
          toggle("equation.number", { size: "small", label: "Number" }),
        ),
        menu("Justification", [["centerGroup", "Centered as Group"], ["center", "Centered"], ["left", "Left"], ["right", "Right"]].map(([jc, l]) => item("equation.justify", l, { jc }, { checked: valueIs("equation.justify", jc) })), { size: "large", icon: "justification", cmd: "equation.justify" }),
        big("equation.exit", { label: "Close\nEquation", keytip: "C" }),
      ],
    },
  ],
};

export const headerFooter: TabDef = {
  name: "Header & Footer", keytip: "JH", contextual: "headerFooter",
  groups: [
    {
      id: "headerFooter", title: "Header & Footer", icon: "header",
      controls: [
        menu("Header", [item("insert.header", "Blank", { preset: "blank" }), item("insert.header", "Blank (Three Columns)", { preset: "blankThree" }), item("insert.header", "Title", { preset: "title" }), sep, item("insert.removeHeader", "Remove Header")], { size: "large", icon: "header", cmd: "insert.header", keytip: "H" }),
        menu("Footer", [item("insert.footer", "Blank", { preset: "blank" }), item("insert.footer", "Blank (Three Columns)", { preset: "blankThree" }), item("insert.footer", "Page Number", { preset: "pageNumber" }), sep, item("insert.removeFooter", "Remove Footer")], { size: "large", icon: "footer", cmd: "insert.footer", keytip: "O" }),
        menu("Page\nNumber", [item("insert.pageNumber", "Top of Page", { position: "top", align: "right" }), item("insert.pageNumber", "Bottom of Page", { position: "bottom", align: "center" }), item("insert.pageNumber", "Current Position", { position: "current" }), sep, dialogFor("layout.pageNumberFormat", "pageNumbers", "Format Page Numbers…")], { size: "large", icon: "pageNumber", cmd: "insert.pageNumber", keytip: "NU" }),
      ],
    },
    {
      id: "insert", title: "Insert", icon: "dateTime",
      controls: [big("insert.dateTime", { label: "Date &\nTime", cmd: "ui.dialog", params: { name: "dateTime" }, icon: "dateTime", keytip: "D" }), stack(menu("Document Info", ["Title", "Author", "Subject", "Keywords", "Comments", "Category"].map((p) => item("insert.docProperty", p, { name: p })), { size: "small", icon: "quickParts", cmd: "insert.docProperty" }), small("insert.picture", { label: "Pictures" }))],
    },
    {
      id: "navigation", title: "Navigation", icon: "nextSection",
      controls: [stack(small("hf.previous", { label: "Previous" }), small("hf.next", { label: "Next" }), toggle("layout.linkToPrevious", { size: "small", label: "Link to Previous" }))],
    },
    {
      id: "options", title: "Options", icon: "differentFirstPage",
      controls: [stack(
        { type: "check", cmd: "layout.differentFirstPage", label: "Different First Page", checked: (s) => !!s.commands["layout.differentFirstPage"]?.checked, apply: () => ({}) },
        { type: "check", cmd: "layout.differentOddEven", label: "Different Odd & Even Pages", checked: (s) => !!s.commands["layout.differentOddEven"]?.checked, apply: () => ({}) },
      )],
    },
    {
      id: "position", title: "Position", icon: "headerPosition",
      controls: [stack(
        { type: "number", cmd: "hf.position", label: "Header from Top", icon: "spaceBefore", unit: "length", min: 0, value: (s) => extra<Record<string, number>>(s, "headerFooter")?.header ?? null, apply: (v) => ({ header: v }) },
        { type: "number", cmd: "hf.position", label: "Footer from Bottom", icon: "spaceAfter", unit: "length", min: 0, value: (s) => extra<Record<string, number>>(s, "headerFooter")?.footer ?? null, apply: (v) => ({ footer: v }) },
      )],
    },
    { id: "close", title: "Close", icon: "closeHeaderFooter", controls: [big("insert.closeHeader", { label: "Close Header\nand Footer", keytip: "C" })] },
  ],
};

export const outlining: TabDef = {
  name: "Outlining", keytip: "U", contextual: "outline",
  groups: [
    {
      id: "outlineTools", title: "Outline Tools", icon: "outlineView",
      controls: [
        stack(
          row(
            ico("outline.promoteToHeading1", { label: "Promote to Heading 1" }), ico("outline.promote", { label: "Promote" }),
            menu("Outline Level", [item("outline.level", "Body Text", { level: "body" }), ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((l) => item("outline.level", `Level ${l}`, { level: l }))], { size: "small", icon: "showLevel", cmd: "outline.level" }),
            ico("outline.demote", { label: "Demote" }), ico("outline.demoteToBody", { label: "Demote to Body Text" }),
          ),
          row(ico("outline.moveUp", { label: "Move Up" }), ico("outline.moveDown", { label: "Move Down" }), ico("outline.expand", { label: "Expand" }), ico("outline.collapse", { label: "Collapse" })),
        ),
        stack(
          menu("Show Level", [...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((l) => item("outline.showLevel", `Level ${l}`, { level: l })), item("outline.showLevel", "All Levels", { level: "all" })], { size: "small", icon: "showLevel", cmd: "outline.showLevel" }),
          { type: "check", cmd: "outline.showFormatting", label: "Show Text Formatting", checked: (s) => s.commands["outline.showFormatting"]?.checked ?? true, apply: (on) => ({ value: on }) },
          { type: "check", cmd: "outline.firstLineOnly", label: "Show First Line Only", checked: (s) => !!s.commands["outline.firstLineOnly"]?.checked, apply: (on) => ({ value: on }) },
        ),
      ],
    },
    { id: "close", title: "Close", icon: "closeOutline", controls: [big("outline.close", { label: "Close\nOutline View", keytip: "C" })] },
  ],
};

export const textDirectionTable = textDirectionMenu("table.textDirection");
