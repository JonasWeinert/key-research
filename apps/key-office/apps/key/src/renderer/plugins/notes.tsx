// org.key.notes in the renderer: the note tab.
import { lazyComponent } from "../lazy";
import { contributeView } from "../contributions/views";
import type { ContentSpec } from "../WorkspaceContent";

// The note editor is large: it loads with the first note.
const NotePage = lazyComponent(() => import("../NotePage").then((m) => m.default));

contributeView<ContentSpec>("org.key.notes", { id: "note", title: "Note", icon: "note", opens: ["note"], ui: { kind: "native", component: "note" } }, ({ invoke, workspaceId, viewId, spec }) =>
  spec.noteId && <NotePage invoke={invoke} workspaceId={workspaceId} noteId={spec.noteId} viewId={viewId} />,
);
