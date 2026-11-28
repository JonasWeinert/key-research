// Draw, Design and Layout (crates/ui-egui/src/ribbon/{draw,design,layout,arrange}.rs).
import { HIGHLIGHTS } from "../colors";
import { big, dialog, dialogFor, extra, heading, item, menu, sep, small, split, stack, sub, toggle, valueIs, type ColorControl, type MenuItem, type Read, type NumberControl, type TabDef } from "../model";
import { pageBorderItems, paletteItem, weightItems } from "../samples";

const PAPER: [string, string][] = [
  ["Letter", "8.5″ × 11″"], ["Legal", "8.5″ × 14″"], ["Executive", "7.25″ × 10.5″"], ["Tabloid", "11″ × 17″"],
  ["A3", "29.7 cm × 42 cm"], ["A4", "21 cm × 29.7 cm"], ["A5", "14.8 cm × 21 cm"], ["B4 (JIS)", "25.7 cm × 36.4 cm"], ["B5 (JIS)", "18.2 cm × 25.7 cm"],
  ["Envelope #10", "4.13″ × 9.5″"], ["Envelope DL", "11 cm × 22 cm"], ["Envelope C5", "16.2 cm × 22.9 cm"],
];

const columnsIs = (preset: string): Read<boolean> => (s) => (s.commands["layout.columns"]?.value as { preset?: string } | undefined)?.preset === preset;

export const marginsMenu: MenuItem[] = [
  ...([
    ["normal", "Normal", "2.54 cm all round"], ["narrow", "Narrow", "1.27 cm all round"], ["moderate", "Moderate", "2.54 cm × 1.91 cm"],
    ["wide", "Wide", "2.54 cm × 5.08 cm"], ["mirrored", "Mirrored", "Inside 3.18 cm, outside 2.54 cm"], ["office2003", "Office 2003 Default", "2.54 cm × 3.18 cm"],
  ] as const).map(([preset, label, hint]) => item("layout.margins", label, { preset }, { icon: "margins", tip: hint, checked: (s) => (s.commands["layout.margins"]?.value as { preset?: string } | undefined)?.preset === preset, preview: true })),
  sep,
  dialog("pageSetup", "Custom Margins…", { tab: "margins" }),
];
export const orientationMenu: MenuItem[] = [
  item("layout.orientation", "Portrait", { value: "portrait" }, { icon: "portrait", checked: (s) => s.commands["layout.orientation"]?.value !== "landscape" }),
  item("layout.orientation", "Landscape", { value: "landscape" }, { icon: "landscape", checked: valueIs("layout.orientation", "landscape") }),
];
export const sizeMenu: MenuItem[] = [
  ...PAPER.map(([name, dims]) => item("layout.size", name, { name }, { shortcut: dims, checked: (s) => (s.commands["layout.size"]?.value as { name?: string } | undefined)?.name === name, preview: true })),
  sep,
  dialog("pageSetup", "More Paper Sizes…", { tab: "paper" }),
];
export const columnsMenu: MenuItem[] = [
  item("layout.columns", "One", { count: 1 }, { icon: "columnsOne", checked: columnsIs("one"), preview: true }),
  item("layout.columns", "Two", { count: 2 }, { icon: "columns", checked: columnsIs("two"), preview: true }),
  item("layout.columns", "Three", { count: 3 }, { icon: "columnsThree", checked: columnsIs("three"), preview: true }),
  item("layout.columns", "Left", { preset: "left" }, { icon: "columnsLeft", checked: columnsIs("left"), preview: true }),
  item("layout.columns", "Right", { preset: "right" }, { icon: "columnsRight", checked: columnsIs("right"), preview: true }),
  sep,
  dialog("columns", "More Columns…"),
];
export const breaksMenu: MenuItem[] = [
  heading("Page Breaks"),
  item("layout.break", "Page", { kind: "page" }, { icon: "pageBreak", tip: "Mark the point at which one page ends and the next page begins." }),
  item("layout.break", "Column", { kind: "column" }, { icon: "columnBreak", tip: "Text after the break starts in the next column." }),
  item("layout.break", "Text Wrapping", { kind: "textWrapping" }, { tip: "Separate text around objects on web pages, such as caption text from body text." }),
  heading("Section Breaks"),
  item("layout.break", "Next Page", { kind: "nextPage" }, { icon: "sectionBreak", tip: "Insert a section break and start the new section on the next page." }),
  item("layout.break", "Continuous", { kind: "continuous" }, { icon: "sectionBreak", tip: "Insert a section break and start the new section on the same page." }),
  item("layout.break", "Even Page", { kind: "evenPage" }, { icon: "sectionBreak" }),
  item("layout.break", "Odd Page", { kind: "oddPage" }, { icon: "sectionBreak" }),
];
const lineNumbersMenu: MenuItem[] = [
  ...([["none", "None"], ["continuous", "Continuous"], ["restartPage", "Restart Each Page"], ["restartSection", "Restart Each Section"]] as const).map(([value, label]) =>
    item("layout.lineNumbers", label, { value }, { checked: (s) => (value === "none" ? s.commands["layout.lineNumbers"]?.checked === false : (s.commands["layout.lineNumbers"]?.value as { restart?: string } | null | undefined)?.restart === value) })),
  sep,
  dialog("lineNumbers", "Line Numbering Options…"),
];
const hyphenationMenu: MenuItem[] = [
  item("layout.hyphenation", "Automatic", { value: true }, { checked: (s) => s.commands["layout.hyphenation"]?.checked === true }),
  item("layout.hyphenation", "None", { value: false }, { checked: (s) => s.commands["layout.hyphenation"]?.checked === false }),
  dialogFor("layout.manualHyphenation", "manualHyphenation", "Manual…"),
  sep,
  dialog("hyphenation", "Hyphenation Options…"),
];
export const textDirectionMenu = (cmd: string): MenuItem[] => [
  item(cmd, "Horizontal", { value: "horizontal" }, { checked: (s) => (s.commands[cmd]?.value ?? "horizontal") === "horizontal" }),
  item(cmd, "Rotate all text 90°", { value: "down" }, { checked: valueIs(cmd, "down") }),
  item(cmd, "Rotate all text 270°", { value: "up" }, { checked: valueIs(cmd, "up") }),
];

// ── arrange (shared with Picture and Shape Format) ─────────────────────
export const positionMenu: MenuItem[] = [
  item("arrange.wrap", "In Line with Text", { wrap: "inline" }),
  heading("With Text Wrapping"),
  ...(["topLeft", "topCenter", "topRight", "middleLeft", "middleCenter", "middleRight", "bottomLeft", "bottomCenter", "bottomRight"] as const).map((preset) =>
    item("arrange.position", `Position ${preset.replace(/([A-Z])/g, " $1").replace(/^./, (c) => c.toUpperCase())}`, { preset }, { preview: true })),
  sep,
  dialog("pictureSize", "More Layout Options…", { tab: "position" }),
];
export const wrapMenu: MenuItem[] = [
  ...([["inline", "In Line with Text"], ["square", "Square"], ["tight", "Tight"], ["through", "Through"], ["topAndBottom", "Top and Bottom"], ["behindText", "Behind Text"], ["inFrontOfText", "In Front of Text"]] as const).map(([wrap, label]) =>
    item("arrange.wrap", label, { wrap }, { icon: "wrapText", checked: valueIs("arrange.wrap", wrap) })),
  sep,
  sub("Wrap Text Sides", ([["bothSides", "Both Sides"], ["left", "Left Only"], ["right", "Right Only"], ["largest", "Largest Only"]] as const).map(([side, label]) => item("arrange.wrapText", label, { side }))),
  item("arrange.moveWithText", "Move with Text", { value: true }, { checked: (s) => s.commands["arrange.moveWithText"]?.checked === true }),
  item("arrange.moveWithText", "Fix Position on Page", { value: false }, { checked: (s) => s.commands["arrange.moveWithText"]?.checked === false }),
  sep,
  dialog("pictureSize", "More Layout Options…", { tab: "wrap" }),
];
export const alignMenu: MenuItem[] = [
  item("arrange.align", "Align Left", { value: "left" }),
  item("arrange.align", "Align Center", { value: "center" }),
  item("arrange.align", "Align Right", { value: "right" }),
];
export const rotateMenu: MenuItem[] = [
  item("arrange.rotate", "Rotate Right 90°", { direction: "right" }),
  item("arrange.rotate", "Rotate Left 90°", { direction: "left" }),
  item("arrange.rotate", "Flip Vertical", { direction: "flipVertical" }),
  item("arrange.rotate", "Flip Horizontal", { direction: "flipHorizontal" }),
  sep,
  dialog("pictureSize", "More Rotation Options…", { tab: "size" }),
];
export const groupMenu: MenuItem[] = [item("arrange.group", "Group"), item("arrange.ungroup", "Ungroup")];
export const arrangeGroup = (id: string) => ({
  id, title: "Arrange", icon: "position" as const,
  controls: [
    menu("Position", positionMenu, { size: "large" as const, icon: "position" as const, cmd: "arrange.position", keytip: "PO" }),
    menu("Wrap\nText", wrapMenu, { size: "large" as const, icon: "wrapText" as const, cmd: "arrange.wrap", keytip: "TW" }),
    stack(
      small("arrange.bringForward", { label: "Bring Forward", keytip: "AF" }),
      small("arrange.sendBackward", { label: "Send Backward", keytip: "AE" }),
      small("arrange.selectionPane", { label: "Selection Pane", keytip: "AP" }),
    ),
    stack(
      menu("Align", alignMenu, { size: "icon" as const, icon: "alignObjects" as const, cmd: "arrange.align", keytip: "AA" }),
      menu("Group", groupMenu, { size: "icon" as const, icon: "group" as const, cmd: "arrange.group", keytip: "G" }),
      menu("Rotate", rotateMenu, { size: "icon" as const, icon: "rotate" as const, cmd: "arrange.rotate", keytip: "AY" }),
    ),
  ],
});

// ── Draw ─────────────────────────────────────────────────────────────
const penColor = (tool: string): ColorControl => ({
  type: "color", cmd: `draw.${tool}`, label: "Color", icon: tool === "highlighter" ? "highlighter" : tool === "pencil" ? "pencil" : "pen", initial: tool === "highlighter" ? "FFFF00" : "000000",
  remember: `pen.${tool}`, apply: (c) => ({ color: c ?? "000000" }),
});

export const draw: TabDef = {
  name: "Draw",
  keytip: "JI",
  groups: [
    {
      id: "drawingTools", title: "Drawing Tools", icon: "pen", priority: 2,
      controls: [
        toggle("draw.select", { size: "large", label: "Select", icon: "select", keytip: "S" }),
        split("draw.lasso", [
          item("draw.lasso", "Lasso Select", {}),
          item("draw.lassoDelete", "Delete Selected Ink"),
          sub("Recolor Selected Ink", [paletteItem("draw.lassoColor", "lassoColor", (c) => ({ color: c ?? "000000" }))]),
          item("draw.lasso", "Clear Ink Selection", { clear: true }),
        ], { size: "large", label: "Lasso\nSelect", icon: "lasso", toggle: true, keytip: "L" }),
        toggle("draw.eraser", { size: "large", label: "Eraser", icon: "eraser", keytip: "E" }),
        { type: "gallery", gallery: "pens", label: "Pens", rows: 1, tileWidth: 34 },
        stack(
          penColor("pen"),
          menu("Thickness", ["pen", "pencil", "highlighter"].flatMap((t, i) => [...(i ? [sep] : []), heading(t[0].toUpperCase() + t.slice(1)), ...weightItems(`draw.${t}`, (w) => ({ width: w }))]), { size: "small", icon: "shapeOutline" }),
        ),
        menu("Add\nPen", [item("draw.addPen", "Pen", { kind: "pen" }, { icon: "pen" }), item("draw.addPen", "Pencil", { kind: "pencil" }, { icon: "pencil" }), item("draw.addPen", "Highlighter", { kind: "highlighter", color: HIGHLIGHTS[0].hex }, { icon: "highlighter" })], { size: "large", icon: "addPen", cmd: "draw.addPen", keytip: "AP" }),
      ],
    },
    {
      id: "convert", title: "Convert", icon: "inkToShape",
      controls: [
        toggle("draw.inkToShape", { size: "large", label: "Ink to\nShape", keytip: "IS" }),
        big("draw.convertInk", { label: "Convert to\nShapes", icon: "inkToShape", when: (s) => s.commands["draw.convertInk"]?.enabled === true }),
        big("draw.inkToMath", { label: "Ink to\nMath", cmd: "ui.dialog", params: { name: "inkEquation" }, icon: "inkToMath", keytip: "IM" }),
      ],
    },
    { id: "insert", title: "Insert", icon: "canvas", controls: [big("insert.canvas", { label: "Drawing\nCanvas", keytip: "C" })] },
    { id: "replay", title: "Replay", icon: "inkReplay", controls: [toggle("draw.replay", { size: "large", label: "Ink\nReplay", keytip: "R" })] },
  ],
};

// ── Design ───────────────────────────────────────────────────────────
const spacingMenu: MenuItem[] = [
  ...([["default", "Default"], ["none", "No Paragraph Space"], ["compact", "Compact"], ["tight", "Tight"], ["open", "Open"], ["relaxed", "Relaxed"], ["double", "Double"]] as const).map(([value, label]) =>
    item("design.paragraphSpacing", label, { value }, { checked: valueIs("design.paragraphSpacing", value), preview: true })),
  sep,
  dialog("paragraph", "Custom Paragraph Spacing…"),
];

export const design: TabDef = {
  name: "Design",
  keytip: "D",
  groups: [
    {
      id: "themes", title: "Themes", icon: "themes",
      controls: [menu("Themes", [{ kind: "gallery", gallery: "themes" }, sep, item("design.theme", "Reset to the Theme from Template", { name: "Craft" })], { size: "large", icon: "themes", cmd: "design.theme", keytip: "TH", wide: true })],
    },
    {
      id: "documentFormatting", title: "Document Formatting", icon: "styleSet", priority: 2,
      controls: [
        { type: "gallery", gallery: "styleSets", label: "Style Sets", rows: 1, footer: [item("design.styleSet", "Reset to the Default Style Set", { name: "default" })] },
        stack(
          menu("Colors", [{ kind: "gallery", gallery: "themeColors" }], { size: "small", icon: "themeColors", cmd: "design.themeColors", keytip: "TC" }),
          menu("Fonts", [{ kind: "gallery", gallery: "themeFonts" }, sep, item("design.scaleFontSizes", "Increase All Font Sizes", { percent: 10 }), item("design.scaleFontSizes", "Decrease All Font Sizes", { percent: -10 })], { size: "small", icon: "themeFonts", cmd: "design.themeFonts", keytip: "TF" }),
        ),
        stack(
          menu("Paragraph Spacing", spacingMenu, { size: "small", icon: "paragraphSpacing", cmd: "design.paragraphSpacing", keytip: "PS" }),
          small("design.effects", { label: "Effects", keytip: "TE" }),
          small("design.setDefault", { label: "Set as Default", keytip: "SD" }),
        ),
      ],
    },
    {
      id: "pageBackground", title: "Page Background", icon: "pageColor", priority: 1,
      controls: [
        menu("Watermark", [
          heading("Confidential"),
          item("design.watermark", "CONFIDENTIAL", { text: "CONFIDENTIAL", diagonal: true }, { preview: true }),
          item("design.watermark", "DO NOT COPY", { text: "DO NOT COPY", diagonal: true }, { preview: true }),
          heading("Disclaimers"),
          item("design.watermark", "DRAFT", { text: "DRAFT", diagonal: true }, { preview: true }),
          item("design.watermark", "SAMPLE", { text: "SAMPLE", diagonal: true }, { preview: true }),
          heading("Urgent"),
          item("design.watermark", "ASAP", { text: "ASAP", diagonal: true }, { preview: true }),
          item("design.watermark", "URGENT", { text: "URGENT", diagonal: true }, { preview: true }),
          sep,
          dialog("watermark", "Custom Watermark…"),
          item("design.watermark", "Remove Watermark", { remove: true }),
        ], { size: "large", icon: "watermark", cmd: "design.watermark", keytip: "PW" }),
        menu("Page\nColor", [paletteItem("design.pageColor", "pageColor", (c) => ({ color: c }), { noneLabel: "No Color" })], { size: "large", icon: "pageColor", cmd: "design.pageColor", keytip: "PC" }),
        split("design.pageBorders", pageBorderItems, { size: "large", label: "Page\nBorders", params: { kind: "box" }, keytip: "PB" }),
      ],
    },
  ],
};

// ── Layout ───────────────────────────────────────────────────────────
const num = (label: string, cmd: string, key: string, apply: (v: number) => unknown, icon: NumberControl["icon"], pt = false): NumberControl => ({
  type: "number", label, cmd, icon, unit: pt ? "pt" : "length", apply, value: (s) => extra<Record<string, number>>(s, "para")?.[key] ?? null, min: pt ? 0 : -1584,
});

export const layout: TabDef = {
  name: "Layout",
  keytip: "P",
  groups: [
    {
      id: "pageSetup", title: "Page Setup", icon: "margins", priority: 3,
      launcher: { cmd: "layout.pageSetup", tip: "Page Setup" },
      controls: [
        menu("Text\nDirection", textDirectionMenu("layout.textDirection"), { size: "large", icon: "textDirection", cmd: "layout.textDirection", keytip: "D" }),
        menu("Margins", marginsMenu, { size: "large", icon: "margins", cmd: "layout.margins", keytip: "M" }),
        menu("Orientation", orientationMenu, { size: "large", icon: "orientation", cmd: "layout.orientation", keytip: "O" }),
        menu("Size", sizeMenu, { size: "large", icon: "size", cmd: "layout.size", keytip: "SZ" }),
        menu("Columns", columnsMenu, { size: "large", icon: "columns", cmd: "layout.columns", keytip: "J" }),
        stack(
          menu("Breaks", breaksMenu, { size: "small", icon: "breaks", cmd: "layout.break", keytip: "B" }),
          menu("Line Numbers", lineNumbersMenu, { size: "small", icon: "lineNumbers", cmd: "layout.lineNumbers", keytip: "LN" }),
          menu("Hyphenation", hyphenationMenu, { size: "small", icon: "hyphenation", cmd: "layout.hyphenation", keytip: "H" }),
        ),
        big("layout.fitOnePage", { label: "Fit\nOne Page", keytip: "FO" }),
      ],
    },
    {
      id: "paragraph", title: "Paragraph", icon: "indentLeft", priority: 2,
      launcher: { cmd: "para.dialog", tip: "Paragraph settings" },
      controls: [
        stack(
          num("Left", "para.indents", "left", (v) => ({ left: v }), "indentLeft"),
          num("Right", "para.indents", "right", (v) => ({ right: v }), "indentRight"),
        ),
        stack(
          num("Before", "para.spacing", "before", (v) => ({ before: v }), "spaceBefore", true),
          num("After", "para.spacing", "after", (v) => ({ after: v }), "spaceAfter", true),
        ),
      ],
    },
    arrangeGroup("arrange"),
  ],
};
