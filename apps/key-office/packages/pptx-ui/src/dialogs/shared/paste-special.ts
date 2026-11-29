// Home › Paste › Paste Special… (`pasteSpecial`): the office kit's Paste Special bound to DeckCraft
// (egui `dlg_paste_special`): Use Destination Theme, Keep Source Formatting, Picture (PNG) or Keep
// Text Only, as `edit.pasteSpecial {as}`. `edit.pasteSpecial` without `as` opens it.
import { registerPasteSpecialDialog, type PasteChoices, type PasteSpecialBinding } from "@key/office-kit/dialogs/shared/paste-special";
import { obj } from "@key/office-kit/dialogs/engine";
import { pptxRegistry, registerInputDialog } from "../../state/controller";

export const PASTE_FORMATS: PasteChoices = {
  formats: [
    { id: "destinationTheme", label: "Use Destination Theme", hint: "Pastes the copied slides or objects in this presentation's theme colours and fonts." },
    { id: "keepSource", label: "Keep Source Formatting", hint: "Keeps the colours and fonts the copied objects had where they came from." },
    { id: "picture", label: "Picture (PNG)", hint: "Pastes the copied objects as one picture." },
    { id: "text", label: "Keep Text Only", hint: "Drops all formatting and pastes plain text." },
  ],
  initial: "destinationTheme",
};

export const pptxPasteSpecialBinding: PasteSpecialBinding = {
  given: () => PASTE_FORMATS,
  load: async () => PASTE_FORMATS,
  apply: async (editor, as) => void (await editor.run("edit.pasteSpecial", { as })),
};

registerPasteSpecialDialog(pptxRegistry, "pasteSpecial", pptxPasteSpecialBinding);

registerInputDialog((id, params) => {
  if (id !== "edit.pasteSpecial") return null;
  const as = obj(params).as;
  return typeof as === "string" && as ? null : "pasteSpecial";
});
