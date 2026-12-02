// The tabs a selection brings up (crates/ui-egui/src/ribbon/{shape_format,picture_format,table,
// chart,smartart,playback,masters}.rs): Shape Format, Picture Format, Table Design and Layout,
// Chart Design, SmartArt Design, Playback, and Slide Master in that view.
import { big, heading, ico, item, menu, row, sep, small, split, stack, sub, type MenuItem, type NumberControl, type TabDef } from "@key/office-kit/ribbon/model";
import type { EditorSnapshot } from "@key/office-kit/state/editor";
import { chartElementsMenu } from "../../dialogs/format/chart-elements";
import { arrangeMenu, effectsMenu, fontColor, shapeFill, shapeOutline } from "./home";
import { frameSize } from "./format-state";

/** Picture Format › Artistic Effects (`picture.artisticEffect`). */
const artisticMenu: MenuItem[] = ([
  ["none", "None"], ["artisticBlur", "Blur"], ["artisticPencilGrayscale", "Pencil Grayscale"], ["artisticLineDrawing", "Line Drawing"],
  ["artisticFilmGrain", "Film Grain"], ["artisticCutout", "Cutout"], ["artisticGlowEdges", "Glow Edges"], ["artisticPhotocopy", "Photocopy"],
] as const).map(([effect, label]) => item("picture.artisticEffect", label, { effect }, { preview: true }));
/** SmartArt Design › Change Colors (`smartArt.colors`) and Styles (`smartArt.style`). */
const smartArtColorsMenu: MenuItem[] = [
  heading("Colorful"),
  ...([["colorful", "Colorful Accent Colors"], ["range23", "Colorful Range: Accent 2 to 3"], ["range34", "Colorful Range: Accent 3 to 4"], ["range45", "Colorful Range: Accent 4 to 5"], ["range56", "Colorful Range: Accent 5 to 6"]] as const).map(([colors, label]) => item("smartArt.colors", label, { colors }, { preview: true })),
  heading("Accent"),
  ...[1, 2, 3, 4, 5, 6].map((n) => item("smartArt.colors", `Accent ${n}`, { colors: `accent${n}` }, { preview: true })),
  heading("Gradient"),
  ...[1, 2, 3, 4, 5, 6].map((n) => item("smartArt.colors", `Accent ${n} Gradient`, { colors: `accent${n}Grad` }, { preview: true })),
];
const smartArtStyleMenu: MenuItem[] = [
  heading("Best Match for Document"),
  ...([["flat", "Simple Fill"], ["subtle", "Subtle Effect"], ["intense", "Intense Effect"], ["outline", "White Outline"]] as const).map(([style, label]) => item("smartArt.style", label, { style }, { preview: true })),
  heading("3-D"),
  ...([["polished", "Polished"], ["inset", "Inset"], ["cartoon", "Cartoon"], ["powder", "Powder"], ["brick", "Brick Scene"]] as const).map(([style, label]) => item("smartArt.style", label, { style }, { preview: true })),
];
/** Shape Format › Edit Shape › Change Shape (`shape.change {preset}`): PowerPoint's common shapes. */
const changeShapeMenu: MenuItem[] = ([
  ["rect", "Rectangle"], ["roundRect", "Rounded Rectangle"], ["snip1Rect", "Snipped Rectangle"], ["ellipse", "Oval"], ["triangle", "Isosceles Triangle"],
  ["rtTriangle", "Right Triangle"], ["parallelogram", "Parallelogram"], ["trapezoid", "Trapezoid"], ["diamond", "Diamond"], ["pentagon", "Pentagon"],
  ["hexagon", "Hexagon"], ["octagon", "Octagon"], ["chevron", "Chevron"], ["rightArrow", "Right Arrow"], ["leftArrow", "Left Arrow"],
  ["star5", "Star: 5 Points"], ["heart", "Heart"], ["cloud", "Cloud"], ["wedgeRectCallout", "Speech Bubble: Rectangle"],
] as const).map(([preset, label]) => item("shape.change", label, { preset }));
/** Shape Format › Edit Shape › Smooth Corners (`shape.smoothCorners {smoothing}`). */
const smoothCornersMenu: MenuItem[] = [0, 25, 50, 75, 100].map((smoothing) => item("shape.smoothCorners", smoothing ? `${smoothing} %` : "None", { smoothing }));
/** Slide Master › Insert Placeholder (`master.insertPlaceholder {kind}`). */
const placeholderMenu: MenuItem[] = ([
  ["content", "Content", "textBox"], ["text", "Text", "textBox"], ["picture", "Picture", "picture"], ["chart", "Chart", "chart"], ["table", "Table", "insertTable"], ["media", "Media", "video"],
] as const).map(([kind, label, icon]) => item("master.insertPlaceholder", label, { kind }, { icon }));

/** Height / Width: the selected shape's frame, blank when the selected shapes differ. */
const size = (key: "w" | "h", label: string, keytip: string): NumberControl => ({
  type: "number", cmd: "shape.resize", label, keytip, unit: "length", step: 7.2, min: 1, width: 72,
  value: (s) => frameSize(s.format, key), apply: (pt) => ({ [key]: pt }),
});

const arrange = (): TabDef["groups"][number] => ({
  id: "arrange", title: "Arrange", icon: "position", priority: 1,
  controls: [
    stack(
      split("arrange.bringForward", [item("arrange.bringForward", "Bring Forward"), item("arrange.bringToFront", "Bring to Front")], { size: "small", label: "Bring Forward", icon: "bringForward", keytip: "AF" }),
      split("arrange.sendBackward", [item("arrange.sendBackward", "Send Backward"), item("arrange.sendToBack", "Send to Back")], { size: "small", label: "Send Backward", icon: "sendBackward", keytip: "AE" }),
      small("ui.pane", { label: "Selection Pane", icon: "selectionPane", params: { id: "selection" }, keytip: "AP" }),
    ),
    stack(
      menu("Align", (arrangeMenu.find((m) => m.kind === "submenu" && m.label === "Align") as { items: MenuItem[] }).items, { size: "small", icon: "alignObjects", cmd: "arrange.align", keytip: "AA" }),
      split("arrange.group", [item("arrange.group", "Group"), item("arrange.regroup", "Regroup"), item("arrange.ungroup", "Ungroup")], { size: "small", label: "Group", icon: "group", keytip: "G" }),
      menu("Rotate", [item("shape.rotate", "Rotate Right 90°", { by: 90 }), item("shape.rotate", "Rotate Left 90°", { by: -90 }), item("shape.flip", "Flip Vertical", { axis: "vertical" }), item("shape.flip", "Flip Horizontal", { axis: "horizontal" })], { size: "small", icon: "rotate", cmd: "shape.rotate", keytip: "AY" }),
    ),
  ],
});
const sizeGroup = (extra: TabDef["groups"][number]["controls"] = []): TabDef["groups"][number] => ({
  id: "size", title: "Size", icon: "size", priority: 2,
  launcher: { cmd: "shape.sizePosition", tip: "Size and Position" },
  controls: [...extra, stack(size("h", "Height", "SH"), size("w", "Width", "SW"))],
});
const altText = (): TabDef["groups"][number] => ({ id: "accessibility", title: "Accessibility", icon: "altText", controls: [big("shape.altText", { label: "Alt\nText", icon: "altText", keytip: "AT" })] });

export const shapeFormat: TabDef = {
  name: "Shape Format",
  keytip: "JD",
  contextual: "shape",
  groups: [
    {
      id: "insertShapes", title: "Insert Shapes", icon: "shapes", priority: 2,
      controls: [
        { type: "gallery", gallery: "pptx.shapes", rows: 3, tileWidth: 22, label: "Shapes", cmd: "shape.insert" },
        stack(
          menu("Edit Shape", [sub("Change Shape", changeShapeMenu, { icon: "editShape" }), item("shape.editPoints", "Edit Points"), sub("Smooth Corners", smoothCornersMenu)], { size: "icon", icon: "editShape", cmd: "shape.change", keytip: "E" }),
          small("insert.textBox", { size: "icon", label: "Text Box", icon: "textBox", keytip: "X" }),
          menu("Merge Shapes", ["union", "combine", "fragment", "intersect", "subtract"].map((op) => item("shape.merge", op[0].toUpperCase() + op.slice(1), { op })), { size: "icon", icon: "group", cmd: "shape.merge", keytip: "M" }),
        ),
      ],
    },
    {
      id: "shapeStyles", title: "Shape Styles", icon: "styles", priority: 3,
      launcher: { cmd: "ui.pane", params: { id: "formatShape" }, tip: "Format Shape" },
      controls: [
        { type: "gallery", gallery: "pptx.quickStyles", rows: 1, tileWidth: 34, label: "Shape Quick Styles", cmd: "shape.quickStyle" },
        stack(shapeFill, shapeOutline, menu("Shape Effects", effectsMenu, { size: "small", icon: "shapeEffects", cmd: "shape.effects", keytip: "SE" })),
      ],
    },
    {
      id: "wordArt", title: "WordArt Styles", icon: "wordArtStyles", priority: 1,
      controls: [
        stack(
          { ...fontColor, label: "Text Fill", icon: "textFill", keytip: "TI" },
          menu("Text Outline", [item("format.textOutline", "No Outline", { none: true }), item("format.textOutline", "Black", { color: "#000000" }), item("format.textOutline", "1 pt", { width: 1 })], { size: "small", icon: "textOutline", cmd: "format.textOutline", keytip: "TO" }),
          menu("Text Effects", [item("format.textWarp", "Arch", { preset: "textArchUp" }), item("format.textWarp", "Wave", { preset: "textWave1" }), item("format.textWarp", "No Transform", { preset: "none" }), sep, item("format.textTransparency", "50 % Transparent", { value: 0.5 }), item("format.textTransparency", "Opaque", { value: 0 })], { size: "small", icon: "textEffects", cmd: "format.textWarp", keytip: "TX" }),
        ),
      ],
    },
    altText(),
    arrange(),
    sizeGroup(),
  ],
};

export const pictureFormat: TabDef = {
  name: "Picture Format",
  keytip: "JP",
  contextual: "picture",
  groups: [
    {
      id: "adjust", title: "Adjust", icon: "pictureColor", priority: 2,
      controls: [
        big("picture.removeBackground", { label: "Remove\nBackground", icon: "removeBackground", keytip: "E" }),
        // Corrections: brightness, contrast and the rest in Format Picture (the Format Shape pane).
        big("picture.adjust", { cmd: "ui.pane", params: { id: "formatShape" }, label: "Corrections", icon: "corrections", keytip: "R" }),
        menu("Color", [heading("Recolor"), { kind: "gallery", gallery: "pptx.recolors" }, sep, item("picture.transparentColor", "Set Transparent Color")], { size: "large", icon: "pictureColor", cmd: "picture.recolor", keytip: "I", wide: true }),
        menu("Artistic\nEffects", artisticMenu, { size: "large", icon: "artisticEffects", cmd: "picture.artisticEffect", keytip: "X" }),
        stack(small("picture.compress", { cmd: "ui.dialog", params: { name: "pictureCompress" }, label: "Compress Pictures", icon: "compressPictures", keytip: "M" }), small("picture.change", { label: "Change Picture", icon: "changePicture", keytip: "G" }), small("picture.reset", { label: "Reset Picture", icon: "resetPicture", keytip: "Q" })),
      ],
    },
    {
      id: "pictureStyles", title: "Picture Styles", icon: "pictureStyles", priority: 3,
      controls: [{ type: "gallery", gallery: "pptx.pictureStyles", rows: 1, tileWidth: 44, label: "Picture Styles", cmd: "picture.style" }, stack({ ...shapeOutline, label: "Picture Border", icon: "pictureBorder" }, menu("Picture Effects", effectsMenu, { size: "small", icon: "shapeEffects", cmd: "shape.effects" }))],
    },
    altText(),
    arrange(),
    // Crop: the crop marks on the picture (the canvas drags them into `picture.crop`).
    sizeGroup([big("picture.crop", { cmd: "ui.crop", label: "Crop", icon: "crop", keytip: "C" })]),
  ],
};

const tableOption = (key: string, label: string) => ({ type: "check" as const, cmd: "table.options", label, checked: (s: EditorSnapshot) => ((s.commands["table.options"]?.value as Record<string, boolean> | undefined)?.[key] ?? key === "headerRow") || key === "bandedRows" && !s.commands["table.options"]?.value, apply: (on: boolean) => ({ [key]: on }) });

export const tableDesign: TabDef = {
  name: "Table Design",
  keytip: "JT",
  contextual: "table",
  groups: [
    { id: "options", title: "Table Style Options", icon: "tableProperties", controls: [stack(tableOption("headerRow", "Header Row"), tableOption("totalRow", "Total Row"), tableOption("bandedRows", "Banded Rows")), stack(tableOption("firstColumn", "First Column"), tableOption("lastColumn", "Last Column"), tableOption("bandedColumns", "Banded Columns"))] },
    {
      id: "styles", title: "Table Styles", icon: "tableStyles", priority: 3,
      controls: [
        menu("Table\nStyles", ["medium2-accent1", "light1-accent2", "dark1-tx1", "grid", "none"].map((style) => item("table.style", style, { style })), { size: "large", icon: "tableStyles", cmd: "table.style" }),
        stack({ type: "color", cmd: "table.cellFill", label: "Shading", icon: "tableShading", initial: "D9E2F3", remember: "pptx.cellFill", noneLabel: "No Fill", apply: (c) => (c ? { color: c.startsWith("#") ? c : `#${c}` } : { none: true }) }, menu("Borders", ["all", "outside", "inside", "none", "top", "bottom", "left", "right"].map((kind) => item("table.borders", `${kind[0].toUpperCase()}${kind.slice(1)} Borders`, { which: kind })), { size: "small", icon: "borderAll", cmd: "table.borders" })),
      ],
    },
    { id: "borders", title: "Draw Borders", icon: "drawTable", controls: [big("table.drawLine", { label: "Draw\nTable", icon: "drawTable" }), big("table.eraseLine", { label: "Eraser", icon: "tableEraser" })] },
  ],
};

export const tableLayout: TabDef = {
  name: "Table Layout",
  keytip: "JL",
  contextual: "table",
  groups: [
    {
      id: "rowsColumns", title: "Rows & Columns", icon: "insertAbove", priority: 3,
      controls: [
        menu("Delete", [item("table.deleteColumn", "Delete Columns"), item("table.deleteRow", "Delete Rows")], { size: "large", icon: "deleteTable", keytip: "D" }),
        big("table.insertRowAbove", { label: "Insert\nAbove", icon: "insertAbove", keytip: "A" }),
        stack(small("table.insertRowBelow", { label: "Insert Below", icon: "insertBelow", keytip: "BE" }), small("table.insertColumnLeft", { label: "Insert Left", icon: "insertLeft", keytip: "L" }), small("table.insertColumnRight", { label: "Insert Right", icon: "insertRight", keytip: "R" })),
      ],
    },
    { id: "merge", title: "Merge", icon: "mergeCells", controls: [big("table.merge", { label: "Merge\nCells", icon: "mergeCells", keytip: "M" }), big("table.split", { label: "Split\nCells", icon: "splitCells", keytip: "P" })] },
    {
      id: "cellSize", title: "Cell Size", icon: "autofit", priority: 2,
      controls: [
        stack(
          { type: "number", cmd: "table.rowHeight", label: "Height", unit: "length", step: 7.2, min: 1, width: 72, value: () => null, apply: (pt) => ({ height: pt }) },
          { type: "number", cmd: "table.columnWidth", label: "Width", unit: "length", step: 7.2, min: 1, width: 72, value: () => null, apply: (pt) => ({ width: pt }) },
        ),
        stack(small("table.distributeRows", { label: "Distribute Rows", icon: "distributeRows" }), small("table.distributeColumns", { label: "Distribute Columns", icon: "distributeColumns" })),
      ],
    },
    {
      id: "alignment", title: "Alignment", icon: "cellCenter",
      controls: [
        stack(row(...(["top", "middle", "bottom"] as const).map((v) => ico("table.cellAlign", { label: `Align ${v}`, icon: v === "top" ? "cellTopCenter" : v === "middle" ? "cellCenter" : "cellBottomCenter", params: { anchor: v } })))),
        big("table.cellMargins", { label: "Cell\nMargins", icon: "cellMargins" }),
      ],
    },
    arrange(),
  ],
};

export const chartDesign: TabDef = {
  name: "Chart Design",
  keytip: "JC",
  contextual: "chart",
  groups: [
    { id: "layouts", title: "Chart Layouts", icon: "chart", controls: [menu("Add Chart\nElement", (_s, editor) => chartElementsMenu(editor), { size: "large", icon: "chartTitle", cmd: "chart.options", keytip: "A" })] },
    { id: "data", title: "Data", icon: "editData", controls: [big("chart.data", { label: "Edit\nData", icon: "editData" })] },
    { id: "type", title: "Type", icon: "chartType", controls: [{ type: "gallery", gallery: "pptx.chartTypes", rows: 1, tileWidth: 40, label: "Change Chart Type", cmd: "chart.type" }] },
  ],
};

export const smartArtDesign: TabDef = {
  name: "SmartArt Design",
  keytip: "JS",
  contextual: "smartArt",
  groups: [
    {
      id: "create", title: "Create Graphic", icon: "addShape", priority: 2,
      controls: [
        big("smartArt.addNode", { label: "Add\nShape", icon: "addShape" }),
        stack(small("smartArt.promote", { label: "Promote", icon: "promote" }), small("smartArt.demote", { label: "Demote", icon: "demote" }), small("smartArt.removeNode", { label: "Remove", icon: "close" })),
        stack(small("smartArt.picture", { label: "Add Picture", icon: "picture" }), small("smartArt.nodes", { label: "Text Pane", icon: "textPane" }), small("smartArt.setNodes", { label: "Set Text…", icon: "textBox" })),
      ],
    },
    { id: "layouts", title: "Layouts", icon: "smartArtLayouts", controls: [{ type: "gallery", gallery: "pptx.smartArtLayouts", rows: 1, tileWidth: 44, label: "Layouts", cmd: "smartArt.layout" }] },
    { id: "styles", title: "SmartArt Styles", icon: "changeColors", controls: [menu("Change\nColors", smartArtColorsMenu, { size: "large", icon: "changeColors", cmd: "smartArt.colors", keytip: "C" }), menu("Style", smartArtStyleMenu, { size: "large", icon: "styles", cmd: "smartArt.style", keytip: "S" })] },
    { id: "reset", title: "Reset", icon: "resetGraphic", controls: [stack(small("smartArt.toShapes", { label: "Convert to Shapes", icon: "convert" }), small("smartArt.toText", { label: "Convert to Text", icon: "normalText" }))] },
  ],
};

export const playback: TabDef = {
  name: "Playback",
  keytip: "JN",
  contextual: "media",
  groups: [
    { id: "preview", title: "Preview", icon: "play", controls: [split("media.play", [item("media.pause", "Pause"), item("media.stop", "Stop")], { size: "large", label: "Play", icon: "play" })] },
    { id: "editing", title: "Editing", icon: "video", controls: [big("ui.dialog", { label: "Trim\nMedia", icon: "video", params: { name: "trim" }, about: "media.options", keytip: "T" })] },
    { id: "options", title: "Options", icon: "gear", controls: [big("media.options", { cmd: "ui.dialog", params: { name: "mediaOptions" }, label: "Media\nOptions", icon: "gear" }), big("media.posterFrame", { label: "Poster\nFrame", icon: "picture", params: {} })] },
  ],
};

export const slideMaster: TabDef = {
  name: "Slide Master",
  keytip: "M",
  contextual: "slideMaster",
  groups: [
    {
      id: "edit", title: "Edit Master", icon: "slideMaster", priority: 2,
      controls: [
        big("master.insertLayout", { label: "Insert\nLayout", icon: "newSlide" }),
        stack(small("master.deleteLayout", { label: "Delete", icon: "deleteSlide" }), small("master.renameLayout", { cmd: "ui.dialog", params: { name: "renameLayout" }, label: "Rename", icon: "editing" }), small("master.preserve", { label: "Preserve", icon: "pin" })),
      ],
    },
    { id: "layout", title: "Master Layout", icon: "slideLayout", controls: [big("master.placeholders", { cmd: "ui.dialog", params: { name: "masterLayout" }, label: "Master\nLayout", icon: "slideLayout" }), menu("Insert\nPlaceholder", placeholderMenu, { size: "large", icon: "textBox", cmd: "master.insertPlaceholder" })] },
    { id: "close", title: "Close", icon: "close", controls: [big("view.closeMaster", { label: "Close\nMaster View", icon: "close" })] },
  ],
};

export const handoutMaster: TabDef = {
  name: "Handout Master", keytip: "HM", contextual: "handoutMaster",
  groups: [
    { id: "placeholders", title: "Placeholders", icon: "handoutMaster", controls: [big("handout.placeholders", { cmd: "ui.dialog", params: { name: "handoutPlaceholders" }, label: "Placeholders", icon: "handoutMaster" })] },
    { id: "close", title: "Close", icon: "close", controls: [big("view.closeMaster", { label: "Close\nMaster View", icon: "close" })] },
  ],
};
export const notesMaster: TabDef = {
  name: "Notes Master", keytip: "NM", contextual: "notesMaster",
  groups: [
    { id: "placeholders", title: "Placeholders", icon: "notesMaster", controls: [big("notes.placeholders", { cmd: "ui.dialog", params: { name: "notesPlaceholders" }, label: "Placeholders", icon: "notesMaster" })] },
    { id: "close", title: "Close", icon: "close", controls: [big("view.closeMaster", { label: "Close\nMaster View", icon: "close" })] },
  ],
};
