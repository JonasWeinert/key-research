// The editors of this window's document tabs, by view id: Key's own panels (the inspector's
// Document section, ui/DocumentInfo.tsx) read and change the open document through
// them. Light on purpose (types only): importing it never loads the editor.
import type { EditorController } from "@key/docx-ui";

const editors = new Map<string, EditorController>();
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((listener) => listener());

/** A document tab's editor opened (`editor`) or went (`null`). */
export function setDocumentEditor(viewId: string, editor: EditorController | null) {
  if (editor) editors.set(viewId, editor);
  else if (editors.has(viewId)) editors.delete(viewId);
  else return;
  changed();
}

export const documentEditor = (viewId: string) => editors.get(viewId);
/** Every document tab's editor in this window, by view id (a review places its outputs in one). */
export const documentEditors = () => [...editors];

export function onDocumentEditors(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Show a document's Info (its properties and statistics) in the inspector. */
export { SHOW_DOCUMENT_INFO } from "../../../apps/key-office/apps/key/src/renderer/contributions/inspector";
