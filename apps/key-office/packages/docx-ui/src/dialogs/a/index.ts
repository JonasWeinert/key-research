// Dialogs A: import each dialog module here so it registers itself.
import { registerUiCommand } from "../../state/editor";
import "./prompt";

// `ui.dialog {name, …}` (ribbon buttons, dialog launchers, menus) opens the dialog registered under
// `name` with the rest as its props. Engine `{open: name}` requests arrive as `{kind: "dialog", id}`
// and open through EditorController.apply.
registerUiCommand("ui.dialog", (editor, params) => {
  const p = (params ?? {}) as Record<string, unknown>;
  if (typeof p.name === "string" && p.name) editor.openDialog(p.name, p);
});
registerUiCommand("ui.closeDialog", (editor) => editor.closeDialog());
