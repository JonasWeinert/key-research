// The compact strip's view of PowerPoint's tabs: each tab's icon in the section selector and the
// controls the strip shows, most used first within each group (`CompactRef`: a command id a
// control of the tab runs, `group:<id>` for a group's dropdown, `|` between runs). Home is two
// sections, Format and Paragraph; both select Home in the full ribbon. Tabs not listed here take
// the first controls of their groups. Kept apart from the tab files so they stay PowerPoint's layout.
import type { TabDef } from "@key/office-kit/ribbon/model";
import { chartDesign, handoutMaster, notesMaster, pictureFormat, playback, shapeFormat, slideMaster, smartArtDesign, tableDesign, tableLayout } from "./contextual";
import { animations, design, review, slideShow, transitions, view } from "./deck";
import { home, insert } from "./home";

const set = (tab: TabDef, o: Pick<TabDef, "icon" | "compact" | "sections">) => Object.assign(tab, o);

set(home, {
  icon: "changeCase",
  sections: [
    {
      id: "format", label: "Format", icon: "changeCase",
      items: [
        { ref: "slide.new", label: true, priority: 9 }, { ref: "slide.layout", priority: 6 }, "|",
        "format.font", "format.size", "|",
        "format.bold", "format.italic", "format.underline", "format.strikethrough", "|",
        "format.color", "format.highlight", "|",
        "format.bullets", "format.numbering", "|",
        "format.alignLeft", "format.alignCenter", "format.alignRight", "|",
        "group:drawing", "shape.fill", "shape.line", "|",
        { ref: "format.clear", priority: 1 },
      ],
    },
    {
      id: "paragraph", label: "Paragraph", icon: "pilcrow", keytip: "O", groups: ["paragraph", "drawing"],
      items: [
        "format.bullets", "format.numbering", "|",
        "format.outdent", "format.indent", "|",
        "format.alignLeft", "format.alignCenter", "format.alignRight", "format.justify", "|",
        "format.lineSpacing", "format.columns", "format.direction", "format.anchor", "|",
        "smartArt.fromText",
      ],
    },
  ],
});
set(insert, {
  icon: "plus",
  // Key's citations (a contributed group, after Text) stay at hand in a deck too.
  compact: [
    { ref: "slide.new", label: true, priority: 9 }, "|",
    "insert.table", "insert.picture", "shape.insert", "insert.icon", "insert.smartArt", "insert.chart", "|",
    "insert.textBox", "insert.wordArt", "design.headerFooter", "insert.slideNumber", "|",
    "group:key-citations", "|",
    "insert.hyperlink", "comment.add", "|",
    "insert.symbol", "insert.video", "insert.audio",
  ],
});
set(design, { icon: "themes", compact: ["group:themes", "group:variants", "design.colors", "design.fonts", "design.effects", "|", "design.slideSize", "design.background", "|", "design.applyIdea"] });
set(transitions, { icon: "transition", compact: ["group:transition", "transition.options", "|", "transition.sound", "transition.applyAll", "|", "show.fromCurrent"] });
set(animations, { icon: "animation", compact: ["group:animation", "animation.options", "animation.add", "|", "ui.pane", "animation.painter", "|", "group:timing", "|", "show.fromCurrent"] });
set(slideShow, { icon: "slideShow", compact: ["show.fromStart", "show.fromCurrent", "show.customShow", "|", "show.setup", "slide.hide", "ui.show.rehearse"] });
set(review, {
  icon: "comment",
  compact: ["review.spelling", "review.thesaurus", "review.dictionary", "|", "comment.add", "comment.delete", "comment.prev", "comment.next", "|", "review.accessibility", "group:language", "|", "review.compare"],
});
set(view, {
  icon: "normalView",
  compact: ["view.normal", "view.slideSorter", "view.readingView", "|", "view.slideMaster", "view.handoutMaster", "view.notesMaster", "|", "group:show", "view.notesPane", "|", "view.fit", "group:zoom"],
});

// Contextual tabs: what the selection is edited with.
set(shapeFormat, {
  icon: "shapes",
  compact: [
    "group:insertShapes", "shape.change", "shape.merge", "|",
    "group:shapeStyles", "shape.fill", "shape.line", "shape.effects", "|",
    "format.color", "format.textOutline", "format.textWarp", "|",
    "arrange.bringForward", "arrange.sendBackward", "arrange.align", "arrange.group", "shape.rotate", "|",
    "group:size",
  ],
});
set(pictureFormat, {
  icon: "picture",
  compact: [
    "picture.removeBackground", "picture.adjust", "picture.recolor", "picture.artisticEffect", "|",
    "group:pictureStyles", "shape.line", "shape.effects", "|",
    "picture.crop", "arrange.bringForward", "arrange.sendBackward", "arrange.align", "shape.rotate", "|",
    "shape.altText", "picture.reset",
  ],
});
set(tableDesign, { icon: "tableStyles", compact: ["group:options", "table.style", "table.cellFill", "table.borders", "|", "table.drawLine", "table.eraseLine"] });
set(tableLayout, {
  icon: "table",
  compact: [
    "table.insertRowAbove", "table.insertRowBelow", "table.insertColumnLeft", "table.insertColumnRight", "group:rowsColumns", "|",
    "table.merge", "table.split", "|",
    "table.distributeRows", "table.distributeColumns", "group:cellSize", "|",
    "group:alignment", "|",
    "arrange.align",
  ],
});
set(chartDesign, { icon: "chart" });
set(smartArtDesign, { icon: "smartArt" });
set(playback, { icon: "play" });
set(slideMaster, { icon: "slideMaster" });
set(handoutMaster, { icon: "handoutMaster" });
set(notesMaster, { icon: "notesMaster" });
