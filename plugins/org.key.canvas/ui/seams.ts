// What the canvas takes from other plugins, through their renderer seams (never their modules):
// the library's item dragging, drops and links (`org.key.library.items`), and the notes'
// editor (`org.key.notes.editing`). With the library off, cards can't be dragged out, drops
// from outside are not imported and links are not drawn. With notes off, note cards show their
// text, unedited, and come back as notes when it is on again. Item links, plain text and the
// search palette that adds to the canvas (`org.key.shell.palette`) are the shell's.
import { createElement, useMemo } from "react";
import { seam, SHELL_PALETTE, useSeam, type ShellPalette } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import type { PaletteProps } from "../../../apps/key-office/apps/key/src/renderer/Palette";
import type { LibraryItems } from "../../org.key.library/ui/index";
import type { NotesEditing, NoteEditorProps } from "../../org.key.notes/ui/api";
import type { DraggedItem } from "../../../apps/key-office/apps/key/src/renderer/item-link";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { markdownToPlainText } from "../../../apps/key-office/apps/key/src/renderer/markdown-plain-text";
export { itemHref } from "../../../apps/key-office/apps/key/src/renderer/item-link";
export { markdownToPlainText };

const library = () => seam<LibraryItems>("org.key.library.items");

export const hasItemDrag = (data: DataTransfer | null) => library()?.hasItemDrag(data as DataTransfer) ?? false;
export const hasExternalDrop = (data: DataTransfer | null) => library()?.hasExternalDrop(data) ?? false;
export const readItemDrag = (data: DataTransfer): DraggedItem[] => library()?.readItemDrag(data) ?? [];
export const setItemDrag = (data: DataTransfer, items: DraggedItem[]) => library()?.setItemDrag(data, items);
export const importDrop = (invoke: Invoke, workspaceId: string, data: DataTransfer): Promise<DraggedItem[]> => library()?.importDrop(invoke, workspaceId, data) ?? Promise.resolve([]);
export const itemLinks: LibraryItems["itemLinks"] = (invoke, workspaceId, item) => {
  const items = library();
  return items ? items.itemLinks(invoke, workspaceId, item) : Promise.reject(Error("The library is turned off in Settings › Plugins"));
};
export type NoteSources = Partial<ReturnType<NotesEditing["noteSources"]>>;
/** What the notes' editor reads in this workspace: empty while notes is off (nothing reads it then). */
export function useNoteSources(invoke: Invoke, workspaceId: string): NoteSources {
  const editing = useSeam<NotesEditing>("org.key.notes.editing");
  return useMemo(() => editing?.noteSources(invoke, workspaceId) ?? {}, [editing, invoke, workspaceId]);
}

/** The notes' editor while the notes plugin provides it; else the note's text, unedited. */
export function NoteEditor(props: Omit<NoteEditorProps, "searchSources" | "resolveSource" | "onOpenSource"> & Partial<Pick<NoteEditorProps, "searchSources" | "resolveSource" | "onOpenSource">>) {
  const editing = useSeam<NotesEditing>("org.key.notes.editing");
  if (editing && props.searchSources && props.resolveSource && props.onOpenSource) return createElement(editing.NoteEditor, props as NoteEditorProps);
  return createElement("p", { className: `kx-note-plain ${props.className ?? ""}` }, markdownToPlainText(props.value));
}

/** The shell's search palette (`org.key.shell.palette`), to add notes, sources and pages to the
 *  canvas: the shell provides it as it starts, so a canvas tab never imports the shell's modules. */
export function Palette(props: PaletteProps) {
  const shell = useSeam<ShellPalette>(SHELL_PALETTE);
  return shell ? createElement(shell.Palette, props) : null;
}
