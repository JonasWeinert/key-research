// The compact strip's view of Word's tabs: each tab's icon in the section selector and the
// controls the strip shows, most used first within each group (`CompactRef`: a command id a
// control of the tab runs, `group:<id>` for a group's dropdown, `|` between runs). Home is two
// sections, Format and Paragraph; both select Home in the full ribbon. Tabs not listed here take
// the first controls of their groups. Kept apart from the tab files so they stay Word's layout.
import type { TabDef } from "@key/office-kit/ribbon/model";
import { chartDesign, equation, headerFooter, outlining, pictureFormat, shapeFormat, smartArtDesign, tableDesign, tableLayout } from "./contextual";
import { home } from "./home";
import { insert } from "./insert";
import { design, draw, layout } from "./page";
import { developer, help, mailings, references, review, view } from "./review";

const set = (tab: TabDef, o: Pick<TabDef, "icon" | "compact" | "sections">) => Object.assign(tab, o);

set(home, {
  icon: "changeCase",
  sections: [
    {
      id: "format", label: "Format", icon: "changeCase",
      items: [
        "format.font", "format.size", "|",
        "format.bold", "format.italic", "format.underline", "format.strikethrough", "|",
        "format.color", "format.highlight", "|",
        "para.bullets", "para.numbering", "|",
        "para.alignLeft", "para.alignCenter", "para.alignRight", "para.justify", "|",
        "group:styles", { ref: "format.clear", priority: 1 },
      ],
    },
    {
      id: "paragraph", label: "Paragraph", icon: "pilcrow", keytip: "O", groups: ["paragraph", "paragraphTools", "styles"],
      items: [
        "para.bullets", "para.numbering", "para.multilevel", "|",
        "para.outdent", "para.indent", "|",
        "para.alignLeft", "para.alignCenter", "para.alignRight", "para.justify", "|",
        "para.lineSpacing", "para.shading", "para.borders", "|",
        "view.marks", "para.sort", "group:paragraphTools",
      ],
    },
  ],
});
set(insert, {
  icon: "plus",
  compact: [
    "insert.table", "insert.picture", "insert.shape", "insert.icon", "insert.chart", "insert.smartArt", "|",
    "insert.link", "insert.bookmark", "insert.crossReference", "|",
    "review.newComment", "|",
    "insert.pageBreak", "insert.blankPage", "insert.header", "insert.footer", "insert.pageNumber", "|",
    "insert.textBox", "insert.dropCap", "insert.dateTime", "|",
    "insert.equation", "insert.symbol",
  ],
});
set(draw, { icon: "pen", compact: ["draw.select", "draw.lasso", "draw.eraser", "group:drawingTools", "draw.pen", "|", "draw.inkToShape", "draw.inkToMath", "|", "insert.canvas", "draw.replay"] });
set(design, {
  icon: "themes",
  compact: ["design.theme", "group:documentFormatting", "design.themeColors", "design.themeFonts", "design.paragraphSpacing", "design.effects", "|", "design.watermark", "design.pageColor", "design.pageBorders"],
});
set(layout, {
  icon: "margins",
  compact: ["layout.margins", "layout.orientation", "layout.size", "layout.columns", "layout.break", "layout.lineNumbers", "layout.hyphenation", "|", "group:paragraph", "|", "arrange.position", "arrange.wrap", "arrange.align", "arrange.bringForward", "arrange.sendBackward"],
});
set(references, {
  icon: "citation",
  // Key's citations (a contributed group) lead: they are what a paper is written with.
  compact: [
    "group:key-citations", "|",
    "references.toc", "references.updateToc", "|",
    "references.footnote", "references.endnote", "references.nextFootnote", "|",
    "group:wordCitations", "|",
    "references.caption", "insert.crossReference", "references.tableOfFigures", "|",
    "group:index", "group:toa",
  ],
});
set(mailings, {
  icon: "envelopes",
  compact: ["mailings.start", "mailings.recipients", "mailings.editRecipients", "|", "mailings.insertField", "mailings.addressBlock", "mailings.greetingLine", "mailings.rules", "|", "mailings.preview", "mailings.previous", "mailings.next", "|", "mailings.finish"],
});
set(review, {
  icon: "trackChanges",
  compact: [
    "review.spelling", "review.wordCount", "review.thesaurus", "|",
    "review.newComment", "review.previousComment", "review.nextComment", "view.commentsPane", "|",
    "review.trackChanges", "review.markup", "review.showMarkup", "|",
    "review.accept", "review.reject", "review.previousChange", "review.nextChange", "|",
    "review.readAloud", "review.compare",
  ],
});
set(view, {
  icon: "printLayout",
  compact: ["view.readMode", "view.printLayout", "view.webLayout", "view.outline", "view.draft", "|", "group:show", "|", "view.zoom", "view.zoom100", "view.onePage", "view.pageWidth", "|", "view.focus", "view.darkMode", "view.newWindow"],
});
set(developer, { icon: "designMode" });
set(help, { icon: "help" });

// Contextual tabs: what the selection is edited with.
set(tableDesign, { icon: "tableStyles", compact: ["group:styleOptions", "group:tableStyles", "table.shading", "|", "table.borders", "table.borderPainter"] });
set(tableLayout, {
  icon: "table",
  compact: [
    "table.insertRowAbove", "table.insertRowBelow", "table.insertColumnLeft", "table.insertColumnRight", "table.deleteTable", "|",
    "table.merge", "table.split", "|",
    "table.autofit", "table.distributeRows", "table.distributeColumns", "|",
    "group:alignment", "table.sort", "table.repeatHeader", "|",
    "table.selectTable", "table.properties",
  ],
});
set(pictureFormat, {
  icon: "picture",
  compact: [
    "picture.removeBackground", "picture.corrections", "picture.color", "picture.effects", "picture.transparency", "|",
    "group:styles", "picture.border", "|",
    "ui.crop", "arrange.position", "arrange.wrap", "arrange.align", "arrange.rotate", "|",
    "view.altTextPane", "picture.reset",
  ],
});
set(shapeFormat, {
  icon: "shapes",
  compact: [
    "insert.shape", "shape.change", "insert.textBox", "|",
    "shape.fill", "shape.outline", "shape.effects", "|",
    "wordArt.style", "wordArt.textFill", "wordArt.textOutline", "|",
    "shape.alignText", "shape.textDirection", "|",
    "arrange.position", "arrange.wrap", "arrange.align", "arrange.rotate",
  ],
});
set(chartDesign, { icon: "chart" });
set(smartArtDesign, { icon: "smartArt" });
set(equation, { icon: "equation" });
set(headerFooter, { icon: "header" });
set(outlining, { icon: "outlineView" });
