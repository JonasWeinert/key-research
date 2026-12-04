// The one gate for every sandboxed runtime (K5's worker pool, K8's WASM host): a plugin's first
// call in a workspace asks in the native question sheet (`workspaceSheet`: Allow, Allow in All
// Workspaces, Don't Allow; Q13), any other confirmation in Key's own sheet over the window.
import type { BaseWindow } from "electron";
import { gateSheets } from "./confirm-sheet";
import { KernelGate, type GateAsk } from "./gate";
import { workspaceSheet } from "./workspace-sheet";

export interface PluginGateDeps {
  /** The window the workspace sheet attaches to. */
  window(): BaseWindow | undefined;
  pluginName(id: string): string;
  workspaceName(id: string): string;
  /** Key's own confirmation sheet (`ConfirmSheet.ask`). */
  confirm: GateAsk;
}

export function pluginGate(catalogue: ConstructorParameters<typeof KernelGate>[0], deps: PluginGateDeps): KernelGate {
  const workspace = workspaceSheet({ window: deps.window, pluginName: deps.pluginName, workspaceName: deps.workspaceName });
  return new KernelGate(catalogue, gateSheets(workspace, deps.confirm));
}
