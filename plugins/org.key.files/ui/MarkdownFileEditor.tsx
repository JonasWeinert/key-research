// Preserve linked Markdown's existing citation-aware formatted editor as an optional view: the
// notes' editor (org.key.notes, through its seam), or the Markdown itself while notes is off.
import { useMemo } from "react";
import { PlainMarkdown, useNotesEditing } from "../../../apps/key-office/apps/key/src/renderer/note-editing";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
export default function MarkdownFileEditor({ invoke, workspaceId, text, readOnly, onChange }: { invoke: Invoke; workspaceId: string; text: string; readOnly: boolean; onChange(text: string): void }) {
  const notes = useNotesEditing();
  const sources = useMemo(() => notes?.noteSources(invoke, workspaceId), [notes, invoke, workspaceId]);
  if (!notes || !sources) return <PlainMarkdown value={text} onChange={onChange} readOnly={readOnly} className="kx-note-page-editor" />;
  return <notes.NoteEditor value={text} onChange={onChange} readOnly={readOnly}
    searchSources={sources.searchSources} resolveSource={sources.resolveSource} citationFinder={sources.citationFinder}
    onOpenSource={sources.onOpenSource} searchItems={sources.searchItems} searchItemsMore={sources.searchItemsMore}
    citeLabel={sources.citeLabel} formatCitations={sources.formatCitations} renderCitations={sources.renderCitations}
    checkCitations={sources.checkCitations} restoreSource={sources.restoreSource} formatBibliography={sources.formatBibliography}
    onOpenItem={sources.onOpenItem} className="kx-note-page-editor" />;
}
