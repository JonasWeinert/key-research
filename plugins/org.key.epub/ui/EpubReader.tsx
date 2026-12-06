// An EPUB book in its tab: the contents beside the book's pages. The pages are org.key.web's
// reader (`org.key.web.pageReader`) given the book (its `book` prop): the same selection menu,
// highlights, comments, find and reading mode (org.key.pdf's) as a saved web page. Highlights
// keep this plugin's `epub-cfi` anchor (`epub.anchor`), placed on the page by their quote.
import { useEffect, useMemo, useState } from "react";
import { bridge, type Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { useSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { Waiting } from "../../../apps/key-office/apps/key/src/renderer/motion";
import { couldNot } from "../../../apps/key-office/apps/key/src/shared/plain-error";
import type { ReaderBook, WebAnchor, WebPageReaderSeam } from "../../org.key.web/ui/api";
import "./epub.css";

export interface BookContents {
  title: string;
  depth: number;
  chapter: number;
  target: string;
  offset: number;
}

/** `epub.book`'s answer. */
export interface BookPages {
  id: string;
  title: string;
  metadata: { title: string; creators: string[]; language?: string | null; publisher?: string | null; date?: string | null };
  html: string;
  toc: BookContents[];
  chapters: { title?: string | null; target: string; start: number; length: number }[];
  text: { length: number; hash: number };
  kept: boolean;
}

const action = <T,>(name: string, workspaceId: string, params: Record<string, unknown>) => bridge().action(name, { workspaceId, ...params }) as Promise<T>;

/** The book as the web reader takes another plugin's pages. */
export function readerBook(workspaceId: string, sourceId: string, pages: BookPages): ReaderBook {
  const call = <T,>(name: string, params: Record<string, unknown> = {}) => action<T>(name, workspaceId, { id: sourceId, ...params });
  return {
    load: async () => ({ html: pages.html }),
    label: "Book",
    icon: "book",
    subtitle: pages.metadata.creators.join(", ") || undefined,
    anchorKind: "epub-cfi",
    anchor: async (anchor: WebAnchor) => {
      const position = anchor.selectors.find((s) => s.type === "TextPositionSelector") as { start: number; end: number } | undefined;
      if (!position) throw new Error("The passage has no place in the book");
      return call<WebAnchor>("epub.anchor", { start: position.start, end: position.end });
    },
    reflow: {
      document: (offset) => call("epub.reflow.document", offset === undefined ? {} : { offset }),
      resource: (resource) => call<{ src: string }>("epub.reflow.resource", { resource }).then((r) => r.src),
      locate: (selection) => call("epub.reflow.locate", selection),
      project: (ranges) => call("epub.reflow.project", { ranges }),
    },
  };
}

/** The contents: the book's table of contents, else its chapters. */
export function contentsOf(pages: BookPages): BookContents[] {
  if (pages.toc.length) return pages.toc;
  return pages.chapters.map((c, i) => ({ title: c.title || `Chapter ${i + 1}`, depth: 0, chapter: i, target: c.target, offset: c.start }));
}

export function EpubReader({ invoke, workspaceId, sourceId, viewId }: { invoke: Invoke; workspaceId: string; sourceId: string; viewId?: string }) {
  const reader = useSeam<WebPageReaderSeam>("org.key.web.pageReader");
  const [pages, setPages] = useState<BookPages>();
  const [error, setError] = useState("");
  const [contentsShown, setContentsShown] = useState(true);
  const [current, setCurrent] = useState<string>();

  useEffect(() => {
    let live = true;
    setPages(undefined);
    setError("");
    action<BookPages>("epub.book", workspaceId, { id: sourceId })
      .then((found) => {
        if (!live) return;
        setPages(found);
        // Its text is kept for search the first time it is opened.
        if (!found.kept) void action("epub.extract", workspaceId, { id: sourceId }).catch(() => undefined);
      })
      .catch((e) => live && setError(couldNot("open this book", e)));
    return () => {
      live = false;
    };
  }, [workspaceId, sourceId]);

  const book = useMemo(() => (pages ? readerBook(workspaceId, sourceId, pages) : undefined), [pages, workspaceId, sourceId]);
  const contents = useMemo(() => (pages ? contentsOf(pages) : []), [pages]);
  const go = (entry: BookContents) => {
    setCurrent(entry.target);
    reader?.focusWebPage(sourceId, { target: entry.target });
  };

  if (error) {
    return (
      <div className="kx-epub-reader">
        <p className="kx-epub-message" role="alert">
          {error}
        </p>
      </div>
    );
  }
  if (!reader) {
    return (
      <div className="kx-epub-reader">
        <p className="kx-epub-message" role="status">
          Books open in the web page reader, which is part of the Web plugin. Turn Web on in Settings › Plugins to read this book.
        </p>
      </div>
    );
  }
  if (!pages || !book) {
    return (
      <div className="kx-epub-reader">
        <p className="kx-epub-message" role="status">
          <Waiting kind="reading" size={16} />
          Opening the book…
        </p>
      </div>
    );
  }
  const Reader = reader.WebPageReader;
  return (
    <div className="kx-epub-reader" data-contents={contentsShown || undefined}>
      {contentsShown && (
        <nav className="kx-epub-contents" aria-label="Contents">
          <header>
            <span>Contents</span>
            <button type="button" className="kx-icon-button" aria-label="Hide contents" title="Hide contents" onClick={() => setContentsShown(false)}>
              <Icon name="list" size={13} />
            </button>
          </header>
          {contents.length ? (
            <ol>
              {contents.map((entry, i) => (
                <li key={`${entry.target}-${i}`} style={{ paddingLeft: 8 + Math.min(entry.depth, 4) * 12 }}>
                  <button type="button" aria-current={current === entry.target || undefined} onClick={() => go(entry)}>
                    {entry.title}
                  </button>
                </li>
              ))}
            </ol>
          ) : (
            <p className="kx-epub-contents-empty">This book has no contents.</p>
          )}
        </nav>
      )}
      <div className="kx-epub-page">
        {!contentsShown && (
          <button type="button" className="kx-icon-button kx-epub-contents-show" aria-label="Show contents" title="Show contents" onClick={() => setContentsShown(true)}>
            <Icon name="list" size={14} />
          </button>
        )}
        <Reader invoke={invoke} workspaceId={workspaceId} sourceId={sourceId} viewId={viewId} book={book} />
      </div>
    </div>
  );
}
