// Dialogs A: import each dialog module here so it registers itself.
import { registerUiCommand } from "../../state/editor";
import "./input-dialogs";
import "./prompt";
import "./font";
import "./paragraph";
import "./tabs";
import "./borders";
import "./enclose";
import "./phonetic";
import "./define-bullet";
import "./define-list";
import "./manage-styles";
import "./style-form";
import "./find-replace";
import "./date-time";
import "./field";
import "./symbol";
import "./columns";
import "./drop-cap";
import "./chart";
import "./smart-art";
import "./bookmark";
import "./icons";
import "./link";
import "./paste-special";
import "./page-setup";
import "./line-numbers";
import "./hyphenation";
import "./table-tools";
import "./picture-size";
import "./simple-forms";
import "./control-properties";
import "./numbering";
import "./properties";
import "./format-picture";
import "./text-box-link";
import "./lock-tracking";

// `ui.dialog {name, …}` (ribbon buttons, dialog launchers, menus) opens the dialog registered under
// `name` with the rest as its props. Engine `{open: name}` requests arrive as `{kind: "dialog", id}`
// and open through EditorController.apply.
registerUiCommand("ui.dialog", (editor, params) => {
  const p = (params ?? {}) as Record<string, unknown>;
  if (typeof p.name === "string" && p.name) editor.openDialog(p.name, p);
});
registerUiCommand("ui.closeDialog", (editor) => editor.closeDialog());
