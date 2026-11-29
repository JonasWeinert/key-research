// Language (Review › Language, the status bar's language): the office kit's Language dialog bound
// to DeckCraft (egui's dialogs/body.rs `dlg_language`, dialogs/language.rs, status.rs). It opens
// on the selection's proofing language and Do Not Check Spelling; Apply to: the selected text, or
// the whole presentation (all there is with nothing selected, and what Set for All Text… opens on).
// OK runs `format.language` or `format.languageAll` with `{lang, noProof}`.
import { query } from "@key/office-kit/dialogs/engine";
import { registerLanguageDialog, type LanguageBinding } from "@key/office-kit/dialogs/shared/language";
import type { EditorController } from "@key/office-kit/state/editor";
import type { SelectionGeometry } from "../../engine/protocol";
import { pptxRegistry } from "../../state/controller";
import { DECK_LANGUAGES, firstRunNoProof } from "./text-params";

const selection = (editor: EditorController) => editor.state.selection as unknown as Partial<SelectionGeometry>;

/** The shape whose text is edited, else the first selected one. */
function shapeOf(editor: EditorController): number | undefined {
  const s = selection(editor);
  if (s.editing && !s.editing.notes) return s.editing.shape;
  return s.shapes?.[0];
}

export const pptxLanguage: LanguageBinding = {
  languages: DECK_LANGUAGES,
  start(editor, props) {
    const s = selection(editor);
    const canSelect = s.kind === "text" || s.kind === "cells" || (s.shapes?.length ?? 0) > 0;
    return {
      lang: editor.state.format.lang || "en-US",
      noProof: false,
      detect: false,
      whole: !canSelect || props.command === "format.languageAll" || props.scope === "all",
      canSelect,
    };
  },
  async refine(editor) {
    const id = shapeOf(editor);
    if (id === undefined) return {};
    const noProof = firstRunNoProof(await query(editor, "shape.inspect", { id }));
    return noProof === undefined ? {} : { noProof };
  },
  detect: false,
  scope: { kind: "radio", selected: "Selected text", whole: "Whole presentation" },
  titles: { selected: "Mark selected text as", whole: "Mark all text in the presentation as" },
  ok: ({ state: { lang, noProof, whole }, run }) => run(whole ? "format.languageAll" : "format.language", { lang, noProof }),
};

registerLanguageDialog(pptxRegistry, "language", pptxLanguage);
