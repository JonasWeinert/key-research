import type { IpcRenderer } from "electron";
import type { RendererActionBridge, RendererActionRequest } from "../shared/actions-ui";

/** Dedicated channels: renderers cannot choose an arbitrary IPC channel to reply on. */
export function rendererActionBridge(ipc: Pick<IpcRenderer, "on" | "removeListener" | "send">): RendererActionBridge {
  return {
    onActionRequest: callback => {
      const listener = (_event: unknown, request: RendererActionRequest) => callback(request);
      ipc.on("key:action-request", listener);
      return () => { ipc.removeListener("key:action-request", listener); };
    },
    actionResult: (requestId, reply) => ipc.send("key:action-result", requestId, reply),
  };
}
