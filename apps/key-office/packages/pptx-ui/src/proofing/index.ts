// Proofing on the slide (Check Spelling as You Type): the squiggles (state.ts), the context menu's
// rows (menu.ts), Review › Proofing's check box (`proof.check`, a host command the UI runs) and F7.
import type { EditorController } from "@key/office-kit/state/editor";
import { registerUiCommand } from "../state/controller";
import { proofStore, setProofing } from "./state";
import "./proofing.css";

export { useProofMenu } from "./menu";
export { proofingOn, proofStore, useProofing } from "./state";

registerUiCommand("proof.check", async (editor, params) => {
  const value = (params as { value?: unknown } | undefined)?.value;
  await setProofing(editor, typeof value === "boolean" ? value : undefined);
});

const attached = new WeakSet<EditorController>();

/** Starts the editor's proofing (squiggles from its patches) and F7 → Spelling; once per editor. */
export function attachProofing(editor: EditorController): void {
  if (attached.has(editor)) return;
  attached.add(editor);
  proofStore(editor);
  editor.onKey((e) => {
    if (e.key !== "F7" || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return false;
    editor.openDialog("spelling");
    return true;
  });
}
