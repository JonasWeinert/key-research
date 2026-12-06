// The paper's reference list, as the side panel's References section shows it: the number,
// the reference as printed, its page, and what the host knows about it underneath. A host
// that knows the works (the document editor's citations) gives each a title and byline: the
// row then leads with the work, and the reference as printed (its in-text form) goes under it.
import type { ReactNode } from 'react';
import { Icon } from '../ui/Icon';
import './reference-list.css';

export interface ReferenceListItem {
  number: number;
  /** Where it is printed; none for a web page's list. */
  page?: number;
  text: string;
  xFraction?: number;
  yFraction?: number;
  /** The work's title: shown first, with `text` under it. */
  title?: string;
  /** "Doe, Lee · 2020 · Cognition", under the title. */
  byline?: string;
  /** The trailing column instead of the page ("×3"). */
  trailing?: ReactNode;
}

export function ReferenceList<T extends ReferenceListItem>({
  references,
  onSelect,
  aside,
  header,
  empty,
  leading,
  isCurrent,
  keyOf,
  label = 'References',
  onPointerEnter,
  onPointerLeave,
}: {
  references: T[] | undefined;
  onSelect: (reference: T) => void;
  aside?: (reference: T) => ReactNode;
  /** Above the list (how the paper was analysed …). */
  header?: ReactNode;
  /** Shown when `references` is an empty list; nothing while it is undefined (loading). */
  empty?: ReactNode;
  /** Before a row (a selection checkbox). */
  leading?: (reference: T) => ReactNode;
  /** The row the host shows now (marked current). */
  isCurrent?: (reference: T) => boolean;
  keyOf?: (reference: T) => string;
  label?: string;
  /** The pointer over a row (the host's card for its work). */
  onPointerEnter?: (reference: T, row: HTMLElement) => void;
  onPointerLeave?: (reference: T) => void;
}) {
  const strip = (reference: T) =>
    reference.text.replace(new RegExp(`^\\s*[[(]?${reference.number}[\\]).:]?\\s*`), '').trim() || reference.text;
  return (
    <div className="key-ref-list-host">
      {header}
      {references?.length ? (
        <ol className="key-ref-list" aria-label={label}>
          {references.map(reference => {
            const lead = leading?.(reference);
            const button = (
              <button
                type="button"
                title={reference.title ? undefined : reference.page == null ? `Go to reference ${reference.number}` : `Go to reference ${reference.number} on page ${reference.page + 1}`}
                aria-current={isCurrent?.(reference) || undefined}
                onClick={() => onSelect(reference)}
                onPointerEnter={onPointerEnter && (event => onPointerEnter(reference, event.currentTarget))}
                onPointerLeave={onPointerLeave && (() => onPointerLeave(reference))}
              >
                <span className="key-ref-number">{reference.number}</span>
                {reference.title ? (
                  <span className="key-ref-work">
                    <span className="key-ref-title">{reference.title}</span>
                    {reference.byline && <span className="key-ref-byline">{reference.byline}</span>}
                    {reference.text && <span className="key-ref-printed">{reference.text}</span>}
                  </span>
                ) : (
                  <span className="key-ref-text">{strip(reference)}</span>
                )}
                {reference.trailing ?? (reference.page != null && <span className="key-ref-page">p. {reference.page + 1}</span>)}
              </button>
            );
            return (
              <li key={keyOf?.(reference) ?? `${reference.number}-${reference.page}`} data-current={isCurrent?.(reference) || undefined}>
                {lead ? (
                  <div className="key-ref-row">
                    {lead}
                    {button}
                  </div>
                ) : (
                  button
                )}
                {aside?.(reference)}
              </li>
            );
          })}
        </ol>
      ) : references ? (
        empty ?? (
          <div className="key-ref-empty">
            <Icon name="references" />
            <strong>No reference list found</strong>
            <p>Key looks for a numbered or author–year list near the end of the paper.</p>
          </div>
        )
      ) : (
        <div className="key-ref-loading" role="status" aria-label="Reading the reference list">
          {[86, 64, 92, 72, 58].map((width, index) => (
            <div key={index} className="key-ref-skeleton">
              <i />
              <span>
                <i style={{ width: `${width}%` }} />
                <i style={{ width: `${width - 30}%` }} />
              </span>
            </div>
          ))}
          <p>Reading the reference list…</p>
        </div>
      )}
    </div>
  );
}
