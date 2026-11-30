// org.key.web in the renderer: the web reader's tab.
import { contributeView } from "../contributions/views";
import { WebPageReader } from "../WebPageReader";
import type { ContentSpec } from "../WorkspaceContent";

contributeView<ContentSpec & { panelTab?: string }>("org.key.web", { id: "webpage", title: "Web page", icon: "globe", opens: [], ui: { kind: "native", component: "webpage" } }, ({ invoke, workspaceId, viewId, spec }) =>
  spec.sourceId && <WebPageReader invoke={invoke} workspaceId={workspaceId} sourceId={spec.sourceId} viewId={viewId} panelTab={spec.panelTab as "details" | undefined} />,
);
