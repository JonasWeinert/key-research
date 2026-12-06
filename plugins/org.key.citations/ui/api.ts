// org.key.citations' seams, as types other plugins and the shell import with `import type`
// (docs/architecture/plugin-packages.md §4). Each is provided by ui/index.tsx and gone while
// Citations is off: a consumer then draws no citation control, or says Citations is off.
import type { bibliography, inTextCitation, listStyles, quoteAttribution, renderCitations, rtfDocument, rtfText, writeRichClipboard, prepareReferences, preparedReferences } from "./cite";
import type { writeQuoteClipboard } from "../../../apps/key-office/apps/key/src/renderer/quote-clipboard";
import type { FloatingWorkCard } from "./floating-work-card";
import type { citationHrefs, itemHrefs } from "./public-citations";
import type { BibExportSeam, ExportRequest, ImportRequest } from "./BiblioSheets";
import type { CiteFinder, CiteFinderPanel } from "./cite-finder/CiteFinder";
import type { noteCitationFinder } from "./cite-finder/lazy";
import type { cleanItem, locatorText, parseCiteQuery, LOCATOR_LABELS } from "./cite-finder/query";
import type { cslWork, describeWorks, openWorkIds, previewCitation, recentWorkIds, recentlyAdded, rememberCited, workOf } from "./cite-finder/library";

export type { CiteItem, Citation, Formatted, Rendered, RenderRequest, StyleList, StyleSummary } from "./cite";
export type { CitableSource, Creator } from "./citation";
export type { CitedWork } from "./cite-finder/library";
export type { CiteQuery, LocatorLabel } from "./cite-finder/query";
export type { CitationResolution } from "./citation-offer";
export type { AutoExportTarget, BibExportSeam, BibFormat, ExportRequest, ImportRequest } from "./BiblioSheets";
export type { CitationKeysSeam } from "./citation-keys";

export const CITATIONS = "org.key.citations";
/** What a control says while the plugin is off. */
export const CITATIONS_OFF = "Citations is turned off in Settings › Plugins";

/** `org.key.citations.copy`: citations, references and quotes in the window's style, to the
 *  clipboard or for a writing surface, public citation links, and a cited work's card. The
 *  shell's copy commands, the library, notes, documents and web results use it. */
export interface CitationsCopy {
  bibliography: typeof bibliography;
  inTextCitation: typeof inTextCitation;
  renderCitations: typeof renderCitations;
  listStyles: typeof listStyles;
  rtfDocument: typeof rtfDocument;
  rtfText: typeof rtfText;
  writeRichClipboard: typeof writeRichClipboard;
  quoteAttribution: typeof quoteAttribution;
  writeQuoteClipboard: typeof writeQuoteClipboard;
  FloatingWorkCard: typeof FloatingWorkCard;
  prepareReferences: typeof prepareReferences;
  preparedReferences: typeof preparedReferences;
  itemHrefs: typeof itemHrefs;
  citationHrefs: typeof citationHrefs;
}

/** `org.key.citations.export`: the bibliography import and export sheets, their formats, and
 *  which dropped files are bibliographies (the library's Add sheet, toolbar, drops, selection
 *  panel and Share; BibTeX files' Auto-export section). */
export interface CitationsExport extends BibExportSeam {
  openImport(request?: ImportRequest): void;
  isBibliographyPath(path: string): boolean;
}
export type { ExportRequest as CitationsExportRequest };

/** `org.key.citations.works`: short details of cited works (titles, authors, whether the library
 *  has them), for a writing surface's Citations pane and the card over a citation (a note's). */
export interface CitationWorks {
  describeWorks: typeof describeWorks;
}

/** `org.key.citations.finder`: the citation finder (documents' and notes' Insert citation) and
 *  what the search picker's cite mode reads: the cite query ("smith 2020 p. 12"), locators and
 *  the works it shows. */
export interface CitationsFinder {
  CiteFinder: typeof CiteFinder;
  /** The finder without its window over the app: a window of its own (Key Cite in Word asks for it). */
  CiteFinderPanel: typeof CiteFinderPanel;
  noteCitationFinder: typeof noteCitationFinder;
  LOCATOR_LABELS: typeof LOCATOR_LABELS;
  locatorText: typeof locatorText;
  parseCiteQuery: typeof parseCiteQuery;
  cleanItem: typeof cleanItem;
  cslWork: typeof cslWork;
  describeWorks: typeof describeWorks;
  openWorkIds: typeof openWorkIds;
  previewCitation: typeof previewCitation;
  recentWorkIds: typeof recentWorkIds;
  recentlyAdded: typeof recentlyAdded;
  rememberCited: typeof rememberCited;
  workOf: typeof workOf;
}
