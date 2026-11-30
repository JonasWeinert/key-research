// org.key.canvas in the renderer (docs/architecture/plugin-packages.md): loaded by the shell from
// the packages' ui/index.tsx, never imported. Its contributions: the canvas tab, the palette's
// New canvas (⌘⌥C), and the `org.key.canvas.items` seam through which the sidebar's Workspace
// section lists canvases, Home and Send to create them and add cards, and previews describe one.
// Switched off, every one of them goes at once and comes back when it is switched on.
import { lazyComponent } from "../../../apps/key-office/apps/key/src/renderer/lazy";
import { contributeView } from "../../../apps/key-office/apps/key/src/renderer/contributions/views";
import { contributeMenu, PALETTE_LEAD, type PaletteContext } from "../../../apps/key-office/apps/key/src/renderer/contributions/menus";
import { provideSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import { shellUi } from "../../../apps/key-office/apps/key/src/renderer/actions-shell";
import type { ContentSpec } from "../../../apps/key-office/apps/key/src/renderer/WorkspaceContent";
import type { CanvasItems } from "./api";
import { canvasItems } from "./canvases";

const OWNER = "org.key.canvas";
const CanvasPage = lazyComponent(() => import("./CanvasPage").then((m) => m.default));

contributeView<ContentSpec>(OWNER, { id: "canvas", title: "Canvas", icon: "canvas", opens: ["canvas"], ui: { kind: "native", component: "canvas" } }, ({ invoke, workspaceId, viewId, spec }) =>
  spec.canvasId && <CanvasPage invoke={invoke} workspaceId={workspaceId} canvasId={spec.canvasId} viewId={viewId} />,
);

contributeMenu<PaletteContext>(OWNER, { menu: "palette", action: "new-canvas", title: "New canvas", icon: "canvas", group: PALETTE_LEAD, order: 20 }, {
  run: async ({ workspaceId }) => {
    if (!workspaceId) throw Error("Choose a workspace to create a canvas.");
    const canvas = await canvasItems.create(workspaceId);
    await shellUi.openContent({ section: "canvas", workspaceId, canvasId: canvas.id, title: canvas.title });
  },
});

provideSeam<CanvasItems>(OWNER, "org.key.canvas.items", canvasItems);
