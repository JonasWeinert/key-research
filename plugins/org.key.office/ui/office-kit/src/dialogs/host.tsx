// The open dialogs, each over the one it was opened from, and the `ui.*` commands every editor
// shell answers the same way (open a dialog, toggle a pane, focus the document).
import { useCallback } from "react";
import { registerUiCommand, useEditorState, type EditorController, type OpenDialog } from "../state/editor";

// An editor's dialogs may register ui.dialog themselves (docx-ui's Dialogs A); this is the fallback.
registerUiCommand("ui.dialog", (editor, params) => {
  const p = (params ?? {}) as { name?: string; id?: string } & Record<string, unknown>;
  const id = p.name ?? p.id;
  if (id) editor.openDialog(id, p);
});
registerUiCommand("ui.pane", (editor, params) => {
  const p = (params ?? {}) as { id?: string; show?: boolean };
  if (p.id) editor.togglePane(p.id, p.show);
});
registerUiCommand("ui.focusDocument", (editor) => editor.focus());

/** The open dialogs. Each dialog draws its own Key sheet (dialogs/Sheet: backdrop, Esc, focus);
 *  this only mounts them and gives focus back to the document when the last one closes. */
export function DialogHost({ editor }: { editor: EditorController }) {
  const dialogs = useEditorState((s) => s.dialogs);
  return (
    <>
      {dialogs.map((d) => (
        <OpenDialogView key={d.key} editor={editor} entry={d} />
      ))}
    </>
  );
}

function OpenDialogView({ editor, entry }: { editor: EditorController; entry: OpenDialog }) {
  const Component = editor.registry.dialogFor(entry.id);
  const close = useCallback(() => {
    editor.closeDialog(entry.key);
    if (!editor.state.dialogs.length) editor.focus();
  }, [editor, entry.key]);
  if (!Component) return null;
  return <Component editor={editor} props={entry.props} close={close} />;
}
