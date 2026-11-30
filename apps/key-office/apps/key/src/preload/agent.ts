// window.keyAgent: the renderer's side of main/agent-ipc.ts.
import { ipcRenderer } from "electron";

export const agentApi = {
  providers: () => ipcRenderer.invoke("agent:providers"),
  threads: () => ipcRenderer.invoke("agent:threads"),
  thread: (id: string) => ipcRenderer.invoke("agent:thread", id),
  create: (options: unknown) => ipcRenderer.invoke("agent:create", options),
  send: (id: string, message: string) => ipcRenderer.invoke("agent:send", id, message),
  interrupt: (id: string) => ipcRenderer.invoke("agent:interrupt", id),
  respond: (id: string, requestId: string, decision: "allow" | "deny") => ipcRenderer.invoke("agent:respond", id, requestId, decision),
  context: (id: string, revision: number, context: unknown) => ipcRenderer.invoke("agent:context", id, revision, context),
  installHelp: (url: string) => ipcRenderer.invoke("agent:install-help", url),
  openWindow: (workspaceId: string, threadId: string | null) => ipcRenderer.invoke("agent:open-window", workspaceId, threadId),
  onEvent: (callback: (message: unknown) => void) => {
    const listener = (_: unknown, message: unknown) => callback(message);
    ipcRenderer.on("agent-event", listener);
    return () => ipcRenderer.removeListener("agent-event", listener);
  },
};
