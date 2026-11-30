import type { IpcMain } from "electron";
import { actionWorkspace, type ActionCatalogueService } from "./actions";
import type { ActionTransportOptions } from "../shared/actions";

export function registerActionIpc(ipc: Pick<IpcMain, "handle">, catalogue: ActionCatalogueService, authorize: (sender: number, workspaceId?: string, action?: string) => void): void {
  ipc.handle("key:actions", (event, workspaceId: unknown) => {
    const workspace = actionWorkspace("actions.list", workspaceId);
    authorize(event.sender.id, workspace);
    return catalogue.list(workspace);
  });
  ipc.handle("key:action", (event, name: unknown, params: unknown, options?: ActionTransportOptions) => {
    const input = params as Record<string, unknown>;
    authorize(event.sender.id, typeof input?.workspaceId === "string" ? input.workspaceId : undefined, typeof name === "string" ? name : undefined);
    return catalogue.reply(name as string, input, options);
  });
}
