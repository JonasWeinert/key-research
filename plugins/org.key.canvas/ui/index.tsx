// org.key.canvas in the renderer: the canvas tab and the palette's New canvas.
import { lazyComponent } from "../lazy";
import { contributeView } from "../contributions/views";
import { contributeMenu, PALETTE_LEAD, type PaletteContext } from "../contributions/menus";
import { libraryAction } from "../actions-library";
import { shellUi } from "../actions-shell";
import type { ContentSpec } from "../WorkspaceContent";

const CanvasPage = lazyComponent(() => import("../canvas/CanvasPage").then((m) => m.default));

contributeView<ContentSpec>("org.key.canvas", { id: "canvas", title: "Canvas", icon: "canvas", opens: ["canvas"], ui: { kind: "native", component: "canvas" } }, ({ invoke, workspaceId, viewId, spec }) =>
  spec.canvasId && <CanvasPage invoke={invoke} workspaceId={workspaceId} canvasId={spec.canvasId} viewId={viewId} />,
);

contributeMenu<PaletteContext>("org.key.canvas", { menu: "palette", action: "new-canvas", title: "New canvas", icon: "canvas", group: PALETTE_LEAD, order: 20 }, {
  run: async ({ workspaceId }) => {
    if (!workspaceId) throw Error("Choose a workspace to create a canvas.");
    const canvas = await libraryAction("library.canvas.create", { workspaceId });
    window.dispatchEvent(new Event("key:canvases-changed"));
    await shellUi.openContent({ section: "canvas", workspaceId, canvasId: canvas.id, title: canvas.title });
  },
});
