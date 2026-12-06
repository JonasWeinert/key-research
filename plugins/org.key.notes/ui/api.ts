// org.key.notes's seams for other plugins' UI (types only: `import type` from here is no runtime
// dependency on the package). Provided by ui/index.tsx while notes is on; consumers draw nothing
// of notes, or a plain fallback, while it is off.
import type { ComponentType } from "react";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import type { NoteEditorProps } from "./note-editor/types";
import type { CommentEditorProps } from "./note-editor/CommentEditor";
import type { noteSources } from "../../../apps/key-office/apps/key/src/renderer/note-sources";
import type { EditorTarget } from "./note-editor/targets";
import type { ItemLink } from "../../../apps/key-office/apps/key/src/renderer/item-link";

export type { NoteCheckIssue, NoteCiteItem, NoteCiteRequest, NoteCiteResult, NoteCiteStyle, NoteEditorHandle, NoteEditorProps, NoteMediaHost, QuoteInsert, SourceRef, CitationFinderRequest } from "./note-editor/types";
export type { EditorTarget } from "./note-editor/targets";

/** `org.key.notes.editing`: the note editor and what it reads, for other plugins' and the
 *  shell's views that show or edit Markdown as a note does (a source's notes, a database row's
 *  body, a Markdown file, a canvas's note cards, previews and embeds). */
export interface NotesEditing {
  /** The block editor (loaded on first use). */
  NoteEditor: ComponentType<NoteEditorProps>;
  /** R21: the note editor as a comment box (compact toolbar, ⌘↩ saves, Escape cancels). */
  CommentEditor: ComponentType<CommentEditorProps>;
  /** Fetches the editor ahead of use, so the first editor draws without shifting the page. */
  loadNoteEditor: () => Promise<unknown>;
  /** What an editor in a workspace reads: search, citations, media, opening items. */
  noteSources: (invoke: Invoke, workspaceId: string) => ReturnType<typeof noteSources>;
  /** The window's editable notes (most recently focused first), to insert into at their cursor. */
  editorTargets: () => EditorTarget[];
  onEditorTargets: (listener: () => void) => () => void;
  /** Opens a note at a passage (where a highlight is used). */
  openNoteAt: (workspaceId: string, noteId: string, text: string | undefined, title?: string) => unknown;
  /** The shell's item links and plain text, kept here for consumers written against them. */
  itemHref: (item: ItemLink) => string;
  markdownToPlainText: (markdown: string) => string;
}
