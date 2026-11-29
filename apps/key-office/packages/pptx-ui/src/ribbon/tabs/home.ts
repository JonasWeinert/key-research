// Home and Insert (crates/ui-egui/src/ribbon/{home,insert}.rs): DeckCraft's command ids, the
// groups PowerPoint has, Key's look.
import { big, dialogFor, heading, ico, item, menu, row, sep, small, split, stack, sub, type ColorControl, type MenuItem, type Read, type TabDef } from "@key/office-kit/ribbon/model";
import { HIGHLIGHTS } from "@key/office-kit/ribbon/colors";
import { DASHES } from "@key/office-kit/panes/fill-line";
import type { EditorController, EditorSnapshot } from "@key/office-kit/state/editor";
import { LAYOUTS } from "../galleries";
import { TableGrid } from "../../dialogs/design/table-grid";
import {
  anchorIs, capsOf, characterSpacingIs, columnsAre, dashIs, deckUnderline, directionIs, effectsOn, fillColor, highlightColor, lineColor, lineSpacingIs, lineWidthIs, noEffects,
  pressed, shapeOf, textColor, type EffectKey,
} from "./format-state";

/** Pressed from the formatting (not where the selection is mixed), else from the command state. */
export const fmt = (cmd: string, key: keyof EditorSnapshot["format"]): Read<boolean> => pressed(cmd, key);
const alignIs = (a: string): Read<boolean> => (s) => s.format.align === a;

export const pasteMenu: MenuItem[] = [
  item("edit.paste", "Use Destination Theme", undefined, { icon: "paste" }),
  item("edit.pasteSpecial", "Keep Source Formatting", { as: "keepSource" }, { icon: "pasteMerge" }),
  item("edit.pasteText", "Keep Text Only", undefined, { icon: "pasteText" }),
  sep,
  item("edit.pasteSpecial", "Paste Special…"),
];

export const newSlideMenu: MenuItem[] = [
  heading("Office Theme"),
  { kind: "gallery", gallery: "pptx.newSlide" },
  sep,
  item("slide.duplicate", "Duplicate Selected Slides", undefined, { icon: "duplicateSlide" }),
  item("slide.fromOutline", "Slides from Outline…", undefined, { icon: "outlineSlides" }),
  item("slide.reuse", "Reuse Slides…", undefined, { icon: "duplicateSlide" }),
];
export const layoutMenu: MenuItem[] = [heading("Office Theme"), { kind: "gallery", gallery: "pptx.layouts" }];
/** The section the current slide is in (Remove Section acts on it, as in PowerPoint). */
function currentSection(editor: EditorController): number | null {
  const d = (editor as EditorController & { deck?: { slides: { section: number | null }[]; current: number } }).deck;
  return d?.slides[d.current]?.section ?? null;
}
export const sectionMenu: MenuItem[] = [
  item("section.add", "Add Section", undefined, { icon: "section" }),
  item("section.rename", "Rename Section…"),
  {
    cmd: "section.remove",
    label: "Remove Section",
    action: (e) => {
      const index = currentSection(e);
      if (index === null) e.host.notify?.("The current slide isn't in a section.", "info");
      else void e.run("section.remove", { index }).catch((err: unknown) => e.host.notify?.(err instanceof Error ? err.message : String(err), "error"));
    },
  },
  item("section.removeAll", "Remove All Sections"),
];

/** Small Caps / All Caps (`format.caps`): checked from the selection, a checked one turns caps off. */
const capsItem = (caps: "small" | "all", label: string): MenuItem =>
  item("format.caps", label, { caps }, {
    checked: (s) => capsOf(s.format) === caps,
    action: (e) => void e.run("format.caps", { caps: capsOf(e.state.format) === caps ? "none" : caps }).catch((err: unknown) => e.host.notify?.(err instanceof Error ? err.message : String(err), "error")),
  });
export const caseMenu: MenuItem[] = [
  item("format.case", "Sentence case.", { mode: "sentence" }),
  item("format.case", "lowercase", { mode: "lower" }),
  item("format.case", "UPPERCASE", { mode: "upper" }),
  item("format.case", "Capitalize Each Word", { mode: "title" }),
  item("format.case", "tOGGLE cASE", { mode: "toggle" }),
  sep,
  capsItem("small", "Small Caps"),
  capsItem("all", "All Caps"),
];
export const spacingMenu: MenuItem[] = [
  ...([["Very Tight", -3], ["Tight", -1.5], ["Normal", 0], ["Loose", 3], ["Very Loose", 6]] as const).map(([label, pt]) => item("format.spacing", label, { pt }, { checked: characterSpacingIs(pt) })),
  sep,
  item("format.fontDialog", "More Spacing…", { tab: "advanced" }),
];
/** Checked when the selection's underline (the DOCX protocol's name) is DeckCraft's `style`. */
const underlineIs = (style: string): Read<boolean> => (s) => deckUnderline(s.format.underline) === style;
export const underlineMenu: MenuItem[] = [
  item("format.underline", "Underline", { on: true, style: "sng" }, { icon: "underline", checked: underlineIs("sng") }),
  item("format.underline", "Double Underline", { on: true, style: "dbl" }, { icon: "doubleUnderline", checked: underlineIs("dbl") }),
  item("format.underline", "Thick Underline", { on: true, style: "heavy" }, { checked: underlineIs("heavy") }),
  item("format.underline", "Dotted Underline", { on: true, style: "dotted" }, { checked: underlineIs("dotted") }),
  item("format.underline", "Dashed Underline", { on: true, style: "dash" }, { checked: underlineIs("dash") }),
  item("format.underline", "Wavy Underline", { on: true, style: "wavy" }, { checked: underlineIs("wavy") }),
  sep,
  item("format.underline", "No Underline", { on: false }, { checked: underlineIs("none") }),
];
export const bulletsMenu: MenuItem[] = [
  item("format.bullets", "None", { on: false }),
  ...["•", "○", "■", "□", "◆", "➢", "✓", "–"].map((char) => item("format.bullets", `${char}  Bullet`, { on: true, char })),
  sep,
  dialogFor("format.bullets", "bullets", "Bullets and Numbering…", { tab: "bulleted" }),
];
export const numberingMenu: MenuItem[] = [
  item("format.numbering", "None", { on: false }),
  item("format.numbering", "1. 2. 3.", { on: true, scheme: "arabicPeriod" }),
  item("format.numbering", "1) 2) 3)", { on: true, scheme: "arabicParenR" }),
  item("format.numbering", "I. II. III.", { on: true, scheme: "romanUcPeriod" }),
  item("format.numbering", "i. ii. iii.", { on: true, scheme: "romanLcPeriod" }),
  item("format.numbering", "A. B. C.", { on: true, scheme: "alphaUcPeriod" }),
  item("format.numbering", "a) b) c)", { on: true, scheme: "alphaLcParenR" }),
  item("format.numbering", "a. b. c.", { on: true, scheme: "alphaLcPeriod" }),
  sep,
  dialogFor("format.numbering", "bullets", "Bullets and Numbering…", { tab: "numbered" }),
];
export const lineSpacingMenu: MenuItem[] = [
  ...[1.0, 1.5, 2.0, 2.5, 3.0].map((v) => item("format.lineSpacing", v.toFixed(1), { lines: v }, { checked: lineSpacingIs(v) })),
  sep,
  item("format.paragraphDialog", "Line Spacing Options…"),
];
export const directionMenu: MenuItem[] = [
  item("format.direction", "Horizontal", { dir: "horizontal" }, { checked: directionIs("horizontal") }),
  item("format.direction", "Rotate all text 90°", { dir: "rotate90" }, { checked: directionIs("rotate90") }),
  item("format.direction", "Rotate all text 270°", { dir: "rotate270" }, { checked: directionIs("rotate270") }),
  item("format.direction", "Stacked", { dir: "stacked" }, { checked: directionIs("stacked") }),
];
export const anchorMenu: MenuItem[] = [
  item("format.anchor", "Top", { anchor: "top" }, { icon: "cellTopCenter", checked: anchorIs("top") }),
  item("format.anchor", "Middle", { anchor: "middle" }, { icon: "cellCenter", checked: anchorIs("middle") }),
  item("format.anchor", "Bottom", { anchor: "bottom" }, { icon: "cellBottomCenter", checked: anchorIs("bottom") }),
];
export const columnsMenu: MenuItem[] = [
  ...[1, 2, 3].map((count) => item("format.columns", count === 1 ? "One Column" : `${count === 2 ? "Two" : "Three"} Columns`, { count }, { icon: count === 1 ? "columnsOne" : count === 2 ? "columns" : "columnsThree", checked: columnsAre(count) })),
  sep,
  // With neither count nor spacing the engine asks for its Columns dialog.
  item("format.columns", "More Columns…", {}),
];

/** Action Buttons: each draws the button, then Action Settings opens for it, as PowerPoint does. */
const ACTION_BUTTONS: [string, string][] = [
  ["back", "Back or Previous"], ["forward", "Forward or Next"], ["beginning", "Beginning"], ["end", "End"], ["home", "Home"], ["information", "Information"],
  ["return", "Return"], ["movie", "Video"], ["document", "Document"], ["sound", "Sound"], ["help", "Help"], ["custom", "Blank"],
];
export const actionButtonMenu: MenuItem[] = [
  heading("Action Buttons"),
  ...ACTION_BUTTONS.map(([kind, label]) =>
    item("insert.actionButton", label, { kind }, {
      action: (e) =>
        void e.run("insert.actionButton", { kind }).then(
          () => e.openDialog("action", {}),
          () => undefined,
        ),
    }),
  ),
  sep,
  item("shape.action", "Action Settings…", undefined, { icon: "actionButton" }),
];

export const arrangeMenu: MenuItem[] = [
  heading("Order Objects"),
  item("arrange.bringToFront", "Bring to Front", undefined, { icon: "bringForward" }),
  item("arrange.sendToBack", "Send to Back", undefined, { icon: "sendBackward" }),
  item("arrange.bringForward", "Bring Forward", undefined, { icon: "bringForward" }),
  item("arrange.sendBackward", "Send Backward", undefined, { icon: "sendBackward" }),
  heading("Group Objects"),
  item("arrange.group", "Group", undefined, { icon: "group" }),
  item("arrange.ungroup", "Ungroup"),
  item("arrange.regroup", "Regroup"),
  heading("Position Objects"),
  sub("Align", [
    ...(["left", "center", "right", "top", "middle", "bottom"] as const).map((edge) => item("arrange.align", `Align ${edge[0].toUpperCase()}${edge.slice(1)}`, { edge })),
    sep,
    item("arrange.distribute", "Distribute Horizontally", { dir: "horizontal" }),
    item("arrange.distribute", "Distribute Vertically", { dir: "vertical" }),
  ], { icon: "alignObjects" }),
  sub("Rotate", [
    item("arrange.rotateRight", "Rotate Right 90°"),
    item("arrange.rotateLeft", "Rotate Left 90°"),
    item("arrange.flipVertical", "Flip Vertical"),
    item("arrange.flipHorizontal", "Flip Horizontal"),
  ], { icon: "rotate" }),
  sep,
  item("ui.pane", "Selection Pane…", { id: "selection" }, { icon: "selectionPane" }),
];

export const fontColor: ColorControl = {
  type: "color", cmd: "format.color", label: "Font Color", icon: "fontColor", keytip: "FC", initial: "C00000", remember: "pptx.fontColor", current: textColor,
  autoLabel: "Automatic", apply: (c) => ({ color: c && c !== "auto" ? (c.startsWith("#") ? c : `#${c}`) : "tx1" }),
};
export const highlight: ColorControl = {
  type: "color", cmd: "format.highlight", label: "Text Highlight Color", icon: "highlight", keytip: "I", initial: "yellow", remember: "pptx.highlight",
  palette: "highlight", noneLabel: "No Color", current: highlightColor,
  // The palette's ids are Word's (brightGreen, gray50…); DeckCraft takes any colour as hex.
  apply: (c) => (c && c !== "none" ? { color: `#${HIGHLIGHTS.find((h) => h.id === c)?.hex ?? c.replace("#", "")}` } : {}),
};
export const shapeFill: ColorControl = {
  type: "color", cmd: "shape.fill", label: "Shape Fill", icon: "shapeFill", keytip: "SF", initial: "4472C4", remember: "pptx.shapeFill",
  noneLabel: "No Fill", current: fillColor, apply: (c) => (c ? { color: c.startsWith("#") ? c : `#${c}` } : { none: true }),
};
export const shapeOutline: ColorControl = {
  type: "color", cmd: "shape.line", label: "Shape Outline", icon: "shapeOutline", keytip: "SO", initial: "2F528F", remember: "pptx.shapeLine",
  noneLabel: "No Outline", current: lineColor, apply: (c) => (c ? { color: c.startsWith("#") ? c : `#${c}` } : { none: true }),
  extra: [
    sep,
    sub("Weight", [0.25, 0.5, 0.75, 1, 1.5, 2.25, 3, 4.5, 6].map((w) => item("shape.line", `${w} pt`, { width: w }, { checked: lineWidthIs(w) }))),
    sub("Dashes", ["solid", "dot", "sysDot", "dash", "dashDot", "lgDash", "sysDash"].map((dash) => item("shape.line", String(DASHES.find((d) => d.value === dash)?.label ?? dash), { dash }, { checked: dashIs(dash) }))),
  ],
};
/** One Shape Effects row: checked while the selected shapes have it; a checked row takes it off. */
const effect = (key: EffectKey, label: string, on: Record<string, unknown>, off: Record<string, unknown>): MenuItem =>
  item("shape.effects", label, on, {
    checked: (s) => !!effectsOn(shapeOf(s.format))?.[key],
    action: (e) => void e.run("shape.effects", effectsOn(shapeOf(e.state.format))?.[key] ? off : on).catch((err: unknown) => e.host.notify?.(err instanceof Error ? err.message : String(err), "error")),
  });
export const effectsMenu: MenuItem[] = [
  effect("shadow", "Shadow", { shadow: "outer" }, { shadow: "none" }),
  effect("reflection", "Reflection", { reflection: "tight" }, { reflection: "none" }),
  effect("glow", "Glow", { glow: 5 }, { glow: "none" }),
  effect("softEdges", "Soft Edges", { softEdges: 5 }, { softEdges: 0 }),
  sep,
  // The engine has no `none`: every effect off (kept as the shape's own, so a theme's effects stay off too).
  item("shape.effects", "No Effects", { shadow: "none", reflection: "none", glow: "none", softEdges: 0, bevel: "none" }, { checked: (s) => noEffects(shapeOf(s.format)) }),
];

export const home: TabDef = {
  name: "Home",
  keytip: "H",
  groups: [
    {
      id: "clipboard", title: "Clipboard", icon: "paste", priority: 2,
      controls: [
        split("edit.paste", pasteMenu, { size: "large", label: "Paste", keytip: "V" }),
        stack(
          small("edit.cut", { label: "Cut", keytip: "X" }),
          small("edit.copy", { label: "Copy", keytip: "C" }),
          small("format.painter", { label: "Format Painter", icon: "formatPainter", keytip: "FP", params: {}, doubleParams: { sticky: true }, checked: (s) => !!s.commands["format.painter"]?.checked }),
        ),
      ],
    },
    {
      id: "slides", title: "Slides", icon: "newSlide", priority: 4,
      controls: [
        split("slide.new", newSlideMenu, { size: "large", label: "New\nSlide", icon: "newSlide", keytip: "I" }),
        stack(
          menu("Layout", [...layoutMenu], { size: "small", icon: "slideLayout", cmd: "slide.layout", keytip: "L" }),
          small("slide.reset", { label: "Reset", icon: "resetSlide", keytip: "A" }),
          menu("Section", sectionMenu, { size: "small", icon: "section", keytip: "T" }),
        ),
      ],
    },
    {
      id: "font", title: "Font", icon: "font", priority: 5,
      launcher: { cmd: "format.fontDialog", tip: "Font settings" },
      controls: [
        stack(
          row(
            { type: "font", cmd: "format.font", apply: (family) => ({ family }) },
            { type: "fontSize", cmd: "format.size" },
            ico("format.grow", { label: "Increase Font Size", icon: "growFont", keytip: "FG" }),
            ico("format.shrink", { label: "Decrease Font Size", icon: "shrinkFont", keytip: "FK" }),
            ico("format.clear", { label: "Clear All Formatting", icon: "clearFormat", keytip: "E" }),
          ),
          row(
            ico("format.bold", { toggle: true, checked: fmt("format.bold", "bold"), keytip: "1" }),
            ico("format.italic", { toggle: true, checked: fmt("format.italic", "italic"), keytip: "2" }),
            split("format.underline", underlineMenu, { params: {}, icon: "underline", checked: (s) => !!s.format.underline && s.format.underline !== "none", keytip: "3" }),
            ico("format.textShadow", { toggle: true, label: "Text Shadow", icon: "shadow", keytip: "5" }),
            ico("format.strikethrough", { toggle: true, checked: fmt("format.strikethrough", "strike"), keytip: "4" }),
            menu("Character Spacing", spacingMenu, { size: "icon", icon: "position", cmd: "format.spacing", keytip: "S" }),
            menu("Change Case", caseMenu, { size: "icon", icon: "changeCase", cmd: "format.case", keytip: "7" }),
            highlight,
            fontColor,
          ),
          row(
            ico("format.superscript", { toggle: true, checked: fmt("format.superscript", "superscript") }),
            ico("format.subscript", { toggle: true, checked: fmt("format.subscript", "subscript") }),
          ),
        ),
      ],
    },
    {
      id: "paragraph", title: "Paragraph", icon: "pilcrow", priority: 4,
      launcher: { cmd: "format.paragraphDialog", tip: "Paragraph settings" },
      controls: [
        stack(
          row(
            split("format.bullets", bulletsMenu, { params: {}, icon: "bullets", checked: (s) => s.format.list?.kind === "bullet", keytip: "U" }),
            split("format.numbering", numberingMenu, { params: {}, icon: "numbering", checked: (s) => s.format.list?.kind === "number", keytip: "N" }),
            ico("format.outdent", { label: "Decrease List Level", icon: "outdent", keytip: "AO" }),
            ico("format.indent", { label: "Increase List Level", icon: "indent", keytip: "AI" }),
            menu("Line Spacing", lineSpacingMenu, { size: "icon", icon: "lineSpacing", cmd: "format.lineSpacing", keytip: "K" }),
          ),
          row(
            ico("format.alignLeft", { icon: "alignLeft", toggle: true, checked: alignIs("left"), keytip: "AL" }),
            ico("format.alignCenter", { icon: "alignCenter", toggle: true, checked: alignIs("center"), keytip: "AC" }),
            ico("format.alignRight", { icon: "alignRight", toggle: true, checked: alignIs("right"), keytip: "AR" }),
            ico("format.justify", { icon: "justify", toggle: true, checked: alignIs("justify"), keytip: "AJ" }),
            menu("Align", [item("format.align", "Distributed", { align: "distributed" }, { checked: alignIs("distribute") }), item("format.align", "Justify Low", { align: "justifyLow" }, { checked: alignIs("justLow") })], { size: "icon", icon: "distribute", cmd: "format.align" }),
            menu("Columns", columnsMenu, { size: "icon", icon: "columns", cmd: "format.columns" }),
          ),
          row(
            menu("Text Direction", directionMenu, { size: "icon", icon: "textDirection", cmd: "format.direction", keytip: "AD" }),
            menu("Align Text", anchorMenu, { size: "icon", icon: "alignText", cmd: "format.anchor", keytip: "AT" }),
            ico("smartArt.fromText", { label: "Convert to SmartArt", icon: "smartArt", keytip: "M" }),
            ico("format.rtl", { toggle: true, label: "Right-to-Left", icon: "rtl" }),
            ico("format.tabs", { label: "Tabs…", icon: "indentLeft" }),
          ),
        ),
      ],
    },
    {
      id: "drawing", title: "Drawing", icon: "shapes", priority: 3,
      controls: [
        { type: "gallery", gallery: "pptx.shapes", rows: 3, tileWidth: 22, label: "Shapes", cmd: "shape.insert" },
        menu("Arrange", arrangeMenu, { size: "large", icon: "position", keytip: "G" }),
        menu("Quick\nStyles", [{ kind: "gallery", gallery: "pptx.quickStyles" }], { size: "large", icon: "styles", cmd: "shape.quickStyle", keytip: "Q" }),
        stack(shapeFill, shapeOutline, menu("Shape Effects", effectsMenu, { size: "small", icon: "shapeEffects", cmd: "shape.effects", keytip: "SE" })),
      ],
    },
    {
      id: "editing", title: "Editing", icon: "find", priority: 1,
      controls: [
        stack(
          small("text.find", { label: "Find", icon: "find", keytip: "FD" }),
          split("text.replace", [item("text.replace", "Replace…", undefined, { icon: "replace" }), item("font.replace", "Replace Fonts…")], { size: "small", label: "Replace", icon: "replace", keytip: "R" }),
          menu("Select", [item("edit.selectAll", "Select All", undefined, { icon: "selectAll" }), item("ui.pane", "Selection Pane…", { id: "selection" }, { icon: "selectionPane" })], { size: "small", icon: "select", keytip: "SL" }),
        ),
      ],
    },
    {
      id: "designer", title: "Designer", icon: "designer",
      controls: [big("design.applyIdea", { label: "Design\nIdeas", icon: "designer", keytip: "DE" })],
    },
  ],
};

export const insert: TabDef = {
  name: "Insert",
  keytip: "N",
  groups: [
    {
      id: "slides", title: "Slides", icon: "newSlide", priority: 3,
      controls: [
        split("slide.new", newSlideMenu, { size: "large", label: "New\nSlide", icon: "newSlide", keytip: "SN" }),
        stack(small("slide.duplicate", { label: "Duplicate", icon: "duplicateSlide" }), small("slide.reuse", { label: "Reuse Slides…", icon: "duplicateSlide" }), small("slide.fromOutline", { label: "From Outline…", icon: "outlineSlides" })),
      ],
    },
    {
      id: "tables", title: "Tables", icon: "table",
      controls: [menu("Table", [{ kind: "component", component: TableGrid }, sep, item("insert.table", "Insert Table…", undefined, { icon: "insertTable" }), item("table.drawLine", "Draw Table", undefined, { icon: "drawTable" })], { size: "large", icon: "insertTable", cmd: "insert.table", keytip: "T" })],
    },
    {
      id: "images", title: "Images", icon: "picture", priority: 2,
      controls: [big("insert.picture", { label: "Pictures", icon: "picture", keytip: "P" }), stack(small("insert.photoAlbum", { label: "Photo Album", icon: "picture" }), small("insert.photoAlbumEdit", { label: "Edit Photo Album…", icon: "changePicture" }))],
    },
    {
      id: "illustrations", title: "Illustrations", icon: "shapes", priority: 2,
      controls: [
        menu("Shapes", [{ kind: "gallery", gallery: "pptx.shapes" }, sep, item("shape.freeform", "Freeform: Shape", { tool: "freeform" }), item("shape.freeform", "Freeform: Scribble", { tool: "scribble" }), item("shape.freeform", "Curve", { tool: "curve" })], { size: "large", icon: "shapes", cmd: "shape.insert", keytip: "SH" }),
        big("insert.icon", { label: "Icons", icon: "icons", keytip: "IC" }),
        big("insert.smartArt", { label: "SmartArt", icon: "smartArt", keytip: "M" }),
        big("insert.chart", { label: "Chart", icon: "chart", keytip: "C" }),
        menu("Action\nButton", actionButtonMenu, { size: "small", icon: "actionButton", cmd: "insert.actionButton" }),
      ],
    },
    {
      id: "links", title: "Links", icon: "link",
      controls: [big("insert.zoom", { label: "Zoom", icon: "zoom", keytip: "ZM" }), stack(small("insert.hyperlink", { label: "Link", icon: "link", keytip: "I" }), small("shape.action", { label: "Action", icon: "actionButton", keytip: "K" }))],
    },
    { id: "comments", title: "Comments", icon: "comment", controls: [big("comment.add", { label: "Comment", icon: "newComment", keytip: "L" })] },
    {
      id: "text", title: "Text", icon: "textBox", priority: 3,
      controls: [
        big("insert.textBox", { label: "Text\nBox", icon: "textBox", keytip: "X" }),
        big("design.headerFooter", { label: "Header\n& Footer", icon: "header", keytip: "H" }),
        big("insert.wordArt", { label: "WordArt", icon: "wordArt", keytip: "W" }),
        stack(small("insert.dateTime", { label: "Date & Time", icon: "dateTime", keytip: "D" }), small("insert.slideNumber", { label: "Slide Number", icon: "slideNumber", keytip: "SN" })),
      ],
    },
    { id: "symbols", title: "Symbols", icon: "symbol", controls: [big("insert.symbol", { label: "Symbol", icon: "symbol", keytip: "U" })] },
    { id: "media", title: "Media", icon: "video", controls: [big("insert.video", { label: "Video", icon: "video", keytip: "V" }), big("insert.audio", { label: "Audio", icon: "audio", keytip: "O" })] },
  ],
};

export { LAYOUTS };
