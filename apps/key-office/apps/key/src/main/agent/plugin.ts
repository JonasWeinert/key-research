// org.key.agent in main (docs/architecture/plugins.md §8): starts the agent (key-agent-core and
// the runtime) on first use, serves the renderer's `agent:*` calls and gives each session Key's
// tools through org.key.api's session seam. Nothing runs until a window asks.
import { app, BrowserWindow, shell, type IpcMainInvokeEvent } from "electron";
import { join, resolve } from "node:path";
import type { MainPlugin, MainPluginContext } from "../app-plugins";
import { API_SESSIONS_SEAM, type ApiActions, type ApiSessions } from "../../shared/api-sessions";
import { AgentHost } from "./host";
import { AgentRuntime, runtimeScript } from "./runtime";
import { AgentService, type AgentCreate, type AgentToolsOpener } from "./service";
import { AgentToolGate } from "./tools";
import type { AgentApproval, AgentContext } from "./protocol";

const text = (value: unknown, name: string) => {
  if (typeof value !== "string" || !value) throw new Error(`${name} is required`);
  return value;
};
const details = (value: Record<string, unknown>) => {
  const json = JSON.stringify(value, (key, v) => (/password|token|secret|authorization/i.test(key) ? "[redacted]" : v), 2);
  return json.length > 2000 ? `${json.slice(0, 2000)}\n…` : json;
};
/** What the approval card says about one of Key's actions. */
export const approvalCard = (approval: Pick<AgentApproval, "spec" | "arguments">) => ({
  title: approval.spec.title,
  detail: [approval.spec.destructive ? "This can’t be undone." : null, approval.spec.name, Object.keys(approval.arguments).length ? details(approval.arguments) : null].filter(Boolean).join("\n"),
});

/** Key's tools for one session: a B2 caller limited to the session's workspace, narrowed by
 *  the gate to the current view, with every write asked on the thread's approval card. */
export function toolsOpener(sessions: () => ApiSessions | undefined, core: AgentHost, service: AgentService): AgentToolsOpener {
  return async (threadId, workspaceId, title) => {
    const seam = sessions();
    if (!seam) return null;
    await core.invoke("grant.set", { sessionId: threadId, grant: { workspaceId, actions: ["*"], allowMutations: true } });
    let gate: AgentToolGate | undefined;
    return seam.open({
      name: `Agent: ${title}`,
      workspaceId,
      // The gate passes B2's own specs and replies through, filtered: B2's shapes, typed structurally here.
      wrap: (actions, clientId) => (gate = new AgentToolGate(actions, core, (id) => (id === clientId ? threadId : null), (approval, signal) =>
        service.requestApproval(threadId, approvalCard(approval), signal).then((allow) => (allow ? "allowOnce" : "deny")))) as unknown as ApiActions,
      // B2's question before a destructive call: answered by the card for the call the gate
      // is running, otherwise asked on the card.
      confirm: async (spec, params, signal) =>
        gate?.confirmed(spec, params) || service.requestApproval(threadId, approvalCard({ spec, arguments: params }), signal),
    });
  };
}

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
      const service = new AgentService(core, runtime, (message) => {
        for (const window of BrowserWindow.getAllWindows()) if (!window.isDestroyed()) window.webContents.send("agent-event", message);
      });
      service.openTools = toolsOpener(() => context.service<ApiSessions>(API_SESSIONS_SEAM), core, service);
      parts = { core, runtime, service };
      return service;
    };
    const openWindow = (workspaceId: string, threadId: string | null) => {
      const hash = ["agent", workspaceId, threadId ?? ""].map(encodeURIComponent).join("/");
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
      "agent:interrupt": (_e, id) => agent().interrupt(text(id, "id")),
      "agent:respond": (_e, id, requestId, decision) => {
        if (decision !== "allow" && decision !== "deny") throw new Error("Unknown decision");
        return agent().respond(text(id, "id"), text(requestId, "requestId"), decision);
      },
      "agent:context": (_e, id, revision, ctx) => agent().setContext(text(id, "id"), Number(revision), ctx as AgentContext),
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
