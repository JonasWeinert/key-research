// Pane building blocks are @key/office-kit's (`@key/office-kit/panes/kit`); `pane` and `onEditor`
// register into the DOCX editor's registry.
import { onEditor as kitOnEditor, pane as kitPane, type PaneSpec } from "@key/office-kit/panes/kit";
import { docxRegistry, type EditorController } from "../state/editor";

export * from "@key/office-kit/panes/kit";

export function pane(spec: PaneSpec): void {
  kitPane(spec, docxRegistry);
}
/** Runs `hook` for each DOCX editor a pane column shows (UI requests panes answer, listeners). */
export function onEditor(hook: (editor: EditorController) => () => void): void {
  kitOnEditor(hook, docxRegistry);
}
