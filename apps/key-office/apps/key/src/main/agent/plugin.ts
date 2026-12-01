// org.key.agent in main (docs/architecture/plugins.md §8): starts the agent (key-agent-core and
// the runtime) on first use, serves the renderer's `agent:*` calls and gives each session Key's
// tools through org.key.api's session seam. Nothing runs until a window asks.
import { app, BrowserWindow, shell, type IpcMainInvokeEvent } from "electron";
import { join, resolve } from "node:path";
import type { MainPlugin, MainPluginContext } from "../app-plugins";
import type { ApiSessions } from "../../../../../../../plugins/org.key.api/main/api-sessions";
import { AgentHost } from "./host";
import { AgentRuntime, runtimeScript } from "./runtime";
import { AgentService, type AgentCreate } from "./service";
import { toolsOpener } from "./session-tools";
import type { AgentContext } from "./protocol";

const text = (value: unknown, name: string) => {
  if (typeof value !== "string" || !value) throw new Error(`${name} is required`);
  return value;
};
/** Consumers name the seam (manifest `consumes`), never its provider. */
const API_SESSIONS_SEAM = "org.key.api.sessions";

let agentWindow: BrowserWindow | undefined;

const plugin: MainPlugin = {
  id: "org.key.agent",
  async activate(context: MainPluginContext) {
    const repo = resolve(app.getAppPath(), "../../../..");
    let parts: { core: AgentHost; runtime: AgentRuntime; service: AgentService } | undefined;
    const agent = () => {
      if (parts) return parts.service;
      const core = new AgentHost(app.isPackaged ? join(process.resourcesPath, "backend/key-agent-host") : join(repo, "apps/key/src-tauri/target/debug/key-agent-host"), context.directory);
      const runtime = new AgentRuntime(runtimeScript(app.isPackaged, process.resourcesPath, repo), { onEvent: (event) => void parts?.service.onRuntimeEvent(event) });
      // Thread events reach every window (the agent window too) as a live event on the bus.
      const service = new AgentService(core, runtime, (message) => context.events.emit("agent-event", message, "all"));
      service.openTools = toolsOpener(() => context.service<ApiSessions>(API_SESSIONS_SEAM), core, service);
      parts = { core, runtime, service };
      return service;
    };
    const openWindow = (workspaceId: string, threadId: string | null) => {
      const hash = ["view", "agent", workspaceId, threadId ?? ""].map(encodeURIComponent).join("/");
      if (agentWindow && !agentWindow.isDestroyed()) {
        agentWindow.webContents.executeJavaScript(`location.hash = ${JSON.stringify(hash)}; location.reload();`).catch(() => undefined);
        agentWindow.focus();
        return;
      }
      agentWindow = context.openPage(hash, { title: "Agent", width: 1280, height: 820, minWidth: 900, minHeight: 560 });
    };
    const handlers: Record<string, (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown> = {
      "agent:open-window": (_e, workspaceId, threadId) => openWindow(typeof workspaceId === "string" ? workspaceId : "", typeof threadId === "string" ? threadId : null),
      "agent:providers": () => agent().providers(),
      "agent:threads": () => agent().threads(),
      "agent:thread": (_e, id) => agent().thread(text(id, "id")),
      "agent:create": (_e, options) => agent().create({ ...(options as AgentCreate), cwd: (options as AgentCreate).cwd || app.getPath("documents") }),
      "agent:send": (_e, id, message) => agent().send(text(id, "id"), text(message, "message")),
      // Web links in a thread open in the user's browser.
      "agent:open-external": (_e, url) => {
        if (typeof url !== "string" || !/^(https?:|mailto:)/.test(url)) throw new Error("Unknown link");
        return shell.openExternal(url);
      },
      "agent:interrupt": (_e, id) => agent().interrupt(text(id, "id")),
      "agent:respond": (_e, id, requestId, decision, options) => {
        if (decision !== "allow" && decision !== "deny") throw new Error("Unknown decision");
        const o = (options ?? {}) as { scope?: unknown; note?: unknown };
        return agent().respond(text(id, "id"), text(requestId, "requestId"), decision, {
          scope: o.scope === "thread" ? "thread" : "once",
          ...(typeof o.note === "string" ? { note: o.note } : {}),
        });
      },
      "agent:rename": (_e, id, title) => agent().rename(text(id, "id"), text(title, "title")),
      "agent:archive": (_e, id, archived) => agent().archive(text(id, "id"), archived === true),
      "agent:delete": (_e, id) => agent().delete(text(id, "id")),
      "agent:configure": (_e, id, settings) => {
        const s = (settings ?? {}) as { model?: unknown; access?: unknown };
        return agent().configure(text(id, "id"), {
          ...(s.model === null || typeof s.model === "string" ? { model: s.model ? s.model.slice(0, 200) : null } : {}),
          ...(s.access === "ask" || s.access === "auto" || s.access === "full" ? { access: s.access } : {}),
        });
      },
      // key:// links in a thread open as Key tabs, through the same path as links from other apps.
      "agent:open-link": (_e, url) => {
        if (typeof url !== "string" || !/^key:\/\/[a-z]+\//.test(url)) throw new Error("Unknown link");
        app.emit("open-url", { preventDefault() {} }, url);
      },
      // A window's view or selection changed: the session takes it, and the bus tells listeners.
      "agent:context": async (_e, id, revision, ctx) => {
        const session = await agent().setContext(text(id, "id"), Number(revision), ctx as AgentContext);
        context.events.live("agent.contextChanged", { sessionId: id, revision: session.contextRevision, view: (ctx as { view?: unknown } | null)?.view ?? null });
        return session;
      },
      "agent:install-help": (_e, url) => {
        if (typeof url !== "string" || !/^https:\/\/(developers\.openai\.com|docs\.anthropic\.com|agentclientprotocol\.com)\//.test(url)) throw new Error("Unknown link");
        return shell.openExternal(url);
      },
    };
    for (const [channel, handle] of Object.entries(handlers)) context.ipc.handle(channel, handle);
    return {
      async stop() {
        for (const channel of Object.keys(handlers)) context.ipc.removeHandler(channel);
        if (!parts) return;
        await parts.service.closeAll();
        await Promise.allSettled([parts.runtime.shutdown(), parts.core.shutdown()]);
        parts = undefined;
      },
    };
  },
};
export default plugin;
