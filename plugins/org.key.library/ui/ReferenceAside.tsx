import type { ReactNode } from "react";
import { AddToLibraryButton, type CitedWork, type LibraryWorks } from "@key-reader/pdfjs/library-works";
import type { AnalysisReport } from "../../org.key.search/ui/reader-analysis";
import "../../../apps/key-office/apps/key/src/renderer/reference-aside.css";

type KnownReference = AnalysisReport["references"][number];

/** Under a reference in the References list: what it resolved to, and Add to library (or In
 *  library, which opens it). Nothing while the reference is not resolved yet. */
export function ReferenceAside({
  known,
  works,
  onOpen,
}: {
  known: KnownReference | undefined;
  works: LibraryWorks | undefined;
  onOpen: (sourceId: string) => void;
}) {
  const meta = known?.metadata;
  if (!meta?.title && !known?.matchedSourceId) return null;
  const work = meta?.title
    ? { title: meta.title, doi: meta.doi, authors: meta.authors, year: meta.year }
    : undefined;
  const authors = meta?.authors?.length
    ? `${meta.authors[0].split(/\s+/).at(-1)}${meta.authors.length > 1 ? " et al." : ""}`
    : "";
  const byline = [authors, meta?.year].filter(Boolean).join(" · ");
  return (
    <WorkAside
      title={meta?.title}
      byline={byline}
      tooltip={meta?.title && meta.doi ? `${meta.title}\ndoi:${meta.doi}` : meta?.title}
      work={work}
      works={works}
      knownSourceId={known?.matchedSourceId}
      onOpen={onOpen}
    />
  );
}

/** Under a work in a reference list (the readers' References, a document's citations): what it
 *  is when the row doesn't say (`title`), then Add to library or In library (which opens it),
 *  and the host's own controls after them. */
export function WorkAside({
  title,
  byline,
  tooltip,
  work,
  works,
  knownSourceId,
  onOpen,
  children,
}: {
  title?: string;
  byline?: string;
  tooltip?: string;
  work: CitedWork | undefined;
  works: LibraryWorks | undefined;
  knownSourceId?: string | null;
  onOpen: (sourceId: string) => void;
  children?: ReactNode;
}) {
  return (
    <div className="key-ref-aside">
      {title && (
        <span className="key-ref-aside-title" title={tooltip ?? title}>
          {title}
          {byline && <small>{byline}</small>}
        </span>
      )}
      {work && works ? (
        <AddToLibraryButton works={works} work={work} knownSourceId={knownSourceId} variant="row" />
      ) : knownSourceId ? (
        <button type="button" className="key-work-add key-work-add-row" data-state="present" onClick={() => onOpen(knownSourceId)}>
          In library
        </button>
      ) : null}
      {children}
    </div>
  );
}
