// org.key.web's renderer seams and shapes, for other plugins' UI (imported with `import type`,
// which is no runtime dependency; contributions/seams.ts).
import type { useWebSearch, webTokenNote, openWebLink, errorText } from "./web-search";
import type { useWebAdd, WebAddButton } from "./WebAddButton";
import type { default as WebResults, WebPill, copyCitation } from "./WebResults";
import type { default as WebPreview } from "./WebPreview";
import type { EnginePicker } from "./web-engines";
import type { shortAuthors, snippetOf } from "./web-hits";
import type { focusWebPage, openWebPage, openWebSearchHit } from "./web-page-open";
import type { WebPageReader } from "./WebPageReader";
import type { SavePageOffer, saveSourceWebPage } from "./source-web-page";
import type { WebPdfControl } from "./WebPdfControl";
import type { webLinks } from "./web-links";
import type { WebLinkSheet } from "./WebLinkSheet";

export type { WebSearchState, WebHit } from "./web-search";
export type { WebAdd } from "./WebAddButton";
export type { WebResult, WebPage, WebProviderInfo } from "./web-hits";
export type { WebPdfInfo } from "./WebPdfControl";
export type { WebLink } from "./web-links";
export type { WebBarState, WebPageOp } from "./BrowserBar";
export type { ReaderBook } from "./WebPageReader";
export type { WebAnchor } from "./web-anchors";

/** `org.key.web.search`: web search beside the workspace's results (the search page's Web pill,
 *  the search picker's Online tab). Hooks are called only by a component drawn while the seam is
 *  there, so a consumer draws its body again (a new `key`) when web is turned on or off. */
export interface WebSearchSeam {
  useWebSearch: typeof useWebSearch;
  useWebAdd: typeof useWebAdd;
  webTokenNote: typeof webTokenNote;
  openWebLink: typeof openWebLink;
  errorText: typeof errorText;
  WebPill: typeof WebPill;
  WebResults: typeof WebResults;
  WebPreview: typeof WebPreview;
  WebAddButton: typeof WebAddButton;
  EnginePicker: typeof EnginePicker;
  copyCitation: typeof copyCitation;
  snippetOf: typeof snippetOf;
  shortAuthors: typeof shortAuthors;
}
export const WEB_SEARCH_SEAM = "org.key.web.search";

/** `org.key.web.reader`: a saved web page's reader and keeping a reference's web page. While web
 *  is off a saved page is a plain source: no Read page, no Save web page offer. */
export interface WebReaderSeam {
  openWebPage: typeof openWebPage;
  openWebSearchHit: typeof openWebSearchHit;
  SavePageOffer: typeof SavePageOffer;
  saveSourceWebPage: typeof saveSourceWebPage;
  WebPdfControl: typeof WebPdfControl;
}
export const WEB_READER_SEAM = "org.key.web.reader";

/** `org.key.web.links`: linked web projects (an Overleaf project) as items of the workspace —
 *  the sidebar's Workspace section lists them, its create menu links one (`LinkSheet`), and one
 *  opens as a browser tab that is that item. Every change tells the workspace
 *  (`key:web-links-changed`). Absent while Web is off: the links stay in the workspace. */
export type WebLinksSeam = typeof webLinks & { LinkSheet: typeof WebLinkSheet };

/** `org.key.web.pageReader`: the saved page's reader drawing another plugin's pages (its `book`
 *  prop: org.key.epub's chapters), with the same selection menu, highlights, find and reading
 *  mode; `focusWebPage` goes to a highlight, a passage or an element (`target`) in it. Absent
 *  while web is off. */
export interface WebPageReaderSeam {
  WebPageReader: typeof WebPageReader;
  focusWebPage: typeof focusWebPage;
}
export const WEB_PAGE_READER_SEAM = "org.key.web.pageReader";
