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
/** Legacy payload shape (section fields plus workspaceId, placement, fromViewId) to explicit params. */
export function contentParams(payload: Record<string, unknown>): Omit<UiActionParams["ui.content.open"], "windowId"> {
  const { workspaceId, placement, fromViewId, ...content } = payload;
  return {
    ...(typeof workspaceId === "string" && workspaceId ? { workspaceId } : {}),
    content: content as unknown as UiShellContent,
    ...(placement === "split" || placement === "here" ? { placement: { mode: placement, fromViewId: String(fromViewId ?? "") } } : {}),
  };
}
export const shellUi = {
  openContent: (payload: Record<string, unknown>) => run("ui.content.open", contentParams(payload)),
  openSource: ({ placement, fromViewId, ...source }: Omit<UiActionParams["ui.source.open"], "windowId" | "placement"> & { placement?: string; fromViewId?: string }) =>
    run("ui.source.open", { ...source, ...(placement === "split" || placement === "here" ? { placement: { mode: placement, fromViewId: String(fromViewId ?? "") } as UiPlacement } : {}) }),
  title: (viewId: string, title: string) => run("ui.pane.title", { viewId, title }),
  sidebarWidth: (width: number | null) => run("ui.sidebar.width", { width }),
  inspectorWidth: (width: number) => run("ui.inspector.width", { width }),
  openOverlay: (overlayId: string) => run<"ui.overlay.open", { frames: unknown[] }>("ui.overlay.open", { overlayId }),
  closeOverlay: (overlayId: string) => run("ui.overlay.close", { overlayId }),
  focus: (target: "shell" | "content") => run("ui.window.focus", { target }),
};
