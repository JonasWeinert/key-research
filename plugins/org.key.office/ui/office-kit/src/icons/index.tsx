// The editor's icons: Key's glyph style (see glyphs.ts) and the command → icon map the ribbon,
// menus, Quick Access Toolbar and command search share.
import type { CSSProperties, SVGProps } from "react";
import { APP_ALIASES, type AppIconName } from "./app";
import { glyphs, type Glyph, type IconName } from "./glyphs";

export { glyphs, type IconName, type Glyph, type AppIconName };

/** Stroke in grid units: 1.5 at 16px, heavier when small and lighter when large (as Key's Glyph). */
export const iconStroke = (size: number) => 1.5 * Math.min(1.22, Math.max(0.8, Math.sqrt(16 / size)));
/** The caret stroke's colour: the accent, unless the surroundings set `--kx-glyph-caret`. */
const CARET = "var(--kx-glyph-caret, var(--kx-accent, currentColor))";

export type IconProps = Omit<SVGProps<SVGSVGElement>, "name"> & {
  /** An editor icon, or one of the app's icons by its name there (see app.ts). */
  name: IconName | AppIconName | string;
  size?: number;
  /** A colour bar along the bottom (font colour, highlight…): a document colour, `"auto"` or null. */
  bar?: string | null;
};

export function hasIcon(name: string): name is IconName {
  return name in glyphs;
}

/** The drawing for a name: the editor's own, else the editor icon an app name stands for (app.ts). */
export function glyphOf(name: string): Glyph | undefined {
  const own = glyphs as Record<string, Glyph>;
  if (Object.hasOwn(own, name)) return own[name];
  if (Object.hasOwn(APP_ALIASES, name)) return own[(APP_ALIASES as Record<string, IconName>)[name]];
  return undefined;
}

export function Icon({ name, size = 16, bar, style, ...rest }: IconProps) {
  const g: Glyph = glyphOf(name) ?? glyphs.more;
  const barStyle = bar && bar !== "auto" ? ({ "--kr-swatch": bar } as CSSProperties) : undefined;
  return (
    <svg
      className="kr-icon"
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={iconStroke(size)}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      style={{ ...style, ...barStyle }}
      {...rest}
    >
      {g.ink && <path d={g.ink} />}
      {g.caret && <path d={g.caret} stroke={CARET} />}
      {g.fill && <path d={g.fill} fill="currentColor" fillRule="evenodd" stroke="none" />}
      {g.bar && bar !== undefined && (
        <rect className={bar && bar !== "auto" ? "kr-icon-bar" : "kr-icon-bar is-auto"} x="2" y="13" width="12" height="2.25" rx="0.6" stroke="none" />
      )}
    </svg>
  );
}

/** The same icon outside the ribbon (panes, dialogs, backstage, citation UI): laid out inline with
 *  the text beside it, where the ribbon's `.kr-icon` is a block. */
export function InlineIcon(props: IconProps) {
  return <Icon className="kr-inline-icon" {...props} />;
}

/** Icon for each command id (and `ui.dialog:<name>` for dialogs). */
const BY_COMMAND: Record<string, IconName> = {
  // Presentations (DeckCraft's ids).
  "slide.new": "newSlide", "slide.layout": "slideLayout", "slide.reset": "resetSlide", "slide.duplicate": "duplicateSlide", "slide.delete": "deleteSlide",
  "slide.hide": "hideSlide", "slide.reuse": "duplicateSlide", "section.add": "section", "transition.set": "transition", "transition.options": "effectOptions",
  "transition.applyAll": "transition", "transition.sound": "audio", "transition.timing": "rehearse", "animation.set": "animation", "animation.add": "addAnimation",
  "animation.options": "effectOptions", "animation.painter": "formatPainter", "animation.timing": "rehearse", "show.fromStart": "slideShow",
  "show.fromCurrent": "slideShowCurrent", "show.customShow": "customShow", "show.setup": "setUpShow", "insert.video": "video", "insert.audio": "audio",
  "insert.slideNumber": "slideNumber", "insert.actionButton": "actionButton", "design.slideSize": "slideSize", "design.background": "formatBackground",
  "design.applyIdea": "designer", "view.slideMaster": "slideMaster", "view.handoutMaster": "handoutMaster", "view.notesMaster": "notesMaster",
  "guide.add": "guides", "slide.fromOutline": "outlineSlides", "media.play": "play",
  "file.save": "save", "edit.undo": "undo", "edit.redo": "redo", "edit.repeat": "repeat", "file.autosave": "autosave",
  "file.new": "blankPage", "file.open": "textFromFile", "file.print": "printLayout", "file.share": "share", "file.exportPdf": "share",
  "edit.paste": "paste", "edit.pasteText": "pasteText", "edit.pasteMerge": "pasteMerge", "edit.pasteSpecial": "pasteSpecial", "edit.pasteNestedTable": "table",
  "edit.cut": "cut", "edit.copy": "copy", "edit.formatPainter": "formatPainter", "edit.clipboardPane": "clipboard", "edit.copyFormat": "formatPainter", "edit.pasteFormat": "formatPainter",
  "format.font": "font", "format.size": "font", "format.growFont": "growFont", "format.shrinkFont": "shrinkFont", "format.changeCase": "changeCase",
  "format.clear": "clearFormat", "format.phonetic": "phonetic", "format.bold": "bold", "format.italic": "italic", "format.underline": "underline",
  "format.doubleUnderline": "doubleUnderline", "format.strikethrough": "strikethrough", "format.doubleStrikethrough": "doubleStrike",
  "format.subscript": "subscript", "format.superscript": "superscript", "format.border": "charBorder", "format.shading": "charShading", "format.enclose": "enclose",
  "format.textEffects": "textEffects", "format.highlight": "highlight", "format.color": "fontColor", "format.allCaps": "allCaps", "format.smallCaps": "smallCaps",
  "format.hidden": "hidden", "format.outline": "outline", "format.shadow": "shadow", "format.emboss": "emboss", "format.engrave": "emboss", "format.fontDialog": "font",
  "format.resetChar": "clearFormat", "format.wordUnderline": "underline", "format.underlineColor": "underline",
  "para.bullets": "bullets", "para.numbering": "numbering", "para.multilevel": "multilevel", "para.outdent": "outdent", "para.indent": "indent", "para.sort": "sort",
  "view.marks": "pilcrow", "para.alignLeft": "alignLeft", "para.alignCenter": "alignCenter", "para.alignRight": "alignRight", "para.justify": "justify",
  "para.distribute": "distribute", "para.ltr": "ltr", "para.rtl": "rtl", "para.lineSpacing": "lineSpacing", "para.shading": "shading", "para.borders": "borders",
  "insert.horizontalLine": "horizontalLine", "para.dialog": "paragraphTools", "para.keepNext": "keepNext", "para.reset": "clearFormat",
  "para.convertBreaks": "paragraphTools", "para.removeBlank": "paragraphTools", "para.hangingIndent": "indent", "para.single": "lineSpacing", "para.double": "lineSpacing",
  "para.style": "styles", "styles.pane": "stylesPane", "view.stylesPane": "stylesPane", "styles.inspector": "stylesPane", "styles.create": "styles", "styles.manage": "styles",
  "edit.find": "find", "edit.advancedFind": "find", "edit.findReplace": "replace", "edit.replace": "replace", "edit.replaceAll": "replace", "edit.goto": "goTo",
  "select.all": "selectAll", "select.objects": "select", "select.similar": "selectAll", "tools.dictate": "dictate", "review.editor": "editor",
  "insert.coverPage": "coverPage", "insert.blankPage": "blankPage", "insert.pageBreak": "pageBreak", "text.pageBreak": "pageBreak",
  "insert.table": "table", "table.draw": "drawTable", "table.fromText": "textToTable", "table.quick": "quickTables", "insert.spreadsheet": "spreadsheet",
  "insert.picture": "picture", "insert.shape": "shapes", "insert.icon": "icons", "insert.smartArt": "smartArt", "insert.chart": "chart", "insert.canvas": "canvas",
  "insert.link": "link", "insert.removeLink": "removeLink", "insert.bookmark": "bookmark", "insert.crossReference": "crossReference",
  "review.newComment": "newComment", "insert.header": "header", "insert.footer": "footer", "insert.pageNumber": "pageNumber",
  "insert.editHeader": "header", "insert.editFooter": "footer", "insert.removeHeader": "header", "insert.removeFooter": "footer",
  "insert.textBox": "textBox", "insert.quickParts": "quickParts", "insert.field": "field", "insert.wordArt": "wordArt", "insert.dropCap": "dropCap",
  "insert.signatureLine": "signatureLine", "insert.dateTime": "dateTime", "insert.object": "object", "insert.textFromFile": "textFromFile",
  "insert.equation": "equation", "insert.symbol": "symbol", "insert.autoText": "quickParts", "insert.docProperty": "quickParts",
  "draw.select": "select", "draw.lasso": "lasso", "draw.eraser": "eraser", "draw.pen": "pen", "draw.pencil": "pencil", "draw.highlighter": "highlighter",
  "draw.addPen": "addPen", "draw.inkToShape": "inkToShape", "draw.inkToMath": "inkToMath", "draw.replay": "inkReplay", "draw.convertInk": "inkToShape",
  "design.theme": "themes", "design.themeColors": "themeColors", "design.themeFonts": "themeFonts", "design.paragraphSpacing": "paragraphSpacing",
  "design.effects": "effects", "design.setDefault": "setDefault", "design.styleSet": "styleSet", "design.watermark": "watermark", "design.pageColor": "pageColor",
  "design.pageBorders": "pageBorders",
  "layout.textDirection": "textDirection", "layout.margins": "margins", "layout.orientation": "orientation", "layout.size": "size", "layout.columns": "columns",
  "layout.break": "breaks", "layout.lineNumbers": "lineNumbers", "layout.hyphenation": "hyphenation", "layout.fitOnePage": "fitOnePage", "layout.pageSetup": "margins",
  "para.indents": "indentLeft", "para.spacing": "spaceBefore", "arrange.position": "position", "arrange.wrap": "wrapText", "arrange.bringForward": "bringForward",
  "arrange.sendBackward": "sendBackward", "arrange.selectionPane": "selectionPane", "arrange.align": "alignObjects", "arrange.group": "group", "arrange.ungroup": "group",
  "arrange.rotate": "rotate", "text.columnBreak": "columnBreak",
  "references.toc": "toc", "references.addText": "addText", "references.updateToc": "updateTable", "references.removeToc": "toc", "references.footnote": "footnote",
  "references.endnote": "endnote", "references.nextFootnote": "nextFootnote", "references.notes": "showNotes", "references.researcher": "researcher",
  "references.citation": "citation", "references.sources": "manageSources", "references.citationStyle": "citationStyle", "references.bibliography": "bibliography",
  "references.caption": "caption", "references.tableOfFigures": "tableOfFigures", "references.updateFigures": "updateTable", "references.markEntry": "markEntry",
  "references.index": "insertIndex", "references.updateIndex": "updateTable", "references.markCitation": "markCitation",
  "references.tableOfAuthorities": "tableOfAuthorities", "references.updateAuthorities": "updateTable", "references.updateFields": "updateFields",
  "references.noteOptions": "footnote", "references.convertNotes": "footnote",
  "mailings.envelopes": "envelopes", "mailings.labels": "labels", "mailings.start": "startMerge", "mailings.recipients": "recipients",
  "mailings.editRecipients": "editRecipients", "mailings.highlightFields": "highlightFields", "mailings.addressBlock": "addressBlock",
  "mailings.greetingLine": "greetingLine", "mailings.insertField": "insertMergeField", "mailings.rules": "rules", "mailings.matchFields": "matchFields",
  "mailings.preview": "previewResults", "mailings.first": "firstRecord", "mailings.previous": "previousRecord", "mailings.next": "nextRecord",
  "mailings.last": "lastRecord", "mailings.findRecipient": "findRecipient", "mailings.checkErrors": "checkErrors", "mailings.finish": "finishMerge",
  "mailings.printDocuments": "printLayout",
  "review.spelling": "spelling", "review.thesaurus": "thesaurus", "review.wordCount": "wordCount", "review.readAloud": "readAloud",
  "file.accessibility": "accessibility", "view.accessibilityPane": "accessibility", "review.translate": "translate", "review.language": "language",
  "review.deleteComment": "deleteComment", "review.previousComment": "previousComment", "review.nextComment": "nextComment", "view.commentsPane": "showComments",
  "review.comments": "showComments", "review.resolveComment": "resolveComment",
  "review.trackChanges": "trackChanges", "review.markup": "markup", "review.showMarkup": "markup", "review.changes": "reviewingPane", "review.trackingOptions": "trackChanges",
  "review.accept": "accept", "review.acceptAll": "accept", "review.reject": "reject", "review.rejectAll": "reject", "review.previousChange": "previousChange",
  "review.nextChange": "nextChange", "review.compare": "compare", "review.combine": "combine", "review.blockAuthors": "blockAuthors", "review.restrict": "restrictEditing",
  "review.hideInk": "hideInk", "file.protect": "restrictEditing",
  "view.readMode": "readMode", "view.printLayout": "printLayout", "view.webLayout": "webLayout", "view.outline": "outlineView", "view.draft": "draft",
  "view.markdownSource": "markdown", "view.focus": "focus", "view.immersive": "immersiveReader", "view.vertical": "vertical", "view.sideToSide": "sideToSide",
  "view.ruler": "ruler", "view.gridlines": "gridlines", "view.navigationPane": "navigationPane", "view.hideWhiteSpace": "hideWhiteSpace", "view.fieldCodes": "fieldCodes",
  "view.zoom": "zoom", "view.zoom100": "zoom100", "view.zoomIn": "zoomIn", "view.zoomOut": "zoomOut", "view.onePage": "onePage", "view.multiplePages": "multiplePages",
  "view.pageWidth": "pageWidth", "view.darkMode": "darkMode", "view.interfaceTheme": "interfaceTheme", "view.paperColor": "paperColor", "view.newWindow": "newWindow",
  "view.arrangeAll": "arrangeAll", "view.split": "split", "view.sideBySide": "sideBySide", "view.syncScroll": "syncScroll", "view.switchWindows": "switchWindows",
  "view.fullScreen": "fullScreen", "view.fullScreenView": "fullScreen", "tools.macros": "macros", "tools.recordMacro": "macros", "tools.templates": "templates",
  "table.look": "tableStyles", "table.style": "tableStyles", "table.shading": "tableShading", "table.borders": "borderAll", "table.borderPainter": "borderPainter",
  "table.selectTable": "selectTable", "table.selectCell": "selectCell", "table.selectColumn": "selectColumn", "table.selectRow": "selectRow",
  "table.viewGridlines": "tableGridlines", "table.properties": "tableProperties", "table.eraser": "tableEraser", "table.deleteTable": "deleteTable",
  "table.deleteCells": "deleteTable", "table.deleteColumn": "deleteTable", "table.deleteRow": "deleteTable",
  "table.insertRowAbove": "insertAbove", "table.insertRowBelow": "insertBelow", "table.insertColumnLeft": "insertLeft", "table.insertColumnRight": "insertRight",
  "table.merge": "mergeCells", "table.split": "splitCells", "table.splitTable": "splitTable", "table.autofit": "autofit", "table.distributeRows": "distributeRows",
  "table.distributeColumns": "distributeColumns", "table.cellAlign": "cellCenter", "table.textDirection": "textDirection", "table.cellMargins": "cellMargins",
  "table.sort": "sort", "table.repeatHeader": "repeatHeader", "table.toText": "toText", "table.formula": "formula", "table.newStyle": "tableStyles", "table.altText": "altText",
  "picture.corrections": "corrections", "picture.color": "pictureColor", "picture.iconColor": "pictureColor", "picture.effects": "artisticEffects",
  "picture.transparency": "transparency", "picture.removeBackground": "removeBackground", "picture.compress": "compressPictures", "ui.changePicture": "changePicture",
  "picture.change": "changePicture", "picture.reset": "resetPicture", "picture.style": "pictureStyles", "picture.border": "pictureBorder", "ui.crop": "crop",
  "picture.crop": "crop", "picture.altText": "altText", "view.altTextPane": "altText", "object.altText": "altText", "picture.size": "size",
  "shape.fill": "shapeFill", "shape.outline": "shapeOutline", "shape.effects": "shapeEffects", "shape.change": "editShape", "view.formatShapePane": "formatShapePane",
  "canvas.fit": "canvasFit", "canvas.expand": "canvasExpand", "canvas.scale": "canvasScale", "shape.textDirection": "shapeTextDirection", "shape.alignText": "alignText",
  "ui.linkTextBox": "createLink", "shape.link": "createLink", "shape.breakLink": "breakLink", "wordArt.style": "wordArtStyles", "wordArt.textFill": "textFill",
  "wordArt.textOutline": "textOutline", "wordArt.transform": "transform", "shape.size": "size", "shape.rotation": "rotate",
  "chart.title": "chartTitle", "chart.legend": "legend", "chart.dataLabels": "dataLabels", "chart.editData": "editData", "chart.type": "chartType",
  "smartArt.addShape": "addShape", "smartArt.promote": "promote", "smartArt.demote": "demote", "smartArt.textPane": "textPane", "smartArt.layout": "smartArtLayouts",
  "smartArt.colors": "changeColors", "smartArt.reset": "resetGraphic",
  "equation.inputFormat": "unicodeMath", "equation.convert": "convert", "equation.normalText": "normalText", "equation.display": "equationDisplay",
  "equation.number": "equationNumber", "equation.justify": "justification", "equation.exit": "closeEquation", "equation.insertStructure": "structures",
  "equation.insertSymbol": "symbol",
  "insert.closeHeader": "closeHeaderFooter", "hf.previous": "previousSection", "hf.next": "nextSection", "layout.linkToPrevious": "linkToPrevious",
  "layout.differentFirstPage": "differentFirstPage", "layout.differentOddEven": "differentFirstPage", "hf.position": "headerPosition",
  "outline.promoteToHeading1": "promoteToHeading1", "outline.promote": "promote", "outline.demote": "demote", "outline.demoteToBody": "demoteToBody",
  "outline.moveUp": "moveUp", "outline.moveDown": "moveDown", "outline.expand": "expand", "outline.collapse": "collapse", "outline.showLevel": "showLevel",
  "outline.close": "closeOutline",
  "developer.richText": "richTextControl", "developer.plainText": "plainTextControl", "developer.picture": "pictureControl",
  "developer.buildingBlock": "buildingBlockControl", "developer.checkBox": "checkBoxControl", "developer.comboBox": "comboBoxControl",
  "developer.dropDown": "dropDownControl", "developer.datePicker": "datePickerControl", "developer.repeatingSection": "repeatingSectionControl",
  "developer.designMode": "designMode", "developer.properties": "controlProperties", "developer.removeControl": "removeControl",
  "tools.search": "tellMe", "tools.customizeRibbon": "gear", "tools.customizeKeyboard": "keyboard", "file.options": "gear", "ui.checkForUpdates": "update",
  "ui.discord": "discord", "font.missing": "missingFonts", "readAloud.playPause": "readAloud", "readAloud.stop": "readAloud",
  "caret.pastCitation": "citation",
};

/** Fallback by id prefix when a command has no icon of its own. */
const BY_PREFIX: [string, IconName][] = [
  ["format.", "font"], ["para.", "pilcrow"], ["list.", "multilevel"], ["styles.", "styles"], ["insert.", "plus"], ["table.", "table"], ["picture.", "picture"],
  ["shape.", "shapes"], ["arrange.", "position"], ["layout.", "margins"], ["references.", "toc"], ["mailings.", "envelopes"], ["review.", "comment"],
  ["view.", "printLayout"], ["outline.", "outlineView"], ["equation.", "equation"], ["draw.", "pen"], ["design.", "themes"], ["chart.", "chart"],
  ["smartArt.", "smartArt"], ["developer.", "controlProperties"], ["fields.", "field"], ["file.", "textFromFile"], ["edit.", "clipboard"], ["select.", "select"],
  ["text.", "textBox"], ["readAloud.", "readAloud"], ["canvas.", "canvas"], ["wordArt.", "wordArt"], ["tools.", "gear"], ["proof.", "language"], ["hf.", "header"],
];

/** The icon for a command id (`ui.dialog:<name>` for dialogs), or null when nothing fits. */
export function iconFor(id: string): IconName | null {
  const direct = BY_COMMAND[id];
  if (direct) return direct;
  for (const [prefix, icon] of BY_PREFIX) if (id.startsWith(prefix)) return icon;
  return null;
}
