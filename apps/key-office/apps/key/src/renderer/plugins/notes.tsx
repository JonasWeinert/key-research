// org.key.notes in the renderer: the note tab and the palette's New note.
import { contributeActivityItem } from "../contributions/activity";
import { lazyComponent } from "../lazy";
import { contributeView } from "../contributions/views";
import { contributeMenu, PALETTE_LEAD, type PaletteContext } from "../contributions/menus";
import { libraryAction } from "../actions-library";
import { shellUi } from "../actions-shell";
import { notesChanged } from "../note-events";
import type { ContentSpec } from "../WorkspaceContent";
import { provideSeam } from "../contributions/seams";
import NoteEditor, { itemHref, markdownToPlainText } from "../note-editor";
import { noteSources } from "../note-sources";
import { editorTargets, onEditorTargets } from "../note-editor/targets";
import { openNoteAt } from "../note-reveal";

// The note editor is large: it loads with the first note.
const NotePage = lazyComponent(() => import("../NotePage").then((m) => m.default));

contributeView<ContentSpec>("org.key.notes", { id: "note", title: "Note", icon: "note", opens: ["note"], ui: { kind: "native", component: "note" } }, ({ invoke, workspaceId, viewId, spec }) =>
  spec.noteId && <NotePage invoke={invoke} workspaceId={workspaceId} noteId={spec.noteId} viewId={viewId} />,
);

// The palette's New note: an empty note in the window's workspace, opened.
contributeMenu<PaletteContext>("org.key.notes", { menu: "palette", action: "new-note", title: "New note", icon: "note", group: PALETTE_LEAD, order: 10 }, {
  run: async ({ workspaceId }) => {
    if (!workspaceId) throw Error("Choose a workspace to create a note.");
    const note = await libraryAction("note.save", { id: null, sourceId: null, title: "", body: "", workspaceId });
    notesChanged();
    await shellUi.openContent({ section: "note", workspaceId, noteId: note.id, title: note.title });
  },
});

// `org.key.notes.editing`: the note editor and its helpers for other plugins' UI (a canvas's
// note cards), through a renderer seam rather than an import.
export interface NotesEditing {
  NoteEditor: typeof NoteEditor;
  itemHref: typeof itemHref;
  markdownToPlainText: typeof markdownToPlainText;
  noteSources: typeof noteSources;
  /** The window's editable notes (most recently focused first), to insert into at their cursor. */
  editorTargets: typeof editorTargets;
  onEditorTargets: typeof onEditorTargets;
  /** Opens a note at a passage (where a highlight is used). */
  openNoteAt: typeof openNoteAt;
}
provideSeam<NotesEditing>("org.key.notes", "org.key.notes.editing", { NoteEditor, itemHref, markdownToPlainText, noteSources, editorTargets, onEditorTargets, openNoteAt });

// The activity bar's Notes: the sidebar's list of the workspace's notes, canvases and pages.
contributeActivityItem("org.key.notes", { id: "notes", title: "Notes", icon: "note", order: 500, when: "workspace.open" }, {
  current: (cx) => cx.section === "note" || cx.section === "canvas",
  run: (cx) => cx.revealSidebar("workspace"),
});
