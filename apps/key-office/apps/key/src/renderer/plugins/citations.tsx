// org.key.citations in the renderer: the bibliography import and export sheets, citation keys
// (the pattern on Workspace Settings › Citations & export, and a source's key row through the
// `org.key.citations.keys` seam), and the export sheet for other plugins' UI
// (`org.key.citations.export`). Automatic exports are org.key.bibtex's.
import { BiblioSheets, EXPORT_FORMATS, openBibExport, type BibExportSeam } from "../BiblioSheets";
import { CitationKeyRow, CitationKeySettings, type CitationKeysSeam } from "../citation-keys";
import { contributeHost } from "../contributions/hosts";
import { provideSeam } from "../contributions/seams";
import { contributeSettingsSection } from "../settings-catalog";
import { bibliography, quoteAttribution, rtfDocument, writeRichClipboard } from "../cite";
import { writeQuoteClipboard } from "../quote-clipboard";
import { FloatingWorkCard } from "../floating-work-card";
import type { Invoke } from "../library-api";
import type { CitedWork } from "@key/office-kit/host/integration";

const OWNER = "org.key.citations";

contributeHost(OWNER, { id: "biblio-sheets", slot: "app.end", order: 10 }, { render: ({ invoke, workspaceId }) => <BiblioSheets invoke={invoke} workspaceId={workspaceId} /> });

// Workspace Settings › Citations & export, after the citation style.
contributeSettingsSection(OWNER, "workspace", "citations", "keys", 10, ({ invoke, workspaceId }) => (invoke ? <CitationKeySettings invoke={invoke} workspaceId={workspaceId} /> : null));

provideSeam<CitationKeysSeam>(OWNER, "org.key.citations.keys", { CitationKeyRow });
provideSeam<BibExportSeam>(OWNER, "org.key.citations.export", { open: openBibExport, formats: EXPORT_FORMATS });

/** `org.key.citations.copy`: references and quotes to the clipboard in the window's style, and a
 *  cited work's card, for other plugins' UI (web results, a saved web page's reader). */
export interface CitationsCopy {
  bibliography: typeof bibliography;
  rtfDocument: typeof rtfDocument;
  writeRichClipboard: typeof writeRichClipboard;
  quoteAttribution: typeof quoteAttribution;
  writeQuoteClipboard: typeof writeQuoteClipboard;
  FloatingWorkCard: typeof FloatingWorkCard;
}
provideSeam<CitationsCopy>(OWNER, "org.key.citations.copy", { bibliography, rtfDocument, writeRichClipboard, quoteAttribution, writeQuoteClipboard, FloatingWorkCard });
/** `org.key.citations.works`: short details of cited works (titles, authors, whether the library
 *  has them), for a writing surface's Citations pane and the card over a citation (a note's). */
export interface CitationWorks {
  describeWorks: (invoke: Invoke, workspaceId: string, ids: string[]) => Promise<CitedWork[]>;
}
provideSeam<CitationWorks>(OWNER, "org.key.citations.works", {
  // Loaded with the first citation it describes, as before.
  describeWorks: (invoke, workspaceId, ids) => import("../cite-finder/library").then((m) => m.describeWorks(invoke, workspaceId, ids)),
});
