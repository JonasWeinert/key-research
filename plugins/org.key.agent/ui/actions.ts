// The agent's calls from the renderer: its typed `agent.*` actions (manifest, `"target": "main"`,
// person-only), decided by the kernel and run by main/plugin.ts. Thread events arrive on the
// window's `agent-event` channel (main emits them on the bus to every window).
import { bridge } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import type { AgentApi } from "./useAgent";

type Bridge = ReturnType<typeof bridge> & { pathForFile?(file: File): string };

/** The agent's API in one workspace's window: every call names that workspace. */
export function agentActions(workspaceId: string): AgentApi | undefined {
  const key = bridge() as Bridge | undefined;
  if (!key?.action || !workspaceId) return undefined;
  // Closed schemas: absent fields are left out rather than sent as undefined.
  const run = <T,>(name: string, params: Record<string, unknown> = {}) =>
    key.action<T>(`agent.${name}`, JSON.parse(JSON.stringify({ workspaceId, ...params })), { gesture: true, priority: "interactive" });
  return {
    providers: () => run("providers"),
    threads: () => run("threads"),
    thread: (id) => run("thread", { id }),
    create: (options) => run("create", { ...options }),
    send: (id, message) => run("send", { id, message }),
    interrupt: (id) => run("interrupt", { id }),
    respond: (id, requestId, decision, options) => run("respond", { id, requestId, decision, ...(options?.scope ? { scope: options.scope } : {}), ...(typeof options?.note === "string" ? { note: options.note } : {}) }),
    rename: (id, title) => run("rename", { id, title }),
    archive: (id, archived) => run("archive", { id, archived }),
    remove: (id) => run("delete", { id }),
    configure: (id, settings) => run("configure", { id, ...settings }),
    openLink: (url) => run("openLink", { url }),
    context: (id, revision, context) => run("context", { id, revision, context }),
    installHelp: (url) => run("installHelp", { url }),
    openWindow: (_workspace, threadId) => run("openWindow", { threadId }),
    onEvent: (callback) => key.on("agent-event", (message) => callback(message as Parameters<typeof callback>[0])),
    pathOf: (file) => { try { return key.pathForFile?.(file) || null; } catch { return null; } },
  };
}
