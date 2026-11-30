/** Version-1 mirror of crates/key-actions/src/contract.rs. Data definitions stay in Rust. */
export type ActionTarget = "desktop" | "office" | "renderer" | "main";
export interface ActionSpec {
  name: string;
  title: string;
  description: string;
  kinds: string[];
  mutates: boolean;
  params: Record<string, unknown>;
  result: Record<string, unknown>;
  contexts: string[];
  target: ActionTarget;
}
export interface ActionCatalogue { version: 1; actions: ActionSpec[] }
export type ActionErrorCode = "unknown_action" | "invalid_params" | "target_unavailable" | "execution_failed";
export interface ActionFailure { action: string; code: ActionErrorCode; message: string }
