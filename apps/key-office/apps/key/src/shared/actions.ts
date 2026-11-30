/** Version-1 mirror of crates/key-actions/src/contract.rs. Data definitions stay in Rust. */
export type ActionTarget = "desktop" | "office" | "renderer" | "main";
export interface ActionSpec {
  name: string;
  title: string;
  description: string;
  kinds: string[];
  mutates: boolean;
  /** A write that loses or overwrites data beyond undo (key-actions `register::DESTRUCTIVE`). */
  destructive?: boolean;
  params: Record<string, unknown>;
  result: Record<string, unknown>;
  contexts: string[];
  target: ActionTarget;
}
export interface ActionCatalogue { version: 1; actions: ActionSpec[] }
/** Scheduling belongs to transport, outside the closed action parameter schema. */
export interface ActionTransportOptions {
  gesture?: boolean;
  priority?: "interactive" | "foreground" | "visible" | "background" | "idle";
  background?: boolean;
  supersede?: string;
}
/** `scope_denied` and `confirmation_required` come from the authority (a caller's grant). */
export type ActionErrorCode = "unknown_action" | "invalid_params" | "target_unavailable" | "execution_failed" | "scope_denied" | "confirmation_required";
export interface ActionFailure { action: string; code: ActionErrorCode; message: string }
/** Internal host/IPC envelope; public action calls unwrap successes to the existing JSON. */
export interface ActionDispatch { command: string; args: Record<string, unknown> }
export type ActionReply<T = unknown> = { ok: true; result: T; dispatch?: ActionDispatch } | { ok: false; error: ActionFailure };
export class ActionRunError extends Error {
  constructor(readonly failure: ActionFailure) { super(`${failure.action}: ${failure.message}`); this.name = "ActionRunError"; }
}
export function unwrapActionReply<T>(reply: ActionReply<T>): T {
  if (!reply.ok) throw new ActionRunError(reply.error);
  return reply.result;
}
