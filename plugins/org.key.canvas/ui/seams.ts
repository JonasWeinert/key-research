// What the canvas takes from other plugins, through their renderer seams (never their modules):
// the library's item dragging, drops and links (`org.key.library.items`), and the notes'
// editor and helpers (`org.key.notes.editing`, core, always on). With the library off, cards
// can't be dragged out, drops from outside are not imported and links are not drawn.
import { createElement } from "react";
import { seam, useSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import type { LibraryItems } from "../../../apps/key-office/apps/key/src/renderer/plugins/library";
import type { NotesEditing } from "../../../apps/key-office/apps/key/src/renderer/plugins/notes";
import type { DraggedItem, ItemLink, NoteEditorProps } from "../../../apps/key-office/apps/key/src/renderer/note-editor";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";

const library = () => seam<LibraryItems>("org.key.library.items");
function notes(): NotesEditing {
  const found = seam<NotesEditing>("org.key.notes.editing");
  if (!found) throw Error("Notes are not loaded");
  return found;
}

export const hasItemDrag = (data: DataTransfer | null) => library()?.hasItemDrag(data as DataTransfer) ?? false;
export const hasExternalDrop = (data: DataTransfer | null) => library()?.hasExternalDrop(data) ?? false;
export const readItemDrag = (data: DataTransfer): DraggedItem[] => library()?.readItemDrag(data) ?? [];
export const setItemDrag = (data: DataTransfer, items: DraggedItem[]) => library()?.setItemDrag(data, items);
export const importDrop = (invoke: Invoke, workspaceId: string, data: DataTransfer): Promise<DraggedItem[]> => library()?.importDrop(invoke, workspaceId, data) ?? Promise.resolve([]);
export const itemLinks: LibraryItems["itemLinks"] = (invoke, workspaceId, item) => {
  const items = library();
  return items ? items.itemLinks(invoke, workspaceId, item) : Promise.reject(Error("The library is turned off in Settings › Plugins"));
};
export const itemHref = (item: ItemLink) => notes().itemHref(item);
export const markdownToPlainText = (markdown: string) => notes().markdownToPlainText(markdown);
export const noteSources: NotesEditing["noteSources"] = (invoke, workspaceId) => notes().noteSources(invoke, workspaceId);

/** The notes' editor, drawn while the notes plugin provides it. */
export function NoteEditor(props: NoteEditorProps) {
  const editing = useSeam<NotesEditing>("org.key.notes.editing");
  return editing ? createElement(editing.NoteEditor, props) : null;
}
