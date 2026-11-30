import type { IpcMain } from "electron";
import { actionWorkspace, type ActionCatalogueService } from "./actions";
import type { ActionTransportOptions } from "../shared/actions";

/** The renderer's actions. `authorize` checks the sender and answers the window it belongs to:
 *  main stamps that window as the caller (`ui:window:<id>`) and the kernel decides. */
export function registerActionIpc(ipc: Pick<IpcMain, "handle">, catalogue: ActionCatalogueService, authorize: (sender: number, workspaceId?: string, action?: string) => number | void): void {
  ipc.handle("key:actions", (event, workspaceId: unknown) => {
    const workspace = actionWorkspace("actions.list", workspaceId);
    authorize(event.sender.id, workspace);
    return catalogue.list(workspace);
  });
  ipc.handle("key:action", (event, name: unknown, params: unknown, options?: ActionTransportOptions) => {
    const input = params as Record<string, unknown>;
    const windowId = authorize(event.sender.id, typeof input?.workspaceId === "string" ? input.workspaceId : undefined, typeof name === "string" ? name : undefined);
    return catalogue.replyAs({ kind: "ui", windowId: windowId ?? 0 }, name as string, input, options);
  });
}
