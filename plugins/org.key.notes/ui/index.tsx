// org.key.notes in the renderer (docs/architecture/plugin-packages.md): the note tab, the
// palette's New note and the `org.key.notes.editing` seam (ui/api.ts),
// through which the shell and other plugins show and edit Markdown as notes do. Turned off, all
// of it leaves at once; notes stay in the workspace, dormant, and return when it is on again.
import { lazyComponent } from "../../../apps/key-office/apps/key/src/renderer/lazy";
import { contributeView } from "../../../apps/key-office/apps/key/src/renderer/contributions/views";
import { contributeMenu, PALETTE_LEAD, type PaletteContext } from "../../../apps/key-office/apps/key/src/renderer/contributions/menus";
import { libraryAction } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
import { shellUi } from "../../../apps/key-office/apps/key/src/renderer/actions-shell";
import { notesChanged } from "../../../apps/key-office/apps/key/src/renderer/note-events";
import type { ContentSpec } from "../../../apps/key-office/apps/key/src/renderer/WorkspaceContent";
import { provideSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import NoteEditor, { CommentEditor, itemHref, loadNoteEditor, markdownToPlainText, preloadNoteEditorWhenIdle } from "./note-editor";
import type { NotesEditing } from "./api";
import { noteSources } from "../../../apps/key-office/apps/key/src/renderer/note-sources";
import { editorTargets, onEditorTargets } from "./note-editor/targets";
import { provideInsertTargets } from "../../../apps/key-office/apps/key/src/renderer/contributions/insert-targets";
import { noteInsertTargets } from "./insert-targets";
import { openNoteAt } from "../../../apps/key-office/apps/key/src/renderer/note-reveal";

// The note editor is large: it loads with the first note.
const NotePage = lazyComponent(() => import("./NotePage").then((m) => m.default));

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

// `org.key.notes.editing` (ui/api.ts): the note editor and what it reads, for the shell's and
// other plugins' views (a source's notes, a database row's body, a Markdown file, previews and
// embeds, a canvas's note cards, review v2's Insert sheet), through a seam rather than an import.
export type { NotesEditing };
provideSeam<NotesEditing>("org.key.notes", "org.key.notes.editing", { NoteEditor, CommentEditor, loadNoteEditor, itemHref, markdownToPlainText, noteSources, editorTargets, onEditorTargets, openNoteAt });
// The notes being edited as places for outputs (`documents.insertTargets`).
provideInsertTargets("org.key.notes", "notes", noteInsertTargets, 10);

// The note editor is out of the startup bundle; fetch it once the shell has settled so the first
// note or source page shows its editor at once, without shifting the page (not in the quick
// capture, the slide show, a view's own window or a PDF tab's page, nor under test).
if (typeof window !== "undefined" && document.getElementById("root")?.dataset.page === "shell" && location.hash !== "#capture" && location.hash !== "#show" && !location.hash.startsWith("#view/") && !import.meta.env?.VITEST) preloadNoteEditorWhenIdle();

// The activity bar's Notes is the library's Pages (renderer/plugins/library.tsx), shown as Notes
// while this plugin is on, so the sidebar's canvases and pages keep their shortcut without it.
