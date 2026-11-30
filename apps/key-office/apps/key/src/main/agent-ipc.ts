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
  const coreBinary = app.isPackaged ? join(process.resourcesPath, "backend/key-agent-host") : join(repo, "apps/key/src-tauri/target/debug/key-agent-host");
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

let agentWindow: BrowserWindow | undefined;
/** The agent window: threads, conversation, changes and commands (renderer index.html#agent). */
function openAgentWindow(rendererDir: string, webPreferences: Electron.WebPreferences, workspaceId: string, threadId: string | null) {
  const hash = ["agent", workspaceId, threadId ?? ""].map(encodeURIComponent).join("/");
  if (agentWindow && !agentWindow.isDestroyed()) {
    agentWindow.webContents.executeJavaScript(`location.hash = ${JSON.stringify(hash)}; location.reload();`).catch(() => undefined);
    agentWindow.focus();
    return;
  }
  const window = new BrowserWindow({
    width: 1280, height: 820, minWidth: 900, minHeight: 560, title: "Agent", show: false,
    titleBarStyle: "hiddenInset", trafficLightPosition: { x: 16, y: 14 },
    webPreferences,
  });
  agentWindow = window;
  window.once("ready-to-show", () => window.show());
  if (process.env.ELECTRON_RENDERER_URL) void window.loadURL(`${process.env.ELECTRON_RENDERER_URL}#${hash}`);
  else void window.loadFile(join(rendererDir, "index.html"), { hash });
}

export function registerAgent(repo: string, windows: { renderer: string; webPreferences: Electron.WebPreferences }) {
  ipcMain.handle("agent:open-window", (_e, workspaceId, threadId) => openAgentWindow(windows.renderer, windows.webPreferences, typeof workspaceId === "string" ? workspaceId : "", typeof threadId === "string" ? threadId : null));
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
