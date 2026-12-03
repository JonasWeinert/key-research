/** Typed main-owned intents; Rust owns their schemas and preparation. */
import { bridge } from "./preload-bridge";
import type { WorkspaceActionParams, WorkspaceActionResults } from "../shared/actions-workspace";
import type { ActionTransportOptions } from "../shared/actions";

export function workspaceAction<K extends keyof WorkspaceActionParams>(name: K, params: WorkspaceActionParams[K], options?: ActionTransportOptions): Promise<WorkspaceActionResults[K]> {
  return bridge().action(name, params as unknown as Record<string, unknown>, options);
}
