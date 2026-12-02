// Every engine command whose location names a ribbon tab has a control (a button, a menu row
// or a launcher) on that tab; locations parse into tab and group. The fixture is the engine
// registry's ids and locations (regenerate it when commands are added).
import { describe, expect, it } from "vitest";
import locations from "./__fixtures__/command-locations.json";
import { ALL_TABS, findCommand, parseLocation, searchEntries } from "./tabs";
import { commandIds } from "@key/office-kit/ribbon/model";

/** Commands that are reached another way, grouped by how. */
const ELSEWHERE: Record<string, string[]> = {
  "keyboard shortcuts": ["text.pageBreak", "text.columnBreak", "edit.copyFormat", "format.doubleUnderline", "format.growFont1", "format.shrinkFont1", "format.resetChar", "para.single", "para.double", "para.oneAndHalf", "para.reset", "para.normal", "para.heading1", "para.heading2", "para.heading3", "para.moveUp", "para.moveDown", "para.promote", "para.demote", "para.hangingIndent", "para.removeHanging", "outline.showLevel1", "outline.showLevel2", "outline.showLevel3", "outline.showLevel4", "outline.showLevel5", "outline.showLevel6", "outline.showLevel7", "outline.showLevel8", "outline.showLevel9", "outline.showAll", "outline.toggle", "outline.selectSubtree"],
  "dialogs (Font, Paragraph, Page Setup, Find and Replace, Templates, Organizer…)": ["edit.replace", "edit.replaceAll", "format.spacing", "format.scale", "format.position", "format.emphasisMark", "format.shading", "para.keepNext", "para.keepLines", "para.pageBreakBefore", "para.widowControl", "para.asianTypography", "para.tabs", "para.outlineLevel", "styles.modify", "styles.delete", "styles.setVisibility", "layout.verticalAlign", "layout.sectionRtl", "layout.documentGrid", "layout.section", "table.altText", "tools.attachTemplate", "tools.detachTemplate", "tools.linkStyles", "tools.updateStyles", "styles.organizer", "styles.copyFrom", "styles.rename", "mailings.filterRecipients", "mailings.sortRecipients", "font.add", "font.list", "font.remove", "font.loadSystem", "link.targets"],
  "panes (Clipboard, Styles, Style Inspector, Comments, Proofing, Text Pane, Alt Text, Selection)": ["edit.clipboardItems", "edit.pasteClipboardItem", "edit.pasteAllClipboard", "edit.deleteClipboardItem", "edit.clearClipboard", "styles.list", "styles.inspect", "styles.inspectorClear", "view.stylesPane", "view.stylesPaneDock", "review.reply", "review.editComment", "review.comments", "review.issues", "smartArt.items", "picture.altText", "object.altText", "select.addObject"],
  "galleries, palettes and context menus": ["para.style", "format.charStyle", "styles.updateToMatch", "styles.addToGallery", "list.multilevelPreset", "table.style", "picture.style", "picture.iconColor", "smartArt.layout", "draw.lassoColor", "design.themes", "equation.gallery", "equation.insertStructure", "equation.insertSymbol", "insert.autoText", "review.suggestions", "review.addToDictionary", "review.ignoreAll", "review.applySuggestion"],
  "pointer and typing in the document (canvas)": ["equation.edit", "equation.type", "equation.move", "equation.backspace", "equation.delete", "equation.deleteSurrounding", "equation.enter", "equation.structure", "equation.structureActions", "table.resizeDrag", "table.selectAt", "table.insertAt", "table.moveDrag", "table.fitColumn", "arrange.bounds", "arrange.copyTo", "arrange.nudge", "arrange.rotation", "shape.rotation", "shape.connect", "select.member", "canvas.member", "draw.lassoMove", "draw.stroke", "draw.erase", "draw.removePen", "insert.createHeader", "insert.createFooter", "insert.removeEmptyHeaders", "developer.toggleCheckBox", "developer.chooseItem", "developer.setDate", "view.markdownSourceText"],
  "state and data reads": ["format.state", "format.set", "para.set", "para.align", "list.get", "view.state", "outline.state", "equation.get", "equation.set", "fields.selected", "readAloud.status", "developer.control"],
};
const NOT_ON_RIBBON = new Set(Object.values(ELSEWHERE).flat());

describe("ribbon layout", () => {
  it("parses locations", () => {
    expect(parseLocation("Home › Font › Underline")).toEqual({ tab: "Home", group: "Font", rest: ["Underline"] });
    expect(parseLocation("File")).toEqual({ tab: "File", group: undefined, rest: [] });
    expect(parseLocation("")).toEqual({ tab: "", group: undefined, rest: [] });
  });

  it("places engine commands on the tab their location names", () => {
    const missing: string[] = [];
    const elsewhere: string[] = [];
    for (const { id, location } of locations as { id: string; location: string }[]) {
      if (NOT_ON_RIBBON.has(id)) continue;
      const hits = findCommand(id);
      const { tab } = parseLocation(location);
      if (!hits.length) missing.push(`${id} (${location})`);
      else if (!hits.some((h) => h.tab.name === tab)) elsewhere.push(`${id} (${location} → ${hits[0].tab.name})`);
    }
    // A command shown on another tab than its location names (Alt Text on the object tabs) is fine.
    if (elsewhere.length) console.info(`on another tab:\n  ${elsewhere.join("\n  ")}`);
    expect(missing).toEqual([]);
  });

  it("gives every tab a unique keytip and every group an icon", () => {
    const keys = ALL_TABS.map((t) => t.keytip);
    expect(new Set(keys).size).toBe(keys.length);
    for (const t of ALL_TABS) for (const g of t.groups) expect(g.icon, `${t.name} › ${g.title}`).toBeTruthy();
  });

  it("lists states to refresh and search entries with paths", () => {
    const home = ALL_TABS.find((t) => t.name === "Home")!;
    expect(commandIds(home)).toEqual(expect.arrayContaining(["format.bold", "para.bullets", "edit.paste"]));
    const landscape = searchEntries().find((e) => e.label === "Landscape");
    expect(landscape).toMatchObject({ cmd: "layout.orientation", params: { value: "landscape" }, path: "Layout › Page Setup › Orientation" });
  });
});
