// Preserve linked Markdown's existing citation-aware formatted editor as an optional view.
import { useMemo } from "react";
import { useSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import type { NotesEditing } from "../../../apps/key-office/apps/key/src/renderer/plugins/notes";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
export default function MarkdownFileEditor({ invoke, workspaceId, text, readOnly, onChange }: { invoke: Invoke; workspaceId: string; text: string; readOnly: boolean; onChange(text: string): void }) {
  // The notes' editor, through their seam (org.key.notes.editing).
  const notes = useSeam<NotesEditing>("org.key.notes.editing");
  const sources = useMemo(() => notes?.noteSources(invoke, workspaceId), [notes, invoke, workspaceId]);
  if (!notes || !sources) return null;
  const NoteEditor = notes.NoteEditor;
  return <NoteEditor value={text} onChange={onChange} readOnly={readOnly}
    searchSources={sources.searchSources} resolveSource={sources.resolveSource} citationFinder={sources.citationFinder}
    onOpenSource={sources.onOpenSource} searchItems={sources.searchItems} searchItemsMore={sources.searchItemsMore}
    citeLabel={sources.citeLabel} formatCitations={sources.formatCitations} renderCitations={sources.renderCitations}
    checkCitations={sources.checkCitations} restoreSource={sources.restoreSource} formatBibliography={sources.formatBibliography}
    onOpenItem={sources.onOpenItem} className="kx-note-page-editor" />;
}
