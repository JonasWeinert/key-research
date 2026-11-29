// Insert › Symbols › Symbol (`symbol`): the office kit's Symbol bound to DeckCraft (egui `dlg_symbol`).
// DeckCraft's `insert.symbol {text}` takes no font, so the grid shows the text's font and there is
// no font box; Insert enters the selected shape's text first when no text is being edited
// (`text.edit`), as egui does. `insert.symbol` without `text` opens it.
import { registerSymbolDialog, type PrefStore, type SymbolBinding } from "@key/office-kit/dialogs/shared/symbol";
import { obj } from "@key/office-kit/dialogs/engine";
import type { SelectionGeometry } from "../../engine/protocol";
import { pptxRegistry, registerInputDialog } from "../../state/controller";

/** Per-viewer conveniences (recent symbols), kept like the editor's other preferences. */
export const pptxPrefs: PrefStore = {
  load<T>(key: string, fallback: T): T {
    try {
      const raw = localStorage.getItem(`key-pptx.${key}`);
      return raw == null ? fallback : (JSON.parse(raw) as T);
    } catch {
      return fallback;
    }
  },
  save(key: string, value: unknown): void {
    try {
      localStorage.setItem(`key-pptx.${key}`, JSON.stringify(value));
    } catch {
      /* storage unavailable: the preference lasts for this dialog only */
    }
  },
};

export const pptxSymbolBinding: SymbolBinding = {
  textFont: async (editor) => editor.state.format.font ?? "",
  insert: async (editor, char) => {
    if ((editor.state.selection as unknown as Partial<SelectionGeometry>).kind !== "text") await editor.run("text.edit", {});
    await editor.run("insert.symbol", { text: char });
  },
  prefs: pptxPrefs,
};

registerSymbolDialog(pptxRegistry, "symbol", pptxSymbolBinding);

registerInputDialog((id, params) => {
  if (id !== "insert.symbol") return null;
  const text = obj(params).text;
  return typeof text === "string" && text ? null : "symbol";
});
