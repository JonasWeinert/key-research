/** Explicit view adapters; no command execution, focus fallback or synthetic clicks. */
import { ActionRunError, type ActionReply } from "../shared/actions";
import { validateUiAction, type RendererActionBridge, type RendererUiContext, type UiActionName, type UiActionParams, type UiRevealAnchor, type UiSelection } from "../shared/actions-ui";
export type { RendererActionBridge } from "../shared/actions-ui";

export interface UiViewAdapter {
  workspaceId: string;
  visible(): boolean;
  selection?(): UiSelection;
  setSelection?(ids: string[]): UiSelection | Promise<UiSelection>;
  reveal?(anchor: UiRevealAnchor): boolean | Promise<boolean>;
}
const unavailable = (action: string, message: string): never => { throw new ActionRunError({ action, code: "target_unavailable", message }); };
export class RendererActions {
  private views = new Map<string, UiViewAdapter>();
  /** Actions the window's shell answers itself (S12's bars), by name. */
  private handlers = new Map<string, (params: Record<string, unknown>) => unknown>();
  constructor(private readonly document: Document) {}
  /** Answers `action` with `handler` (the params already checked); returns what takes it away. */
  handle(action: UiActionName, handler: (params: Record<string, unknown>) => unknown): () => void {
    this.handlers.set(action, handler);
    return () => { if (this.handlers.get(action) === handler) this.handlers.delete(action); };
  }
  register(viewId: string, adapter: UiViewAdapter): () => void {
    if (!viewId || !adapter.workspaceId) throw Error("Name a view and its workspace");
    if (this.views.has(viewId)) throw Error(`UI action adapter already registered: ${viewId}`);
    this.views.set(viewId, adapter);
    return () => { if (this.views.get(viewId) === adapter) this.views.delete(viewId); };
  }
  context(): RendererUiContext {
    const focused = this.document.activeElement;
    const pane = focused?.closest<HTMLElement>("[data-content-view]");
    return structuredClone({
      focus: { viewId: pane?.dataset.contentView ?? null, role: focused?.getAttribute("role") ?? focused?.tagName.toLowerCase() ?? null, label: focused?.getAttribute("aria-label") ?? null },
      views: [...this.views].map(([viewId, adapter]) => ({ viewId, workspaceId: adapter.workspaceId, visible: adapter.visible(), selection: adapter.selection?.() ?? null, capabilities: [...(adapter.setSelection ? ["selection" as const] : []), ...(adapter.reveal ? ["reveal" as const] : [])] })),
    });
  }
  async run(action: string, params: Record<string, unknown>): Promise<unknown> {
    const p = validateUiAction(action as UiActionName, params);
    if (action === "ui.context") return this.context();
    const handler = this.handlers.get(action);
    if (handler) return handler(p as Record<string, unknown>);
    if (action !== "ui.selection.set" && action !== "ui.reveal") throw new ActionRunError({ action, code: "unknown_action", message: "This action does not run in a renderer" });
    const viewId = (p as UiActionParams["ui.selection.set"]).viewId;
    const adapter = this.views.get(viewId);
    if (!adapter || !adapter.visible()) return unavailable(action, "The specified view is not mounted and visible");
    if (action === "ui.selection.set") {
      if (!adapter.setSelection) return unavailable(action, "This view does not support row selection");
      return adapter.setSelection((p as UiActionParams["ui.selection.set"]).ids);
    }
    if (!adapter.reveal) return unavailable(action, "This view does not support this reveal anchor");
    return { found: await adapter.reveal((p as UiActionParams["ui.reveal"]).anchor) };
  }
  async reply(action: string, params: Record<string, unknown>): Promise<ActionReply> {
    try { return { ok: true, result: await this.run(action, params) }; }
    catch (error) { return { ok: false, error: error instanceof ActionRunError ? error.failure : { action, code: "execution_failed", message: error instanceof Error ? error.message : String(error) } }; }
  }
}
/** One subscription per shell, with duplicate/replay suppression and unmount cleanup. */
export function installRendererActions(bridge: RendererActionBridge, actions: RendererActions): () => void {
  let active = true;
  const seen = new Set<string>(), pending = new Set<string>();
  const stop = bridge.onActionRequest(request => {
    if (!active || typeof request?.requestId !== "string" || !request.requestId || seen.has(request.requestId)) return;
    seen.add(request.requestId);
    if (seen.size > 256) { const oldest = [...seen].find(id => !pending.has(id)); if (oldest) seen.delete(oldest); }
    if (pending.size >= 128) {
      bridge.actionResult(request.requestId, { ok: false, error: { action: request.action, code: "target_unavailable", message: "Too many pending renderer actions" } });
      return;
    }
    pending.add(request.requestId);
    void actions.reply(request.action, request.params).then(reply => { if (active) bridge.actionResult(request.requestId, reply); }).catch(() => { /* A destroyed IPC port cannot receive a reply; main releases it on closure/timeout. */ }).finally(() => { pending.delete(request.requestId); });
  });
  return () => { active = false; stop(); seen.clear(); pending.clear(); };
}
