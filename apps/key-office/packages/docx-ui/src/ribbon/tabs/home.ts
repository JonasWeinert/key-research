// Home: Clipboard, Font, Paragraph, Paragraph Tools, Styles, Editing, Voice, Editor
// (crates/ui-egui/src/ribbon/home.rs).
import type { EditorSnapshot } from "../../state/editor";
import { underlineItems } from "../samples";
import { big, dialog, dialogFor, heading, ico, item, menu, row, sep, small, split, stack, sub, type ColorControl, type MenuItem, type Read, type TabDef } from "@key/office-kit/ribbon/model";

/** Checked from the command state when the host sends it, else from the formatting at the caret. */
export const fmt = (cmd: string, key: keyof EditorSnapshot["format"]): Read<boolean> => (s) => s.commands[cmd]?.checked ?? !!s.format[key];
const alignIs = (a: string): Read<boolean> => (s) => s.format.align === a;

export const pasteMenu: MenuItem[] = [
  item("edit.paste", "Keep Source Formatting", undefined, { icon: "paste" }),
  item("edit.pasteMerge", "Merge Formatting", undefined, { icon: "pasteMerge" }),
  item("edit.pasteText", "Keep Text Only", undefined, { icon: "pasteText" }),
  item("edit.pasteNestedTable", "Nest Table", undefined, { icon: "table", when: (s) => s.commands["edit.pasteNestedTable"]?.enabled !== false }),
  sep,
  item("edit.pasteSpecial", "Paste Special…"),
  item("edit.pasteFormat", "Paste Formatting"),
];

export const changeCaseMenu: MenuItem[] = [
  item("format.changeCase", "Sentence case.", { mode: "sentence" }),
  item("format.changeCase", "lowercase", { mode: "lower" }),
  item("format.changeCase", "UPPERCASE", { mode: "upper" }),
  item("format.changeCase", "Capitalize Each Word", { mode: "title" }),
  item("format.changeCase", "tOGGLE cASE", { mode: "toggle" }),
];

export const textEffectsMenu: MenuItem[] = [
  { kind: "heading", label: "Text Effects" },
  item("format.textEffects", "Outlined", { style: "outlined" }, { preview: true }),
  item("format.textEffects", "Hollow", { style: "hollow" }, { preview: true }),
  item("format.textEffects", "Gradient", { style: "gradient" }, { preview: true }),
  item("format.textEffects", "Shadowed", { style: "shadowed" }, { preview: true }),
  item("format.textEffects", "Glowing", { style: "glowing" }, { preview: true }),
  item("format.textEffects", "Reflected", { style: "reflected" }, { preview: true }),
  item("format.textEffects", "Sunset", { style: "sunset" }, { preview: true }),
  item("format.textEffects", "Clear Text Effects", { clear: true }),
  sep,
  sub("Shadow", [item("format.textEffects", "Outer Shadow", { shadow: "offsetBottomRight" }, { preview: true }), item("format.textEffects", "No Shadow", { shadow: null })]),
  sub("Glow", [2, 5, 8, 11].map((pt) => item("format.textEffects", `${pt} pt Glow`, { glow: pt }, { preview: true })).concat([item("format.textEffects", "No Glow", { glow: null })])),
  sub("Reflection", [item("format.textEffects", "Tight Reflection", { reflection: { size: 30, distance: 0 } }, { preview: true }), item("format.textEffects", "Half Reflection", { reflection: { size: 50, distance: 2 } }, { preview: true }), item("format.textEffects", "No Reflection", { reflection: "none" })]),
  sep,
  item("format.outline", "Outline", undefined, { checked: (s) => !!s.commands["format.outline"]?.checked }),
  item("format.shadow", "Shadow", undefined, { checked: (s) => !!s.commands["format.shadow"]?.checked }),
  item("format.smallCaps", "Small Caps", undefined, { checked: fmt("format.smallCaps", "smallCaps") }),
  item("format.allCaps", "All Caps", undefined, { checked: fmt("format.allCaps", "allCaps") }),
  item("format.doubleStrikethrough", "Double Strikethrough", undefined, { checked: fmt("format.doubleStrikethrough", "doubleStrike") }),
  item("format.hidden", "Hidden"),
  item("format.emboss", "Emboss"),
  item("format.engrave", "Engrave"),
];

export const bulletsMenu: MenuItem[] = [
  heading("Bullet Library"),
  { kind: "gallery", gallery: "bullets" },
  sep,
  sub("Change List Level", Array.from({ length: 9 }, (_, i) => item("para.listLevel", `Level ${i + 1}`, { level: i }, { checked: (s) => s.format.list?.level === i }))),
  dialogFor("para.defineBullet", "defineBullet", "Define New Bullet…"),
];

export const numberingMenu: MenuItem[] = [
  heading("Numbering Library"),
  { kind: "gallery", gallery: "numbering" },
  sep,
  sub("Change List Level", Array.from({ length: 9 }, (_, i) => item("para.listLevel", `Level ${i + 1}`, { level: i }, { checked: (s) => s.format.list?.level === i }))),
  item("para.restartNumbering", "Restart at 1"),
  dialogFor("para.setNumberingValue", "numberingValue", "Set Numbering Value…"),
  dialogFor("para.defineNumber", "defineNumber", "Define New Number Format…"),
];

export const multilevelMenu: MenuItem[] = [
  heading("List Library"),
  { kind: "gallery", gallery: "multilevel" },
  sep,
  sub("Change List Level", Array.from({ length: 9 }, (_, i) => item("para.listLevel", `Level ${i + 1}`, { level: i }, { checked: (s) => s.format.list?.level === i }))),
  dialogFor("list.define", "defineList", "Define New Multilevel List…"),
];

export const lineSpacingMenu: MenuItem[] = [
  ...[1.0, 1.15, 1.5, 2.0, 2.5, 3.0].map((v) => item("para.lineSpacing", v.toFixed(v % 1 ? 2 : 1).replace(/0$/, ""), { value: v }, { checked: (s) => s.format.lineSpacing === v, preview: true })),
  sep,
  dialog("paragraph", "Line Spacing Options…"),
  sep,
  item("para.addSpaceBefore", "Add Space Before Paragraph"),
  item("para.removeSpaceAfter", "Remove Space After Paragraph"),
];

export const bordersMenu: MenuItem[] = [
  item("para.borders", "Bottom Border", { kind: "bottom" }, { icon: "borderBottom" }),
  item("para.borders", "Top Border", { kind: "top" }, { icon: "borderTop" }),
  item("para.borders", "Left Border", { kind: "left" }, { icon: "borderLeft" }),
  item("para.borders", "Right Border", { kind: "right" }, { icon: "borderRight" }),
  sep,
  item("para.borders", "No Border", { kind: "none" }, { icon: "borderNone" }),
  item("para.borders", "All Borders", { kind: "all" }, { icon: "borderAll" }),
  item("para.borders", "Outside Borders", { kind: "outside" }, { icon: "borderOutside" }),
  item("para.borders", "Inside Borders", { kind: "inside" }, { icon: "borderInside" }),
  sep,
  item("insert.horizontalLine", "Horizontal Line", undefined, { icon: "horizontalLine" }),
  dialog("borders", "Borders and Shading…"),
];

const paraTools = (scope: "selection" | "all"): MenuItem[] => [
  item("para.convertBreaks", "Split Lines into Paragraphs", { scope }),
  item("para.blankBetween", "Add Blank Paragraphs Between", { scope }),
  item("para.separateParagraphs", "Separate Paragraphs", { scope }),
  item("para.removeBlank", "Delete Blank Paragraphs", { scope }),
  item("para.trimLeadingSpaces", "Remove Leading Spaces", { scope }),
  item("para.removeExtraSpaces", "Remove Extra Spaces", { scope }),
  item("para.spacesToIndent", "Indent Leading Spaces", { scope }),
  item("para.indentToSpaces", "Indents to Leading Spaces", { scope }),
  item("para.removeLineBreaks", "Join Lines", { scope }),
];

export const fontColor: ColorControl = {
  type: "color", cmd: "format.color", label: "Font Color", icon: "fontColor", keytip: "FC", initial: "C00000", remember: "fontColor",
  autoLabel: "Automatic", apply: (c) => ({ color: c ?? "auto" }),
  extra: [sep, sub("Gradient", [item("format.textEffects", "Light Gradient", { fill: { gradient: ["FFFFFF", "000000"], angle: 90 } }, { preview: true }), item("format.textEffects", "No Gradient", { fill: null })])],
};
export const highlight: ColorControl = {
  type: "color", cmd: "format.highlight", label: "Text Highlight Color", icon: "highlight", keytip: "I", initial: "yellow", remember: "highlight",
  palette: "highlight", noneLabel: "No Color", apply: (c) => ({ color: c ?? "none" }),
};
export const shading: ColorControl = {
  type: "color", cmd: "para.shading", label: "Shading", icon: "shading", keytip: "H", initial: "FFFF00", remember: "shading",
  noneLabel: "No Color", apply: (c) => ({ color: c }),
};

export const home: TabDef = {
  name: "Home",
  keytip: "H",
  groups: [
    {
      id: "clipboard", title: "Clipboard", icon: "paste", priority: 2,
      launcher: { cmd: "edit.clipboardPane", params: { value: true }, tip: "Show the Clipboard pane" },
      controls: [
        split("edit.paste", pasteMenu, { size: "large", label: "Paste", keytip: "V" }),
        stack(
          small("edit.cut", { label: "Cut", keytip: "X" }),
          small("edit.copy", { label: "Copy", keytip: "C" }),
          small("edit.formatPainter", { label: "Format Painter", keytip: "FP", params: {}, doubleParams: { sticky: true }, checked: (s) => !!s.commands["edit.formatPainter"]?.checked, tip: "Click to copy formatting to one place; double-click to keep painting." }),
        ),
      ],
    },
    {
      id: "font", title: "Font", icon: "font", priority: 5,
      launcher: { cmd: "format.fontDialog", tip: "Font settings" },
      controls: [
        stack(
          row({ type: "font", cmd: "format.font" }, { type: "fontSize", cmd: "format.size" }, ico("format.growFont", { keytip: "FG" }), ico("format.shrinkFont", { keytip: "FK" }),
            menu("Change Case", changeCaseMenu, { size: "icon", icon: "changeCase", cmd: "format.changeCase", keytip: "7" }),
            ico("format.clear", { label: "Clear All Formatting", keytip: "E" })),
          row(
            ico("format.bold", { toggle: true, checked: fmt("format.bold", "bold"), keytip: "1" }),
            ico("format.italic", { toggle: true, checked: fmt("format.italic", "italic"), keytip: "2" }),
            split("format.underline", underlineItems, { checked: (s) => !!s.format.underline && s.format.underline !== "none", keytip: "3" }),
            ico("format.strikethrough", { toggle: true, checked: fmt("format.strikethrough", "strike"), keytip: "4" }),
            ico("format.subscript", { toggle: true, checked: fmt("format.subscript", "subscript"), keytip: "5" }),
            ico("format.superscript", { toggle: true, checked: fmt("format.superscript", "superscript"), keytip: "6" }),
            ico("format.border", { toggle: true, label: "Character Border" }),
            ico("format.enclose", { label: "Enclose Characters" }),
            ico("format.phonetic", { label: "Phonetic Guide" }),
            menu("Text Effects and Typography", textEffectsMenu, { size: "icon", icon: "textEffects", keytip: "TE" }),
            highlight,
            fontColor,
          ),
        ),
      ],
    },
    {
      id: "paragraph", title: "Paragraph", icon: "pilcrow", priority: 4,
      launcher: { cmd: "para.dialog", tip: "Paragraph settings" },
      controls: [
        stack(
          row(
            split("para.bullets", bulletsMenu, { params: {}, checked: (s) => s.format.list?.kind === "bullet", keytip: "U" }),
            split("para.numbering", numberingMenu, { params: {}, checked: (s) => s.format.list?.kind === "number", keytip: "N" }),
            split("para.multilevel", multilevelMenu, { params: {}, checked: (s) => s.format.list?.kind === "multilevel", keytip: "M" }),
            ico("para.outdent", { label: "Decrease Indent", keytip: "AO" }),
            ico("para.indent", { label: "Increase Indent", keytip: "AI" }),
            ico("para.sort", { label: "Sort", keytip: "SO" }),
            ico("view.marks", { toggle: true, label: "Show/Hide ¶", keytip: "8", checked: (s) => s.commands["view.marks"]?.checked ?? s.view.showMarks }),
          ),
          row(
            ico("para.alignLeft", { toggle: true, checked: alignIs("left"), keytip: "AL" }),
            ico("para.alignCenter", { toggle: true, checked: alignIs("center"), keytip: "AC" }),
            ico("para.alignRight", { toggle: true, checked: alignIs("right"), keytip: "AR" }),
            ico("para.justify", { toggle: true, checked: alignIs("justify"), keytip: "AJ" }),
            ico("para.distribute", { toggle: true, checked: alignIs("distribute") }),
            ico("para.ltr", { label: "Left-to-Right Text Direction" }),
            ico("para.rtl", { label: "Right-to-Left Text Direction" }),
            menu("Line and Paragraph Spacing", lineSpacingMenu, { size: "icon", icon: "lineSpacing", cmd: "para.lineSpacing", keytip: "K" }),
            shading,
            split("para.borders", bordersMenu, { params: { kind: "bottom" }, icon: "borderBottom", label: "Borders", keytip: "B" }),
          ),
        ),
      ],
    },
    {
      id: "paragraphTools", title: "Paragraph Tools", icon: "paragraphTools",
      controls: [
        menu("Paragraph\nTools", [heading("In the Selection"), ...paraTools("selection"), sep, heading("In the Whole Document"), ...paraTools("all")], { size: "large", icon: "paragraphTools", keytip: "PT" }),
      ],
    },
    {
      id: "styles", title: "Styles", icon: "styles", priority: 3,
      launcher: { cmd: "styles.pane", params: { value: true }, tip: "Show the Styles pane" },
      controls: [
        {
          type: "gallery", gallery: "styles", label: "Styles", keytip: "L",
          footer: [
            dialogFor("styles.create", "newStyle", "Create a Style…"),
            item("format.clear", "Clear Formatting"),
            item("styles.apply", "Apply Styles…"),
            item("styles.inspector", "Style Inspector", { value: true }),
            dialogFor("styles.manage", "manageStyles", "Manage Styles…"),
          ],
        },
        big("styles.pane", { label: "Styles\nPane", params: { value: true }, icon: "stylesPane", keytip: "SP" }),
      ],
    },
    {
      id: "editing", title: "Editing", icon: "find", priority: 1,
      controls: [
        stack(
          split("edit.find", [
            item("edit.find", "Find", { focus: true }, { cmd: "ui.dialog", params: { name: "find" }, icon: "find" }),
            item("edit.advancedFind", "Advanced Find…", undefined, { cmd: "ui.dialog", params: { name: "replace", tab: "find" } }),
            item("edit.findNext", "Find Next"),
            item("edit.findPrevious", "Find Previous"),
            item("edit.goto", "Go To…", undefined, { cmd: "ui.dialog", params: { name: "goto" }, icon: "goTo" }),
          ], { cmd: "ui.dialog", params: { name: "find" }, label: "Find", icon: "find", size: "small", keytip: "FD" }),
          small("edit.findReplace", { label: "Replace", cmd: "ui.dialog", params: { name: "replace" }, icon: "replace", keytip: "R" }),
          menu("Select", [
            item("select.all", "Select All", undefined, { icon: "selectAll" }),
            item("select.objects", "Select Objects", undefined, { icon: "select" }),
            item("select.similar", "Select Text with Similar Formatting"),
            item("arrange.selectionPane", "Selection Pane…", undefined, { icon: "selectionPane" }),
          ], { size: "small", icon: "select", keytip: "SL" }),
        ),
      ],
    },
    {
      id: "voice", title: "Voice", icon: "dictate",
      controls: [big("tools.dictate", { label: "Dictate", icon: "dictate", keytip: "D" })],
      when: (s) => s.commands["tools.dictate"]?.enabled === true,
    },
    {
      id: "editor", title: "Editor", icon: "editor",
      controls: [big("review.editor", { label: "Editor", icon: "editor", keytip: "EO", cmd: "review.spelling" })],
    },
  ],
};
