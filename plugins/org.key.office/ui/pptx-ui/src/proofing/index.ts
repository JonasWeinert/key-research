// Proofing on the slide (Check Spelling as You Type): the squiggles (state.ts), the context menu's
// rows (menu.ts, the office kit's rows), Review › Proofing's check box (`proof.check`, a host
// command the UI runs), the office kit's Spelling & Grammar pane on the deck's walk
// (dialogs/format/spelling-source.ts) and F7 / ⇧F7, as in the DOCX editor.
import { attachProofingKeys, registerSpellingPane, type ProofingStatusState } from "@key/office-kit/proofing";
import type { EditorController } from "@key/office-kit/state/editor";
import { deckSpelling } from "../dialogs/format/spelling-source";
import { pptxRegistry, registerUiCommand } from "../state/controller";
import { proofStore, setProofing, type ProofState } from "./state";
import "./proofing.css";

export { useProofMenu } from "./menu";
export { proofingOn, proofStore, useProofing } from "./state";

registerUiCommand("proof.check", async (editor, params) => {
  const value = (params as { value?: unknown } | undefined)?.value;
  await setProofing(editor, typeof value === "boolean" ? value : undefined);
});

registerSpellingPane(pptxRegistry, deckSpelling);

/** The status bar's proofing item: issues on the current slide, still checking, or off. */
export function deckProofingStatus({ proofing, on }: ProofState): ProofingStatusState {
  return { on, issues: proofing ? proofing.marks.length : null, pending: proofing?.pending, scope: "slide" };
}

const attached = new WeakSet<EditorController>();

/** Starts the editor's proofing (squiggles from its patches), F7 and ⇧F7; once per editor. */
export function attachProofing(editor: EditorController): void {
  if (attached.has(editor)) return;
  attached.add(editor);
  proofStore(editor);
  attachProofingKeys(editor);
}
