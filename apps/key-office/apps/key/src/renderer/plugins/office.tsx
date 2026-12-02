// org.key.office in the renderer: the document tab (DOCX and PPTX).
import { lazyComponent } from "../lazy";
import { contributeView } from "../contributions/views";
import type { ContentSpec } from "../WorkspaceContent";
import { provideSeam } from "../contributions/seams";
import { documentEditors, onDocumentEditors } from "../office/editors";
// Documents opened at a heading or passage: announced before their (lazy) editor loads.
import { isDocumentFile, isPresentationFile, openDocumentFile } from "../office/open";

const DocumentPane = lazyComponent(() => import("../office/DocumentPane").then((m) => m.default));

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

/** `org.key.office.documents`: which files open in Key's document and presentation editors, and
 *  opening one where it is (a linked folder's document, org.key.files). */
export interface OfficeDocuments {
  isDocumentFile: typeof isDocumentFile;
  isPresentationFile: typeof isPresentationFile;
  openDocumentFile: typeof openDocumentFile;
}
provideSeam<OfficeDocuments>("org.key.office", "org.key.office.documents", { isDocumentFile, isPresentationFile, openDocumentFile });
