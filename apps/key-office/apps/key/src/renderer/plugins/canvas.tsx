// org.key.canvas in the renderer: the canvas tab.
import { lazyComponent } from "../lazy";
import { contributeView } from "../contributions/views";
import type { ContentSpec } from "../WorkspaceContent";

const CanvasPage = lazyComponent(() => import("../canvas/CanvasPage").then((m) => m.default));

contributeView<ContentSpec>("org.key.canvas", { id: "canvas", title: "Canvas", icon: "canvas", opens: ["canvas"], ui: { kind: "native", component: "canvas" } }, ({ invoke, workspaceId, viewId, spec }) =>
  spec.canvasId && <CanvasPage invoke={invoke} workspaceId={workspaceId} canvasId={spec.canvasId} viewId={viewId} />,
);
