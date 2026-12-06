// The PDF reader's outline panel: the document's headings, each opening its page.
import type { CSSProperties } from 'react';
import { EmptyState, PanelShell } from '../ui/primitives';

export interface OutlineEntry {
  title: string;
  page: number;
  depth: number;
  destinationY?: number;
}

export function OutlinePanel({ toc, onGo, onClose }: { toc: OutlineEntry[]; onGo(entry: OutlineEntry): void; onClose(): void }) {
  return (
    <PanelShell
      title="Document outline"
      detail={`${toc.length} sections`}
      icon="outline"
      onClose={onClose}
      className="pdfjs-reader-panel"
    >
      {toc.length ? (
        <nav className="pdfjs-outline-list" aria-label="Document outline">
          {toc.map((entry, index) => (
            <button
              type="button"
              key={`${entry.page}-${entry.title}-${index}`}
              style={{ '--outline-depth': entry.depth } as CSSProperties}
              onClick={() => onGo(entry)}
            >
              <span>{entry.title}</span>
              <small>{entry.page + 1}</small>
            </button>
          ))}
        </nav>
      ) : (
        <EmptyState
          icon="outline"
          title="No document outline"
          detail="This PDF does not contain a table of contents."
        />
      )}
    </PanelShell>
  );
}
