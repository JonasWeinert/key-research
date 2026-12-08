// org.key.agent in main (docs/architecture/plugin-packages.md §5): starts the agent (key-agent-core
// and the runtime) on first use, runs its typed `agent.*` actions (manifest, `"target": "main"`,
// person-only) and gives each session Key's tools through org.key.api's session seam. Nothing
// runs until a window asks.
import { app, BrowserWindow, shell } from "electron";
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import type { MainPlugin, MainPluginContext } from "../../../apps/key-office/apps/key/src/main/app-plugins";
import type { ApiSessions } from "../../org.key.api/main/api-sessions";
import { AgentHost } from "./host";
import { AgentRuntime, runtimeScript } from "./runtime";
import { AgentService, type AgentCreate } from "./service";
import { toolsOpener } from "./session-tools";
import { NeverShareStore } from "./never-share";
import type { AgentContext } from "./protocol";
import { PERMISSION_KINDS, PRESETS, PermissionStore, type PermissionKind, type PermissionPreset } from "./permissions";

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
    // Settings › Agents › Never share: main reads it for every Key tool call.
    const neverShare = NeverShareStore.at(context.directory);
    const agent = () => {
      if (parts) return parts.service;
      const core = new AgentHost(app.isPackaged ? join(process.resourcesPath, "backend/key-agent-host") : join(repo, "target/backend/debug/key-agent-host"), context.directory);
      const runtime = new AgentRuntime(runtimeScript(app.isPackaged, process.resourcesPath, repo), { onEvent: (event) => void parts?.service.onRuntimeEvent(event) });
      // Thread events reach every window (the agent window too) as a live event on the bus.
      const service = new AgentService(core, runtime, (message) => context.events.emit("agent-event", message, "all"));
      service.usage = (tokens) => context.usage?.({ tokens });
      service.permissions = PermissionStore.at(context.directory);
      service.openTools = toolsOpener(() => context.service<ApiSessions>(API_SESSIONS_SEAM), core, service, () => neverShare.get());
      service.toolsBrief = () => context.service<ApiSessions>(API_SESSIONS_SEAM)?.toolsBrief;
      parts = { core, runtime, service };
      return service;
    };
    // The agent window: `#view/agent/<workspace>/<thread>`. Main lets a page window run actions in
    // the workspace its address names.
    const openWindow = (workspaceId: string, threadId: string | null) => {
      const hash = ["view", "agent", workspaceId, threadId ?? ""].map(encodeURIComponent).join("/");
      if (agentWindow && !agentWindow.isDestroyed()) {
        agentWindow.webContents.executeJavaScript(`location.hash = ${JSON.stringify(hash)}; location.reload();`).catch(() => undefined);
        agentWindow.focus();
        return;
      }
      agentWindow = context.openPage(hash, { title: "Agent", width: 1280, height: 820, minWidth: 900, minHeight: 560 });
    };
    const str = (params: Record<string, unknown>, name: string) => text(params[name], name);
    // A thread with no folder chosen works in one Key keeps for its workspace: never the
    // person's Documents, so the agent is not pointed at their files.
    const workFolder = (workspaceId: string) => {
      const folder = join(context.directory, "work", workspaceId.replace(/[^A-Za-z0-9_-]/g, "_") || "workspace");
      mkdirSync(folder, { recursive: true });
      return folder;
    };
    // The kernel decides each call and main checks its closed parameters before these run.
    context.actions({
      "agent.openWindow": async (p) => { openWindow(str(p, "workspaceId"), typeof p.threadId === "string" && p.threadId ? p.threadId : null); return {}; },
      "agent.providers": async () => agent().providers(),
      "agent.threads": async () => agent().threads(),
      "agent.thread": async (p) => agent().thread(str(p, "id")),
      "agent.create": async (p) => {
        const { workspaceId: _workspaceId, ...options } = p as unknown as AgentCreate & { workspaceId: string };
        return agent().create({ ...options, cwd: options.cwd || workFolder(options.context.workspaceId), ownSetup: (p as { ownSetup?: unknown }).ownSetup === true });
      },
      "agent.send": async (p) => agent().send(str(p, "id"), str(p, "message")),
      "agent.interrupt": async (p) => agent().interrupt(str(p, "id")),
      "agent.respond": async (p) => {
        const decisions = ["allow", "deny", "allowOnce", "allowThread", "allowWorkspace"] as const;
        const decision = decisions.find((d) => d === p.decision);
        if (!decision) throw new Error("Unknown decision");
        const keep = Array.isArray(p.keep) && p.keep.every((id) => typeof id === "string") ? (p.keep as string[]).slice(0, 1000) : undefined;
        return agent().respond(str(p, "id"), str(p, "requestId"), decision, {
          scope: p.scope === "thread" ? "thread" : p.scope === "workspace" ? "workspace" : "once",
          ...(typeof p.note === "string" ? { note: p.note } : {}),
          ...(keep ? { keep } : {}),
        });
      },
      "agent.permissions": async (p) => agent().permissionsView(typeof p.workspaceId === "string" && p.workspaceId ? p.workspaceId : null),
      "agent.setPermission": async (p) => {
        const workspaceId = str(p, "workspaceId");
        if (typeof p.preset === "string") {
          if (!(p.preset in PRESETS)) throw new Error("Unknown preset");
          return agent().setPermission(workspaceId, { preset: p.preset as PermissionPreset });
        }
        if (!PERMISSION_KINDS.includes(p.kind as PermissionKind)) throw new Error("Unknown kind of action");
        if (p.level !== "ask" && p.level !== "allow" && p.level !== "never") throw new Error("Unknown level");
        return agent().setPermission(workspaceId, { kind: p.kind as PermissionKind, level: p.level });
      },
      "agent.neverShare": async () => neverShare.get(),
      "agent.setNeverShare": async (p) => neverShare.set({ tags: p.tags, collections: p.collections }),
      "agent.revokeGrant": async (p) => agent().revokeGrant(str(p, "grantId")),
      "agent.rename": async (p) => agent().rename(str(p, "id"), str(p, "title")),
      "agent.archive": async (p) => agent().archive(str(p, "id"), p.archived === true),
      "agent.delete": async (p) => agent().delete(str(p, "id")),
      "agent.configure": async (p) => agent().configure(str(p, "id"), {
        ...(p.model === null || typeof p.model === "string" ? { model: p.model ? p.model.slice(0, 200) : null } : {}),
        ...(p.access === "ask" || p.access === "auto" || p.access === "full" ? { access: p.access } : {}),
      }),
      "agent.catalog": async (p) => {
        if (p.provider !== "codex" && p.provider !== "claude" && p.provider !== "acp") throw new Error("Unknown provider");
        const command = Array.isArray(p.command) && p.command.every((part) => typeof part === "string" && part) && p.command.length ? (p.command as string[]) : undefined;
        return agent().catalog(p.provider, app.getPath("documents"), command);
      },
      "agent.edit": async (p) => {
        const index = Number(p.index);
        if (!Number.isInteger(index) || index < 0) throw new Error("Unknown message");
        return agent().edit(str(p, "id"), index, str(p, "message"));
      },
      "agent.revertFile": async (p) => agent().revertFile(str(p, "id"), str(p, "snapshot")),
      "agent.revokeRule": async (p) => agent().revokeRule(str(p, "id"), str(p, "rule")),
      "agent.desk": async (p) => agent().desk(str(p, "id")),
      "agent.setDesk": async (p) => agent().setDesk(str(p, "id"), {
        ...(Array.isArray(p.accepted) ? { accepted: p.accepted as string[] } : {}),
        ...(Array.isArray(p.checked) ? { checked: p.checked as string[] } : {}),
        ...(p.edits && typeof p.edits === "object" && !Array.isArray(p.edits) ? { edits: p.edits as Record<string, string> } : {}),
      }),
      // key:// links in a thread open as Key tabs, through the same path as links from other
      // apps; web links open in the user's browser.
      "agent.openLink": async (p) => {
        const url = str(p, "url");
        if (url.startsWith("key://")) {
          if (!/^key:\/\/[a-z]+\//.test(url)) throw new Error("Unknown link");
          app.emit("open-url", { preventDefault() {} }, url);
          return {};
        }
        if (!/^(https?:|mailto:)/.test(url)) throw new Error("Unknown link");
        await shell.openExternal(url);
        return {};
      },
      // A window's view or selection changed: the session takes it, and the bus tells listeners.
      "agent.context": async (p) => {
        const id = str(p, "id");
        const ctx = p.context as AgentContext;
        const session = await agent().setContext(id, Number(p.revision), ctx);
        context.events.live("agent.contextChanged", { sessionId: id, revision: session.contextRevision, view: (ctx as { view?: unknown } | null)?.view ?? null });
        return session;
      },
      "agent.installHelp": async (p) => {
        const url = str(p, "url");
        if (!/^https:\/\/(developers\.openai\.com|docs\.anthropic\.com|agentclientprotocol\.com)\//.test(url)) throw new Error("Unknown link");
        await shell.openExternal(url);
        return {};
      },
    });
    return {
      async stop() {
        // Turned off: the agent window goes with its threads (they are kept, and return with it).
        if (agentWindow && !agentWindow.isDestroyed()) agentWindow.close();
        agentWindow = undefined;
        if (!parts) return;
        await parts.service.closeAll();
        await Promise.allSettled([parts.runtime.shutdown(), parts.core.shutdown()]);
        parts = undefined;
      },
    };
  },
};
export default plugin;
