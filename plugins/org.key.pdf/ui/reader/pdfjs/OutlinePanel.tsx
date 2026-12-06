// The PDF reader's outline panel: the document's headings, each opening its page. The outline
// can be edited (R12): rename, re-level, move to another page, remove, or add a heading where the
// reader is. An edited outline is the person's (key-store, `library.outline.set`), shown over the
// one in the file until they go back to it.
import { useState, type CSSProperties } from 'react';
import { Glyph } from '../ui/Glyph';
import { EmptyState, PanelShell } from '../ui/primitives';

export interface OutlineEntry {
  title: string;
  page: number;
  depth: number;
  destinationY?: number;
}

/** Where a heading goes in page order (after the ones at or above its place). */
export function insertHeading(entries: readonly OutlineEntry[], heading: OutlineEntry): OutlineEntry[] {
  const at = entries.findIndex(e => e.page > heading.page || (e.page === heading.page && (e.destinationY ?? 0) > (heading.destinationY ?? 0)));
  const index = at < 0 ? entries.length : at;
  // At the level of the heading before it (the top level when it is first).
  const depth = index > 0 ? entries[index - 1].depth : 0;
  return [...entries.slice(0, index), { ...heading, depth }, ...entries.slice(index)];
}

/** Takes a heading out; the ones after it never sit more than one level below their neighbour. */
export function removeHeading(entries: readonly OutlineEntry[], index: number): OutlineEntry[] {
  const out: OutlineEntry[] = [];
  for (const [i, e] of entries.entries()) {
    if (i === index) continue;
    const most = out.length ? out[out.length - 1].depth + 1 : 0;
    out.push({ ...e, depth: Math.min(e.depth, most) });
  }
  return out;
}

/** One level in or out; never more than one below the heading before it, never above the top. */
export function relevel(entries: readonly OutlineEntry[], index: number, step: -1 | 1): OutlineEntry[] {
  const most = index === 0 ? 0 : entries[index - 1].depth + 1;
  const depth = Math.max(0, Math.min(most, entries[index].depth + step));
  const next = entries.map(e => ({ ...e }));
  next[index].depth = depth;
  // The headings under it keep their place below it.
  for (let i = index + 1; i < next.length && next[i].depth > entries[index].depth; i += 1) next[i].depth = Math.max(depth + 1, next[i].depth + (depth - entries[index].depth));
  return next;
}

export function OutlinePanel({
  toc,
  edited = false,
  onGo,
  onClose,
  onSave,
  here,
}: {
  toc: OutlineEntry[];
  /** The outline shown is the person's, not the file's. */
  edited?: boolean;
  onGo(entry: OutlineEntry): void;
  onClose(): void;
  /** Keeps an edited outline (null: back to the file's); none, and the outline cannot be edited. */
  onSave?: (entries: OutlineEntry[] | null) => Promise<void> | void;
  /** Where the reader is, for "Add a heading here". */
  here?: () => { page: number; destinationY: number } | null;
}) {
  const [draft, setDraft] = useState<OutlineEntry[] | null>(null);
  const [error, setError] = useState('');
  const editing = draft !== null;
  const shown = draft ?? toc;
  const change = (index: number, patch: Partial<OutlineEntry>) => setDraft(d => (d ?? toc).map((e, i) => (i === index ? { ...e, ...patch } : e)));
  const save = async (entries: OutlineEntry[] | null) => {
    if (entries?.some(e => !e.title.trim())) return setError('Every heading needs a title.');
    setError('');
    try {
      await onSave?.(entries);
      setDraft(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <PanelShell
      title="Document outline"
      detail={`${shown.length} sections${edited ? ' · edited' : ''}`}
      icon="outline"
      onClose={onClose}
      className="pdfjs-reader-panel"
    >
      {onSave && (
        <div className="pdfjs-outline-tools" role="toolbar" aria-label="Edit the outline">
          {editing ? (
            <>
              <button
                type="button"
                onClick={() => {
                  const at = here?.();
                  if (at) setDraft(d => insertHeading(d ?? toc, { title: `Page ${at.page + 1}`, page: at.page, depth: 0, destinationY: at.destinationY }));
                }}
              >
                <Glyph name="plus" size={12} />
                <span>Add a heading here</span>
              </button>
              <span className="pdfjs-outline-gap" />
              <button type="button" onClick={() => (setDraft(null), setError(''))}>
                Cancel
              </button>
              <button type="button" className="primary" onClick={() => void save(draft)}>
                Done
              </button>
            </>
          ) : (
            <>
              <button type="button" onClick={() => setDraft(toc.map(e => ({ ...e })))}>
                <Glyph name="pen" size={12} />
                <span>Edit</span>
              </button>
              {edited && (
                <button type="button" title="Show the outline in the PDF file again" onClick={() => void save(null)}>
                  <Glyph name="undo" size={12} />
                  <span>Use the PDF's outline</span>
                </button>
              )}
            </>
          )}
        </div>
      )}
      {error && (
        <p className="pdfjs-outline-error" role="alert">
          {error}
        </p>
      )}
      {editing ? (
        <ol className="pdfjs-outline-edit" aria-label="Edit document outline">
          {shown.map((entry, index) => (
            <li key={index} style={{ '--outline-depth': entry.depth } as CSSProperties}>
              <button type="button" aria-label={`Move ${entry.title} up a level`} title="Up a level" disabled={entry.depth === 0} onClick={() => setDraft(relevel(shown, index, -1))}>
                <Glyph name="chevronLeft" size={11} />
              </button>
              <button type="button" aria-label={`Move ${entry.title} down a level`} title="Down a level" disabled={index === 0 || entry.depth > shown[index - 1].depth} onClick={() => setDraft(relevel(shown, index, 1))}>
                <Glyph name="chevronRight" size={11} />
              </button>
              <input aria-label="Heading" value={entry.title} onChange={e => change(index, { title: e.target.value })} />
              <input
                aria-label={`Page of ${entry.title}`}
                className="pdfjs-outline-page"
                type="number"
                min={1}
                value={entry.page + 1}
                onChange={e => {
                  const page = Math.max(1, Math.floor(Number(e.target.value) || 1)) - 1;
                  change(index, { page, ...(page !== entry.page ? { destinationY: undefined } : {}) });
                }}
              />
              <button type="button" aria-label={`Remove ${entry.title}`} title="Remove" onClick={() => setDraft(removeHeading(shown, index))}>
                <Glyph name="close" size={11} />
              </button>
            </li>
          ))}
        </ol>
      ) : shown.length ? (
        <nav className="pdfjs-outline-list" aria-label="Document outline">
          {shown.map((entry, index) => (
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
          detail={onSave ? 'This PDF does not contain a table of contents. Choose Edit to make one.' : 'This PDF does not contain a table of contents.'}
        />
      )}
    </PanelShell>
  );
}
