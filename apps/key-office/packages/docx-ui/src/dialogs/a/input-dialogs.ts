// The dialog a user-run command opens when it lacks the input it needs (egui's `input_dialog`,
// crates/ui-egui/src/app/commands.rs): Insert Symbol without a character opens Symbol, Tabs without
// settings opens Tabs, and so on. Dialogs B's names are listed too; a name opens only once its
// dialog is registered, otherwise the command goes to the engine as before.
import { registerInputDialog } from "../../state/editor";

type P = Record<string, unknown>;
const has = (p: P, k: string) => p[k] !== undefined && p[k] !== null;
const none = (p: P) => Object.keys(p).length === 0;
const any = (p: P, keys: string[]) => keys.some((k) => has(p, k));

export function inputDialog(id: string, params: unknown): string | null {
  const p = (params && typeof params === "object" ? params : {}) as P;
  switch (id) {
    // Mailings
    case "mailings.rules": {
      if (has(p, "field")) return null;
      const rule = typeof p.rule === "string" ? p.rule.toUpperCase() : undefined;
      return rule === undefined || rule === "IF" ? "ruleIf" : rule === "SKIPIF" ? "ruleSkipIf" : null;
    }
    case "mailings.recipients": return any(p, ["csv", "path", "data", "rows"]) ? null : "recipientList";
    case "mailings.editRecipients": return has(p, "rows") ? null : "recipientList";
    case "mailings.insertField": return has(p, "field") ? null : "insertMergeField";
    case "mailings.findRecipient": return has(p, "text") ? null : "findRecipient";
    case "mailings.finish": return any(p, ["path", "records", "from", "to"]) ? null : "mergeRecords";
    case "mailings.printDocuments": return any(p, ["records", "from", "to"]) ? null : "printRecords";
    case "mailings.envelopes": return none(p) ? "envelopes" : null;
    case "mailings.labels": return none(p) ? "labels" : null;
    // Insert
    case "insert.symbol": return has(p, "char") ? null : "symbol";
    case "insert.icon": return has(p, "id") ? null : "icons";
    case "insert.field": return has(p, "instr") ? null : "field";
    case "insert.smartArt": return any(p, ["layout", "items"]) ? null : "insertSmartArt";
    case "insert.chart": return any(p, ["type", "data"]) ? null : "insertChart";
    case "chart.type": return has(p, "type") ? null : "changeChartType";
    case "chart.editData": return any(p, ["data", "categories", "series"]) ? null : "chartData";
    case "insert.bookmark":
    case "insert.deleteBookmark": return has(p, "name") ? null : "bookmark";
    case "format.enclose": return "shape" in p ? null : "enclose";
    case "insert.crossReference": return has(p, "target") ? null : "crossReference";
    // Tables and paragraphs
    case "table.properties": return none(p) ? "tableProperties" : null;
    case "table.cellMargins": return none(p) ? "tableCellMargins" : null;
    case "table.formula": return has(p, "formula") ? null : "tableFormula";
    case "table.sort": return none(p) ? "tableSort" : null;
    case "table.split": return none(p) ? "splitCells" : null;
    case "table.fromText": return none(p) ? "textToTable" : null;
    case "table.toText": return none(p) ? "tableToText" : null;
    case "para.tabs": return none(p) ? "tabs" : null;
    case "para.borders": return none(p) ? "borders" : null;
    case "design.pageBorders": return none(p) ? "pageBorders" : null;
    // References
    case "references.noteOptions": return none(p) ? "noteOptions" : null;
    case "references.caption": return none(p) ? "caption" : null;
    case "references.index": return none(p) ? "index" : null;
    case "references.tableOfFigures": return none(p) ? "tableOfFigures" : null;
    case "references.markEntry": return has(p, "entry") ? null : "markEntry";
    case "references.sources": return none(p) ? "sourceManager" : null;
    case "references.citation": return has(p, "tag") || has(p, "source") ? null : "createSource";
    // Other
    case "file.rename": return has(p, "name") ? null : "renameDocument";
    case "file.encrypt": return "password" in p ? null : "encryptPassword";
    case "file.protect":
    case "review.restrict": return none(p) ? "restrictEditing" : null;
    case "fields.setCode": return has(p, "code") ? null : "editFieldCode";
    case "picture.size": return none(p) ? "pictureSize" : null;
    case "list.define": return "levels" in p ? null : "defineList";
    case "review.trackingOptions": return none(p) ? "trackChangesOptions" : null;
    case "review.compare": return has(p, "path") || has(p, "text") ? null : "compare";
    case "review.combine": return has(p, "path") || has(p, "text") ? null : "combine";
    case "review.wordCount": return none(p) ? "wordCount" : null;
    case "review.language": return none(p) ? "language" : null;
    case "tools.autocorrect": return none(p) ? "autoCorrect" : null;
    case "tools.templates": return "templates";
    case "tools.macros": return any(p, ["run", "define", "delete"]) ? null : "macros";
    case "styles.organizer": return has(p, "path") ? null : "organizer";
    case "developer.properties": return none(p) ? "controlProperties" : null;
    default: return null;
  }
}

registerInputDialog(inputDialog);
