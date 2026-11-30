/** Correlated renderer action transport, independent of focus and native window creation. */
import { randomUUID } from "node:crypto";
import type { BrowserWindow, IpcMain, IpcMainEvent } from "electron";
import { ActionRunError, type ActionErrorCode, type ActionReply } from "../shared/actions";
import type { RendererActionRequest } from "../shared/actions-ui";
export type { RendererActionRequest } from "../shared/actions-ui";

export interface RendererActionTarget {
  windowId: number;
  alive(): boolean;
  send(request: RendererActionRequest): void;
  onClosed(listener: () => void): () => void;
}
interface Pending {
  action: string; windowId: number; timer: ReturnType<typeof setTimeout>; stop: () => void;
  resolve(value: unknown): void; reject(error: ActionRunError): void;
}
const codes: readonly ActionErrorCode[] = ["unknown_action", "invalid_params", "target_unavailable", "execution_failed"];
const error = (action: string, code: ActionErrorCode, message: string) => new ActionRunError({ action, code, message });
function jsonClone<T>(input: T): T {
  const encoded = JSON.stringify(input, (_key, value) => {
    if (["undefined", "function", "symbol", "bigint"].includes(typeof value) || (typeof value === "number" && !Number.isFinite(value))) throw Error("Value is not JSON");
    return value;
  });
  return JSON.parse(encoded);
}

export class RendererActionRouter {
  private pending = new Map<string, Pending>();
  private disposed = false;
  constructor(private readonly target: (windowId: number) => RendererActionTarget | undefined, private readonly timeoutMs = 5_000, private readonly maxPending = 128) {
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || !Number.isSafeInteger(maxPending) || maxPending < 1) throw Error("Invalid renderer action routing limits");
  }
  get pendingCount(): number { return this.pending.size; }
  async run<T = unknown>(action: string, params: Record<string, unknown>): Promise<T> {
    const windowId = params?.windowId;
    if (typeof action !== "string" || !action || !params || Array.isArray(params) || typeof windowId !== "number" || !Number.isSafeInteger(windowId) || windowId < 1) throw error(action, "invalid_params", "Name the action and an explicit positive windowId");
    if (this.disposed || this.pending.size >= this.maxPending) throw error(action, "target_unavailable", this.disposed ? "Renderer action routing has stopped" : "Too many pending renderer actions");
    const target = this.target(windowId);
    if (!target || target.windowId !== windowId || !target.alive()) throw error(action, "target_unavailable", "The specified window is unavailable");
    let input: Record<string, unknown>;
    try { input = jsonClone(params); } catch { throw error(action, "invalid_params", "Renderer action parameters must be JSON"); }
    const requestId = randomUUID();
    return new Promise<T>((resolve, reject) => {
      const pending: Pending = { action, windowId, resolve: value => resolve(value as T), reject,
        timer: setTimeout(() => this.fail(requestId, "target_unavailable", "Renderer action timed out"), this.timeoutMs), stop: () => {} };
      this.pending.set(requestId, pending);
      try {
        const stop = target.onClosed(() => this.fail(requestId, "target_unavailable", "The specified window closed"));
        // Closing during listener registration must not leak a subscription or send.
        if (!this.pending.has(requestId)) { stop(); return; }
        pending.stop = stop;
        if (!target.alive()) { this.fail(requestId, "target_unavailable", "The specified window closed"); return; }
        target.send({ requestId, action, params: input });
      } catch (cause) { this.fail(requestId, "target_unavailable", cause instanceof Error ? cause.message : String(cause)); }
    });
  }
  /** A result is accepted only from its owning window, for a still-pending request. */
  receive(windowId: number, requestId: unknown, reply: unknown): boolean {
    if (typeof requestId !== "string") return false;
    const pending = this.pending.get(requestId);
    if (!pending || pending.windowId !== windowId) return false;
    try {
      const result = jsonClone(reply) as ActionReply;
      if (result?.ok === true && Object.hasOwn(result, "result")) {
        this.take(requestId)?.resolve(result.result);
      } else if (result?.ok === false && result.error?.action === pending.action && codes.includes(result.error.code) && typeof result.error.message === "string") {
        this.take(requestId)?.reject(new ActionRunError(result.error));
      } else { this.fail(requestId, "execution_failed", "Malformed renderer action reply"); }
    } catch { this.fail(requestId, "execution_failed", "Renderer action reply must be JSON"); }
    return true;
  }
  private take(requestId: string): Pending | undefined {
    const pending = this.pending.get(requestId);
    if (!pending) return;
    this.pending.delete(requestId); clearTimeout(pending.timer);
    try { pending.stop(); } catch { /* A destroyed emitter may already have removed it. */ }
    return pending;
  }
  private fail(requestId: string, code: ActionErrorCode, message: string): void {
    const pending = this.take(requestId);
    pending?.reject(error(pending.action, code, message));
  }
  dispose(): void {
    this.disposed = true;
    for (const requestId of [...this.pending.keys()]) this.fail(requestId, "target_unavailable", "Renderer action routing has stopped");
  }
}

/** Adapter only: it neither creates a window nor changes its focus/visibility. */
export function rendererActionTarget(window: Pick<BrowserWindow, "id" | "webContents" | "isDestroyed" | "on" | "removeListener">): RendererActionTarget {
  return {
    windowId: window.id,
    alive: () => !window.isDestroyed() && !window.webContents.isDestroyed(),
    send: request => window.webContents.send("key:action-request", request),
    onClosed: listener => {
      window.on("closed", listener); window.webContents.on("destroyed", listener); window.webContents.on("render-process-gone", listener);
      return () => { window.removeListener("closed", listener); window.webContents.removeListener("destroyed", listener); window.webContents.removeListener("render-process-gone", listener); };
    },
  };
}
export function registerRendererActionReplies(ipc: Pick<IpcMain, "on" | "removeListener">, router: RendererActionRouter, windowOf: (sender: number) => number | undefined): () => void {
  const listener = (event: IpcMainEvent, requestId: unknown, reply: unknown) => {
    const windowId = windowOf(event.sender.id);
    if (windowId !== undefined) router.receive(windowId, requestId, reply);
  };
  ipc.on("key:action-result", listener);
  return () => ipc.removeListener("key:action-result", listener);
}
