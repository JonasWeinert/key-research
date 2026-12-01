import type { IpcMain } from "electron";
import { actionWorkspace, type ActionCatalogueService } from "./actions";
import type { ActionTransportOptions } from "../shared/actions";

/** The renderer's actions. `authorize` checks the sender and answers the window it belongs to:
 *  main stamps that window as the caller (`ui:window:<id>`) and the kernel decides. `origin`
 *  says whether the sender is the window's workspace shell or a view in it; the kernel lets only
 *  the shell run a manifest's `shellOnly` actions (Settings › Local API, › Command Line). */
export function registerActionIpc(ipc: Pick<IpcMain, "handle">, catalogue: ActionCatalogueService, authorize: (sender: number, workspaceId?: string, action?: string) => number | void, origin?: (sender: number) => "shell" | "view"): void {
  ipc.handle("key:actions", (event, workspaceId: unknown) => {
    const workspace = actionWorkspace("actions.list", workspaceId);
    const windowId = authorize(event.sender.id, workspace);
    // Only what this window may run: a switched-off plugin's actions are not offered anywhere.
    return catalogue.listFor({ kind: "ui", windowId: windowId ?? 0 }, workspace);
  });
  ipc.handle("key:action", (event, name: unknown, params: unknown, options?: ActionTransportOptions) => {
    const input = params as Record<string, unknown>;
    const windowId = authorize(event.sender.id, typeof input?.workspaceId === "string" ? input.workspaceId : undefined, typeof name === "string" ? name : undefined);
    const from = origin?.(event.sender.id);
    return catalogue.replyAs({ kind: "ui", windowId: windowId ?? 0 }, name as string, input, options, from ? { facts: { origin: from } } : undefined);
  });
}
