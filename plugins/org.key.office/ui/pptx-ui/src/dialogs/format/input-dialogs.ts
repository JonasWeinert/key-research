// The dialog a PowerPoint Format/Review/slide command opens when it is run without its input (egui's
// `input_dialog`): Alt Text without text, Replace Fonts without fonts, Action Settings without an
// action, the renames without a name… Commands the engine answers with a dialog request of its own
// (`shape.sizePosition {}`, `format.columns {}`) need no entry: the request opens the dialog.
import { registerInputDialog } from "../../state/controller";

type P = Record<string, unknown>;
const has = (p: P, k: string) => p[k] !== undefined && p[k] !== null;
/** No settings, ignoring the shapes they act on and the dialog's own bookkeeping. */
const bare = (p: P) => Object.keys(p).every((k) => k === "ids" || k === "id" || k === "command" || p[k] === undefined);

export function formatInputDialog(id: string, params: unknown): string | null {
  const p = (params && typeof params === "object" ? params : {}) as P;
  switch (id) {
    case "shape.altText": return has(p, "text") || has(p, "decorative") ? null : "altText";
    case "font.replace": return has(p, "from") && has(p, "to") ? null : "replaceFonts";
    // Reading commands the ribbon and the status bar run to open their dialogs (Spelling & Grammar
    // is the office kit's pane, `review.spelling` a UI command).
    case "review.accessibility": return bare(p) ? "accessibility" : null;
    case "smartArt.nodes": return bare(p) ? "smartArtText" : null;
    case "smartArt.setNodes": return has(p, "nodes") || has(p, "lines") || has(p, "text") || has(p, "title") ? null : "smartArtText";
    case "review.thesaurus": return has(p, "word") ? null : "thesaurus";
    case "review.dictionary": return bare(p) ? "dictionary" : null;
    case "shape.action": return has(p, "action") ? null : "action";
    case "section.rename": return has(p, "name") ? null : "renameSection";
    case "shape.rename": return has(p, "name") ? null : "renameShape";
    case "master.renameLayout": return has(p, "name") ? null : "renameLayout";
    case "picture.compress": return bare(p) ? "pictureCompress" : null;
    case "chart.options": return bare(p) ? "chartElements" : null;
    case "media.options": return bare(p) ? "mediaOptions" : null;
    case "master.placeholders": return bare(p) ? "masterLayout" : null;
    case "handout.placeholders": return bare(p) ? "handoutPlaceholders" : null;
    case "notes.placeholders": return bare(p) ? "notesPlaceholders" : null;
    default: return null;
  }
}

registerInputDialog(formatInputDialog);
