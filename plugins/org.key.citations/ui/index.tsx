// org.key.citations in the renderer: Settings › Citations (the style picker and installed
// styles), the workspace's citation style and citation keys on Settings › This workspace › Citations &
// export, the bibliography import and export sheets, following a public citation link, and the
// seams the rest of the app cites through (ui/api.ts): `.copy` (citations, references and quotes
// in the window's style, public links, a cited work's card), `.export` (the sheets), `.works`,
// `.finder` (the citation finder and the search picker's cite mode) and `.keys` (a source's key
// row). Automatic exports are org.key.bibtex's. While the plugin is off all of it leaves: the
// shell's Copy reference and Copy in-text citation (menus, palette, ⌘⇧C, ⌘⇧A) go with it, and
// the citations already in notes and documents keep their text and links.
import { BiblioSheets, EXPORT_FORMATS, isBibliographyPath, openBibExport, openBibImport } from "./BiblioSheets";
import { CitationKeyRow, CitationKeySettings, type CitationKeysSeam } from "./citation-keys";
import { CitationLinkHost } from "./citation-link";
import CitationSettings from "./CitationSettings";
import { WorkspaceCitationStyle } from "./workspace-style";
import { contributeHost } from "../../../apps/key-office/apps/key/src/renderer/contributions/hosts";
import { provideSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import { contributeSettingsPage, contributeSettingsSection } from "../../../apps/key-office/apps/key/src/renderer/settings-catalog";
import { bibliography, inTextCitation, listStyles, prepareReferences, preparedReferences, quoteAttribution, renderCitations, rtfDocument, rtfText, writeRichClipboard } from "./cite";
import { citationHrefs, itemHrefs } from "./public-citations";
import { writeQuoteClipboard } from "../../../apps/key-office/apps/key/src/renderer/quote-clipboard";
import { FloatingWorkCard } from "./floating-work-card";
import { CiteFinder, CiteFinderPanel } from "./cite-finder/CiteFinder";
import { noteCitationFinder } from "./cite-finder/lazy";
import { LOCATOR_LABELS, cleanItem, locatorText, parseCiteQuery } from "./cite-finder/query";
import { cslWork, openWorkIds, previewCitation, recentWorkIds, recentlyAdded, rememberCited, workOf } from "./cite-finder/library";
import { CITATIONS, type CitationsCopy, type CitationsExport, type CitationsFinder, type CitationWorks } from "./api";
import "./help";

const OWNER = CITATIONS;

contributeHost(OWNER, { id: "biblio-sheets", slot: "app.end", order: 10 }, { render: ({ invoke, workspaceId }) => <BiblioSheets invoke={invoke} workspaceId={workspaceId} /> });
// A public citation link opened in Key: its source here, or the offer to add it.
contributeHost(OWNER, { id: "citation-links", slot: "app.end", order: 11 }, { render: ({ invoke, workspaceId }) => (invoke ? <CitationLinkHost invoke={invoke} workspaceId={workspaceId} /> : null) });

// Settings › Citations (Key's default style and the installed styles).
contributeSettingsPage(
  OWNER,
  "app",
  1,
  { id: "citations", label: "Citations", icon: "cite", keywords: "default citation style csl apa chicago mla harvard ieee vancouver bibliography reference locale language install styles quick copy" },
  ({ invoke, workspaceId, settings, onSettings }) =>
    invoke && settings ? <CitationSettings invoke={invoke} workspaceId={workspaceId} style={settings.citationStyle || "apa"} locale={settings.citationLocale || "en-US"} onChange={(patch) => onSettings?.(patch)} /> : null,
);
// Settings › the workspace's Citations (the library's page): the style, then the key pattern.
contributeSettingsSection(OWNER, "workspace", "citations", "style", 0, ({ invoke, workspaceId }) => (invoke && workspaceId ? <WorkspaceCitationStyle invoke={invoke} workspaceId={workspaceId} /> : null));
contributeSettingsSection(OWNER, "workspace", "citations", "keys", 10, ({ invoke, workspaceId }) => (invoke ? <CitationKeySettings invoke={invoke} workspaceId={workspaceId} /> : null));

provideSeam<CitationKeysSeam>(OWNER, "org.key.citations.keys", { CitationKeyRow });
provideSeam<CitationsExport>(OWNER, "org.key.citations.export", { open: openBibExport, openImport: openBibImport, formats: EXPORT_FORMATS, isBibliographyPath });
provideSeam<CitationsCopy>(OWNER, "org.key.citations.copy", {
  bibliography,
  inTextCitation,
  renderCitations,
  listStyles,
  rtfDocument,
  rtfText,
  writeRichClipboard,
  quoteAttribution,
  writeQuoteClipboard,
  FloatingWorkCard,
  prepareReferences,
  preparedReferences,
  itemHrefs,
  citationHrefs,
});
provideSeam<CitationWorks>(OWNER, "org.key.citations.works", {
  // Loaded with the first citation it describes, as before.
  describeWorks: (invoke, workspaceId, ids) => import("./cite-finder/library").then((m) => m.describeWorks(invoke, workspaceId, ids)),
});
provideSeam<CitationsFinder>(OWNER, "org.key.citations.finder", {
  CiteFinder,
  CiteFinderPanel,
  noteCitationFinder,
  LOCATOR_LABELS,
  locatorText,
  parseCiteQuery,
  cleanItem,
  cslWork,
  describeWorks: (invoke, workspaceId, ids) => import("./cite-finder/library").then((m) => m.describeWorks(invoke, workspaceId, ids)),
  openWorkIds,
  previewCitation,
  recentWorkIds,
  recentlyAdded,
  rememberCited,
  workOf,
});
