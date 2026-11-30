/** The shell's content verbs as explicit ui.* catalogue calls from this window's own views. */
import { bridge } from "./library-api";
import { validateUiAction, type UiActionName, type UiActionParams, type UiPlacement, type UiShellContent, type UiWindow } from "../shared/actions-ui";

let ownWindow: number | undefined;
/** This window's numeric id, read once from main (preload's actionWindowId). */
export function shellWindowId(): number | undefined {
  return (ownWindow ??= bridge().actionWindowId?.() || undefined);
}
// Async so an invalid call rejects like any other failed action instead of throwing at the caller.
const run = async <K extends UiActionName, R = UiWindow>(name: K, params: Omit<UiActionParams[K], "windowId">) =>
  bridge().action<R>(name, validateUiAction(name, { windowId: shellWindowId(), ...params }) as unknown as Record<string, unknown>);
/** Placement beside or in place of a pane. Without a pane, main opens a plain tab, so none is sent. */
function placementOf(mode: unknown, fromViewId: unknown): { placement?: UiPlacement } {
  return (mode === "split" || mode === "here") && typeof fromViewId === "string" && fromViewId ? { placement: { mode, fromViewId } } : {};
}
/** Legacy payload shape (section fields plus workspaceId, placement, fromViewId) to explicit params. */
export function contentParams(payload: Record<string, unknown>): Omit<UiActionParams["ui.content.open"], "windowId"> {
  const { workspaceId, placement, fromViewId, ...given } = payload;
  // Omitted fields stay omitted; an empty project is no project (main's content keys treat both alike).
  const content = Object.fromEntries(Object.entries(given).filter(([key, value]) => value !== undefined && !(key === "projectId" && value === "")));
  return {
    ...(typeof workspaceId === "string" && workspaceId ? { workspaceId } : {}),
    content: content as unknown as UiShellContent,
    ...placementOf(placement, fromViewId),
  };
}
export const shellUi = {
  openContent: (payload: Record<string, unknown>) => run("ui.content.open", contentParams(payload)),
  openSource: ({ placement, fromViewId, ...source }: Omit<UiActionParams["ui.source.open"], "windowId" | "placement"> & { placement?: string; fromViewId?: string }) =>
    run("ui.source.open", { ...(Object.fromEntries(Object.entries(source).filter(([, value]) => value !== undefined)) as typeof source), ...placementOf(placement, fromViewId) }),
  title: (viewId: string, title: string) => run("ui.pane.title", { viewId, title }),
  sidebarWidth: (width: number | null) => run("ui.sidebar.width", { width }),
  inspectorWidth: (width: number) => run("ui.inspector.width", { width }),
  openOverlay: (overlayId: string) => run<"ui.overlay.open", { frames: unknown[] }>("ui.overlay.open", { overlayId }),
  closeOverlay: (overlayId: string) => run("ui.overlay.close", { overlayId }),
  focus: (target: "shell" | "content") => run("ui.window.focus", { target }),
};
