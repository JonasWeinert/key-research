// Key's tools for an agent session: org.key.api's session seam gives the session a caller of
// its own (one workspace), and the gate narrows that caller's MCP server to the current view.
import type { ApiActions, ApiSessions } from "../../../../../../../plugins/org.key.api/main/api-sessions";
import type { AgentCore } from "./tools";
import { AgentToolGate } from "./tools";
import type { AgentService, AgentToolsOpener } from "./service";
import type { AgentApproval } from "./protocol";

const SECRET = /password|token|secret|authorization/i;
const details = (value: Record<string, unknown>) => {
  const json = JSON.stringify(value, (key, v) => (SECRET.test(key) ? "[redacted]" : v), 2);
  return json.length > 2000 ? `${json.slice(0, 2000)}\n…` : json;
};
/** Arguments for a card or a row: secrets redacted, and nothing larger than 2 KB. */
const redacted = (value: unknown): Record<string, unknown> => {
  const json = JSON.stringify(value ?? {}, (key, v) => (SECRET.test(key) ? "[redacted]" : v));
  return json && json.length <= 2000 && json.startsWith("{") ? JSON.parse(json) : {};
};
/** What the approval card says about one of Key's actions. */
export const approvalCard = (approval: Pick<AgentApproval, "spec" | "arguments">) => ({
  title: approval.spec.title,
  detail: [approval.spec.destructive ? "This can’t be undone." : null, approval.spec.name, Object.keys(approval.arguments).length ? details(approval.arguments) : null].filter(Boolean).join("\n"),
  // The card shows the arguments itself; the text above is for transcripts and older windows.
  action: approval.spec.name,
  input: redacted(approval.arguments),
  ...(approval.spec.destructive ? { destructive: true } : {}),
});

const LIST_KEYS = ["items", "sources", "results", "rows", "notes", "entries", "hits", "titles", "records", "collections", "files"];
/** What a reply says in a row: how many things it found, and the title of the one it read. */
export function replySummary(result: unknown): { count: number | null; itemTitle: string | null } {
  if (Array.isArray(result)) return { count: result.length, itemTitle: null };
  if (!result || typeof result !== "object") return { count: null, itemTitle: null };
  const record = result as Record<string, unknown>;
  const list = LIST_KEYS.map((key) => record[key]).find(Array.isArray) as unknown[] | undefined;
  const total = typeof record.total === "number" ? record.total : typeof record.count === "number" ? record.count : null;
  const title = typeof record.title === "string" ? record.title : typeof record.name === "string" ? record.name : null;
  return { count: total ?? list?.length ?? null, itemTitle: title };
}
const clip = (value: unknown, max: number) => {
  if (value === undefined) return null;
  const text = typeof value === "string" ? value : JSON.stringify(value, (key, v) => (SECRET.test(key) ? "[redacted]" : v), 2) ?? "";
  return text.length > max ? `${text.slice(0, max)}\n…` : text;
};

/** Reports each call of the gate to the thread, with the catalogue's title for the action. */
function reporting(gate: AgentToolGate, threadId: string, service: AgentService) {
  const titles = new Map<string, string>();
  return {
    async list(clientId: string, workspaceId: string) {
      const discovery = await gate.list(clientId, workspaceId);
      for (const action of discovery.actions) titles.set(action.name, action.title);
      return discovery;
    },
    async run(clientId: string, workspaceId: string, name: string, input: unknown, signal?: AbortSignal) {
      const startedAt = Date.now();
      const reply = await gate.run(clientId, workspaceId, name, input, signal);
      const summary = reply.ok ? replySummary(reply.result) : { count: null, itemTitle: null };
      service.noteKeyCall(threadId, {
        name, title: titles.get(name) ?? null, input: redacted(input),
        ok: reply.ok, ...summary, error: reply.ok ? null : reply.error.message,
        output: reply.ok ? clip(reply.result, 4000) : null, startedAt, endedAt: Date.now(),
      });
      return reply;
    },
  };
}

/** Key's tools for one session: a B2 caller limited to the session's workspace, narrowed by
 *  the gate to the current view, with every write asked on the thread's approval card. */
export function toolsOpener(sessions: () => ApiSessions | undefined, core: AgentCore, service: AgentService): AgentToolsOpener {
  return async (threadId, workspaceId, title, folder) => {
    const seam = sessions();
    if (!seam) return null;
    await core.invoke("grant.set", { sessionId: threadId, grant: { workspaceId, actions: ["*"], allowMutations: true } });
    let gate: AgentToolGate | undefined;
    return seam.open({
      name: title,
      workspaceId,
      // The thread's working folder, which the user chose, is the caller's only file grant.
      folder,
      // Settings › Local API › Stop ends the thread too.
      stop: async () => { await service.stop(threadId); },
      // The gate passes B2's own specs and replies through, filtered: B2's shapes, typed structurally here.
      wrap: (actions, clientId) => reporting(gate = new AgentToolGate(actions, core, (id) => (id === clientId ? threadId : null), (approval, signal) =>
        service.requestApproval(threadId, approvalCard(approval), signal).then((allow) => (allow ? "allowOnce" : "deny"))), threadId, service) as unknown as ApiActions,
      // B2's question before a destructive call: answered by the card for the call the gate
      // is running, otherwise asked on the card.
      confirm: async (spec, params, signal) =>
        gate?.confirmed(spec, params) || service.requestApproval(threadId, approvalCard({ spec, arguments: params }), signal),
    });
  };
}
