// window.keyAgent: the renderer's side of main/agent-ipc.ts.
import { ipcRenderer, webUtils } from "electron";

export const agentApi = {
  providers: () => ipcRenderer.invoke("agent:providers"),
  threads: () => ipcRenderer.invoke("agent:threads"),
  thread: (id: string) => ipcRenderer.invoke("agent:thread", id),
  create: (options: unknown) => ipcRenderer.invoke("agent:create", options),
  send: (id: string, message: string) => ipcRenderer.invoke("agent:send", id, message),
  interrupt: (id: string) => ipcRenderer.invoke("agent:interrupt", id),
  respond: (id: string, requestId: string, decision: "allow" | "deny", options?: { scope?: "once" | "thread"; note?: string }) => ipcRenderer.invoke("agent:respond", id, requestId, decision, options),
  rename: (id: string, title: string) => ipcRenderer.invoke("agent:rename", id, title),
  archive: (id: string, archived: boolean) => ipcRenderer.invoke("agent:archive", id, archived),
  remove: (id: string) => ipcRenderer.invoke("agent:delete", id),
  configure: (id: string, settings: unknown) => ipcRenderer.invoke("agent:configure", id, settings),
  openLink: (url: string) => ipcRenderer.invoke(url.startsWith("key://") ? "agent:open-link" : "agent:open-external", url),
  context: (id: string, revision: number, context: unknown) => ipcRenderer.invoke("agent:context", id, revision, context),
  installHelp: (url: string) => ipcRenderer.invoke("agent:install-help", url),
  openWindow: (workspaceId: string, threadId: string | null) => ipcRenderer.invoke("agent:open-window", workspaceId, threadId),
  /** A dropped file's path (Electron no longer puts it on File). */
  pathOf: (file: File) => { try { return webUtils.getPathForFile(file) || null; } catch { return null; } },
  onEvent: (callback: (message: unknown) => void) => {
    const listener = (_: unknown, message: unknown) => callback(message);
    ipcRenderer.on("agent-event", listener);
    return () => ipcRenderer.removeListener("agent-event", listener);
  },
};
