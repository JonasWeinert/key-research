// org.key.office in the renderer: the document tab (DOCX and PPTX).
import { lazyComponent } from "../lazy";
import { contributeView } from "../contributions/views";
import type { ContentSpec } from "../WorkspaceContent";
// Documents opened at a heading or passage: announced before their (lazy) editor loads.
import "../office/open";

const DocumentPane = lazyComponent(() => import("../office/DocumentPane").then((m) => m.default));

contributeView<ContentSpec>("org.key.office", { id: "document", title: "Document", icon: "doc", opens: [], ui: { kind: "native", component: "document" } }, ({ invoke, workspaceId, viewId, spec, suspended }) => (
  <DocumentPane invoke={invoke} workspaceId={workspaceId} viewId={viewId} path={spec.path} template={spec.template} recovered={spec.recovered} hostDoc={spec.hostDoc} format={spec.format} suspended={suspended} />
));
