import type { IpcRenderer } from "electron";
import type { RendererActionBridge, RendererActionRequest } from "../shared/actions-ui";
import { unwrapActionReply, type ActionTransportOptions } from "../shared/actions";
import { markGesture } from "./gesture";

/** Capture activation when called, before asynchronous discovery can consume it. */
export function actionCaller(ipc: Pick<IpcRenderer, "invoke">, activated: () => boolean) {
  return <T = unknown>(name: string, params: Record<string, unknown>, options?: ActionTransportOptions): Promise<T> =>
    ipc.invoke("key:action", name, params, markGesture(options, activated)).then(unwrapActionReply<T>);
}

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
