// org.key.office in the renderer: the document tab (DOCX and PPTX).
import { lazy, Suspense } from "react";
import { contributeInspectorSection } from "../../../apps/key-office/apps/key/src/renderer/contributions/inspector";
import { lazyComponent } from "../../../apps/key-office/apps/key/src/renderer/lazy";
import { contributeView } from "../../../apps/key-office/apps/key/src/renderer/contributions/views";
import type { ContentSpec } from "../../../apps/key-office/apps/key/src/renderer/WorkspaceContent";
import { provideSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import { contributeMenu, type PaletteContext } from "../../../apps/key-office/apps/key/src/renderer/contributions/menus";
import { bridge } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { shellUi } from "../../../apps/key-office/apps/key/src/renderer/actions-shell";
import { documentEditors, onDocumentEditors } from "./editors";
import { provideInsertTargets } from "../../../apps/key-office/apps/key/src/renderer/contributions/insert-targets";
import { contributeSettingsPage } from "../../../apps/key-office/apps/key/src/renderer/settings-catalog";
import { AddinSettings } from "./AddinSettings";
import { addinInsertTargets, docxInsertTargets } from "./insert-targets";
import { CitationsPanel } from "./references";
import { DocumentWorkCard } from "./work-card";
// Documents opened at a heading or passage: announced before their (lazy) editor loads.
import { isDocumentFile, isPresentationFile, openDocumentFile } from "./open";

const DocumentPane = lazyComponent(() => import("./DocumentPane").then((m) => m.default));
// A document tab's Info (properties, statistics, protection), loaded with the first one shown.
const DocumentInfo = lazy(() => import("./DocumentInfo"));

// A deck's slide show and presenter view (main/slide-show.ts): windows of their own at
// `index.html#view/show` (ContributedPage), with no workspace and no tab.
const SlideShow = lazy(() => import("./show/SlideShow"));
contributeView("org.key.office", { id: "show", title: "Slide Show", icon: "play", opens: [], ui: { kind: "native", component: "SlideShow" } }, () => (
  <Suspense fallback={null}>
    <SlideShow />
  </Suspense>
), { workspaceless: true });

// The inspector's Document section: what a document tab is, in place of the editor's File › Info.
contributeInspectorSection("org.key.office", { id: "document-info", title: "Document", ui: { kind: "native", component: "DocumentInfo" }, order: 20, when: "document.view" }, ({ documentViewId }) => (
  <Suspense fallback={<div className="kx-skeleton-line" />}>
    <DocumentInfo viewId={documentViewId!} />
  </Suspense>
));

contributeView<ContentSpec>("org.key.office", { id: "document", title: "Document", icon: "doc", opens: [], ui: { kind: "native", component: "document" } }, ({ invoke, workspaceId, viewId, spec, suspended }) => (
  <DocumentPane invoke={invoke} workspaceId={workspaceId} viewId={viewId} path={spec.path} template={spec.template} recovered={spec.recovered} hostDoc={spec.hostDoc} format={spec.format} suspended={suspended} />
));

// What documents lend other plugins' UI: the window's open Word documents' editors, to place
// content at their cursor (a systematic review's figures and tables, in a bookmark).
/** `org.key.office.editors`: the document tabs' editors in this window. */
export interface OfficeEditors {
  documentEditors: typeof documentEditors;
  onDocumentEditors: typeof onDocumentEditors;
}
provideSeam<OfficeEditors>("org.key.office", "org.key.office.editors", { documentEditors, onDocumentEditors });
// The open Word documents as places for outputs (`documents.insertTargets`).
provideInsertTargets("org.key.office", "docx", docxInsertTargets, 0);
// Word and LibreOffice through Key Cite, once it is installed there; checked again when Key
// comes to the front (it may have been installed or removed meanwhile).
const keyCitePlaces = addinInsertTargets((app) => bridge().officeAction("addins.status", { app }) as Promise<{ state: string }>);
provideInsertTargets("org.key.office", "key-cite", keyCitePlaces, 30);
if (typeof window !== "undefined") {
  void keyCitePlaces.refresh();
  window.addEventListener("focus", () => void keyCitePlaces.refresh());
}

// S12: a new document or presentation from the palette, which the sidebar and the bottom bar
// can pin (the manifest's quickActions).
contributeMenu<PaletteContext>("org.key.office", { menu: "palette", action: "new-document", title: "New Word document", icon: "fileDoc", order: 2, when: "workspace.open" }, {
  keywords: "docx word document write create",
  run: ({ workspaceId }) => workspaceId && shellUi.openDocument({ workspaceId }),
});
contributeMenu<PaletteContext>("org.key.office", { menu: "palette", action: "new-presentation", title: "New presentation", icon: "fileSlides", order: 3, when: "workspace.open" }, {
  keywords: "pptx powerpoint slides deck create",
  run: ({ workspaceId }) => workspaceId && shellUi.openDocument({ workspaceId, format: "pptx" }),
});

// Key Cite, the add-in Key installs into Word and LibreOffice (main/addins.ts): the palette's
// entries open Key's sheets, which explain it and install it (office.addin.setup), then list
// the app as a place to insert into.
for (const [app, name, order] of [["word", "Word", 0], ["libreoffice", "LibreOffice", 1]] as const) {
  contributeMenu<PaletteContext>("org.key.office", { menu: "palette", action: `install-key-cite-${app}`, title: `Install Key Cite in ${name}…`, icon: "puzzle", order }, {
    keywords: "add-in addin plugin citations zotero word libreoffice writer cite",
    run: () => bridge().officeAction("addins.setup", { app }).finally(() => keyCitePlaces.refresh()),
  });
}

// Settings › MS Word and LibreOffice: the add-ins' state, Install and Update.
contributeSettingsPage("org.key.office", "app", 1, { id: "addins", label: "MS Word and LibreOffice", icon: "wordProcessorAddin", keywords: "word libreoffice writer add-in addin key cite citations plugin install update microsoft office zotero fields" }, ({ onSection }) => (
  <AddinSettings onSection={onSection} />
));

/** `org.key.office.documents`: which files open in Key's document and presentation editors, and
 *  opening one where it is (a linked folder's document, org.key.files). */
export interface OfficeDocuments {
  isDocumentFile: typeof isDocumentFile;
  isPresentationFile: typeof isPresentationFile;
  openDocumentFile: typeof openDocumentFile;
}
provideSeam<OfficeDocuments>("org.key.office", "org.key.office.documents", { isDocumentFile, isPresentationFile, openDocumentFile });

/** `org.key.office.citations`: the documents' Citations pane and the card over a cited work, for
 *  any writing surface's CitationsApi (a note's, renderer/note-citations.tsx). */
export interface OfficeCitations {
  CitationsPanel: typeof CitationsPanel;
  DocumentWorkCard: typeof DocumentWorkCard;
}
provideSeam<OfficeCitations>("org.key.office", "org.key.office.citations", { CitationsPanel, DocumentWorkCard });
