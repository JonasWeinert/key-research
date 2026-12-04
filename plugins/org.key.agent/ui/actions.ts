// The agent's calls from the renderer: its typed `agent.*` actions (manifest, `"target": "main"`,
// person-only, `scope: "app"`: threads are the app's, so no call names a workspace but opening
// the agent window on one), decided by the kernel and run by main/plugin.ts. Thread events arrive on the
// window's `agent-event` channel (main emits them on the bus to every window).
import { bridge } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import type { AgentApi } from "./useAgent";

type Bridge = ReturnType<typeof bridge> & { pathForFile?(file: File): string };

/** The agent's API in a Key window. */
export function agentActions(): AgentApi | undefined {
  const key = bridge() as Bridge | undefined;
  if (!key?.action) return undefined;
  // Closed schemas: absent fields are left out rather than sent as undefined.
  const run = <T,>(name: string, params: Record<string, unknown> = {}) =>
    key.action<T>(`agent.${name}`, JSON.parse(JSON.stringify(params)), { gesture: true, priority: "interactive" });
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
    catalog: (provider, command) => run("catalog", { provider, ...(command?.length ? { command } : {}) }),
    edit: (id, index, message) => run("edit", { id, index, message }),
    revertFile: (id, snapshot) => run("revertFile", { id, snapshot }),
    revokeRule: (id, rule) => run("revokeRule", { id, rule }),
    context: (id, revision, context) => run("context", { id, revision, context }),
    installHelp: (url) => run("installHelp", { url }),
    openWindow: (workspaceId, threadId) => run("openWindow", { workspaceId, threadId }),
    onEvent: (callback) => key.on("agent-event", (message) => callback(message as Parameters<typeof callback>[0])),
    pathOf: (file) => { try { return key.pathForFile?.(file) || null; } catch { return null; } },
  };
}
