// Starts the agent (key-agent-core + the runtime) on first use and serves the
// renderer's `agent:*` calls. Nothing runs until a window asks.
import { app, BrowserWindow, ipcMain, shell } from "electron";
import { join } from "node:path";
import { AgentHost } from "./agent-host";
import { AgentRuntime, runtimeScript } from "./agent-runtime";
import { AgentService, type AgentCreate } from "./agent-service";
import type { AgentContext } from "./agent-protocol";

let service: AgentService | undefined;
let parts: { core: AgentHost; runtime: AgentRuntime } | undefined;

function agent(repo: string): AgentService {
  if (service) return service;
  const coreBinary = app.isPackaged ? join(process.resourcesPath, "backend/key-agent-host") : join(repo, "target/debug/key-agent-host");
  const core = new AgentHost(coreBinary, app.getPath("userData"));
  const runtime = new AgentRuntime(runtimeScript(app.isPackaged, process.resourcesPath, repo), {
    onEvent: (event) => void service?.onRuntimeEvent(event),
  });
  parts = { core, runtime };
  service = new AgentService(core, runtime, (message) => {
    for (const window of BrowserWindow.getAllWindows()) if (!window.isDestroyed()) window.webContents.send("agent-event", message);
  });
  return service;
}

const text = (value: unknown, name: string) => {
  if (typeof value !== "string" || !value) throw new Error(`${name} is required`);
  return value;
};

export function registerAgent(repo: string) {
  ipcMain.handle("agent:providers", () => agent(repo).providers());
  ipcMain.handle("agent:threads", () => agent(repo).threads());
  ipcMain.handle("agent:thread", (_e, id) => agent(repo).thread(text(id, "id")));
  ipcMain.handle("agent:create", (_e, options: AgentCreate) => agent(repo).create({ ...options, cwd: options.cwd || app.getPath("documents") }));
  ipcMain.handle("agent:send", (_e, id, message) => agent(repo).send(text(id, "id"), text(message, "message")));
  ipcMain.handle("agent:interrupt", (_e, id) => agent(repo).interrupt(text(id, "id")));
  ipcMain.handle("agent:respond", (_e, id, requestId, decision) => {
    if (decision !== "allow" && decision !== "deny") throw new Error("Unknown decision");
    return agent(repo).respond(text(id, "id"), text(requestId, "requestId"), decision);
  });
  ipcMain.handle("agent:context", (_e, id, revision: number, context: AgentContext) => agent(repo).setContext(text(id, "id"), revision, context));
  ipcMain.handle("agent:install-help", (_e, url) => {
    if (typeof url !== "string" || !/^https:\/\/(developers\.openai\.com|docs\.anthropic\.com|agentclientprotocol\.com)\//.test(url)) throw new Error("Unknown link");
    return shell.openExternal(url);
  });
  app.on("will-quit", () => {
    void parts?.runtime.shutdown();
    void parts?.core.shutdown();
  });
}
