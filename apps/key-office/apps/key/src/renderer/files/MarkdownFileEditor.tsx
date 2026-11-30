// Preserve linked Markdown's existing citation-aware formatted editor as an optional view.
import { useMemo } from "react";
import NoteEditor from "../note-editor";
import { noteSources } from "../note-sources";
import type { Invoke } from "../library-api";
export default function MarkdownFileEditor({ invoke, workspaceId, text, readOnly, onChange }: { invoke: Invoke; workspaceId: string; text: string; readOnly: boolean; onChange(text: string): void }) {
  const sources = useMemo(() => noteSources(invoke, workspaceId), [invoke, workspaceId]);
  return <NoteEditor value={text} onChange={onChange} readOnly={readOnly}
    searchSources={sources.searchSources} resolveSource={sources.resolveSource} citationFinder={sources.citationFinder}
    onOpenSource={sources.onOpenSource} searchItems={sources.searchItems} searchItemsMore={sources.searchItemsMore}
    citeLabel={sources.citeLabel} formatCitations={sources.formatCitations} renderCitations={sources.renderCitations}
    checkCitations={sources.checkCitations} restoreSource={sources.restoreSource} formatBibliography={sources.formatBibliography}
    onOpenItem={sources.onOpenItem} className="kx-note-page-editor" />;
}
