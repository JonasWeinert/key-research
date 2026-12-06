// org.key.epub in the renderer (docs/architecture/plugin-packages.md): loaded by the shell from
// the packages' ui/index.tsx, never imported. A book opens in its own tab (`{ section: "view",
// view: "epub", key: <source id> }`), and the `org.key.epub.reader` seam opens it there, at a
// highlight, a passage or a section; the library's source page, notes and search use it, and
// while EPUB Books is off a book is a plain source.
import { contributeView } from "../../../apps/key-office/apps/key/src/renderer/contributions/views";
import { provideSeam, seam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import { shellUi } from "../../../apps/key-office/apps/key/src/renderer/actions-shell";
import type { WebPageReaderSeam } from "../../org.key.web/ui/api";
import { EpubReader } from "./EpubReader";
import { EPUB_READER_SEAM, type EpubFocus, type EpubReaderSeam } from "./api";

const OWNER = "org.key.epub";

contributeView<{ key?: string }>(OWNER, { id: "epub", title: "Book", icon: "book", opens: [], ui: { kind: "native", component: "epub" } }, ({ invoke, workspaceId, viewId, spec }) =>
  spec.key ? <EpubReader invoke={invoke} workspaceId={workspaceId} sourceId={spec.key} viewId={viewId} /> : null,
);

/** A place asked for: a search hit's `heading:<id>` anchor is the element to go to. */
export function placeOf(focus: EpubFocus): EpubFocus {
  const target = focus.target?.replace(/^heading:/, "");
  return { ...focus, ...(target ? { target } : {}) };
}

export const epubReader: EpubReaderSeam = {
  open: (workspaceId, sourceId, focus, title, where = {}) => {
    const place = focus && placeOf(focus);
    if (place && (place.annotationId || place.text || place.fallback?.length || place.target)) seam<WebPageReaderSeam>("org.key.web.pageReader")?.focusWebPage(sourceId, place);
    return shellUi.openContent({ section: "view", view: "epub", key: sourceId, workspaceId, title: title || "Book", ...where });
  },
};

provideSeam<EpubReaderSeam>(OWNER, EPUB_READER_SEAM, epubReader);
