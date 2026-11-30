// Key's sheet for a plugin's first call in a workspace (Q13, plugins.md §2.7): Allow, Allow in
// All Workspaces, or Don't Allow, attached to the window the person is in. The kernel decides
// and remembers the answer; this only asks.
import { dialog, type BaseWindow } from "electron";
import type { GateAsk } from "./gate";

export function workspaceSheet(deps: { window(): BaseWindow | undefined; pluginName(id: string): string; workspaceName(id: string): string }): GateAsk {
  return async ({ caller, reason, workspaceId }) => {
    if (reason !== "workspace" || caller.kind !== "plugin" || !workspaceId) return null;
    const plugin = deps.pluginName(caller.pluginId);
    const options = {
      type: "question" as const,
      message: `Allow “${plugin}” to use “${deps.workspaceName(workspaceId)}”?`,
      detail: `${plugin} asks for the items in this workspace. You can change this in Settings › Plugins.`,
      buttons: ["Allow", "Allow in All Workspaces", "Don’t Allow"],
      defaultId: 0,
      cancelId: 2,
    };
    const window = deps.window();
    const { response } = window ? await dialog.showMessageBox(window, options) : await dialog.showMessageBox(options);
    return response === 0 ? "allow" : response === 1 ? "allWorkspaces" : null;
  };
}
