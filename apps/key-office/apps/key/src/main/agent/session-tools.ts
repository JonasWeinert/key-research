// Key's tools for an agent session: org.key.api's session seam gives the session a caller of
// its own (one workspace), and the gate narrows that caller's MCP server to the current view.
import type { ApiActions, ApiSessions } from "../../shared/api-sessions";
import type { AgentCore } from "./tools";
import { AgentToolGate } from "./tools";
import type { AgentService, AgentToolsOpener } from "./service";
import type { AgentApproval } from "./protocol";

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
      wrap: (actions, clientId) => (gate = new AgentToolGate(actions, core, (id) => (id === clientId ? threadId : null), (approval, signal) =>
        service.requestApproval(threadId, approvalCard(approval), signal).then((allow) => (allow ? "allowOnce" : "deny")))) as unknown as ApiActions,
      // B2's question before a destructive call: answered by the card for the call the gate
      // is running, otherwise asked on the card.
      confirm: async (spec, params, signal) =>
        gate?.confirmed(spec, params) || service.requestApproval(threadId, approvalCard({ spec, arguments: params }), signal),
    });
  };
}
