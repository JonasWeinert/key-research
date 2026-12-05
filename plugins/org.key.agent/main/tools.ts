import type { ActionErrorCode } from "../../../apps/key-office/apps/key/src/shared/actions";
// The agent's tool set: Key's action catalogue, narrowed to what the session's
// current context (view, document, selection, workspace) makes relevant, with every
// call re-checked and every mutation approved once by the user.
//
// The gate has the same `list`/`run` shape as B2's ExternalActions: org.key.api's session
// seam (org.key.api main/api-sessions.ts) wraps each agent session's caller in a gate, so its MCP
// server lists and runs only what the gate allows. Selection, revisions and one-shot
// approvals are decided in key-agent-core (Rust).
import { randomUUID } from "node:crypto";
import type { AgentActionSpec, AgentApproval, AgentArgs, AgentDiscovery, AgentResults } from "./protocol";

/** Structural copy of B2's catalogue reply (shared/actions ActionReply). */
export type AgentActionReply =
  | { ok: true; result: unknown }
  | { ok: false; error: { action: string; code: ActionErrorCode; message: string } };

/** What B2's ExternalActions offers: the authenticated catalogue and dispatcher. */
export interface AgentCatalogueSource {
  list(clientId: string, workspaceId: string): Promise<AgentDiscovery>;
  run(clientId: string, workspaceId: string, name: string, input: unknown, signal?: AbortSignal): Promise<AgentActionReply>;
}

/** key-agent-core's framed commands (AgentHost.invoke). */
export interface AgentCore {
  invoke<K extends keyof AgentArgs>(command: K, args: AgentArgs[K]): Promise<AgentResults[K]>;
}

/** Shows the approval in Key's UI and resolves with the user's choice. */
export type AgentApprovalPrompt = (approval: AgentApproval, signal?: AbortSignal) => Promise<"allowOnce" | "deny" | AgentNarrowed>;
/** Allowed for fewer items than asked: the call runs with `input`, and the agent is told
 *  which were left out. */
export type AgentNarrowed = { decision: "allowOnce"; input: Record<string, unknown>; skipped: string[] };

/** The discovery fields key-agent-core reads; B2 may add others. */
const coreSpec = ({ name, title, description, kinds, mutates, destructive, params, result, contexts, target }: AgentActionSpec): AgentActionSpec =>
  ({ name, title, description, kinds, mutates, ...(destructive ? { destructive } : {}), params, result, ...(contexts ? { contexts } : {}), ...(target ? { target } : {}) });
const callKey = (name: string, input: unknown) => `${name}\u0000${JSON.stringify(input)}`;

const refuse = (action: string, code: "unknown_action" | "execution_failed", message: string): AgentActionReply => ({
  ok: false,
  error: { action, code, message },
});

export class AgentToolGate implements AgentCatalogueSource {
  /** Calls the user approved on the card, while B2 runs them. */
  private readonly approved = new Set<string>();
  constructor(
    private readonly source: AgentCatalogueSource,
    private readonly core: AgentCore,
    /** The agent session an API client belongs to; null for any other client. */
    private readonly sessionFor: (clientId: string) => string | null,
    private readonly prompt: AgentApprovalPrompt,
  ) {}

  private session(clientId: string): string {
    const sessionId = this.sessionFor(clientId);
    if (!sessionId) throw new Error("This client is not an agent session");
    return sessionId;
  }

  /** Refreshes the core's copy of the catalogue from the authenticated source. */
  private async refresh(clientId: string, workspaceId: string): Promise<AgentDiscovery> {
    const discovery = await this.source.list(clientId, workspaceId);
    await this.core.invoke("catalogue.set", { discovery: { version: discovery.version, actions: discovery.actions.map(coreSpec) } });
    return discovery;
  }

  async list(clientId: string, workspaceId: string): Promise<AgentDiscovery> {
    const sessionId = this.session(clientId);
    const discovery = await this.refresh(clientId, workspaceId);
    const visible = new Set((await this.core.invoke("tools.list", { sessionId })).map((tool) => tool.name));
    return { ...discovery, actions: discovery.actions.filter((action) => visible.has(action.name)) };
  }

  async run(clientId: string, workspaceId: string, name: string, input: unknown, signal?: AbortSignal): Promise<AgentActionReply> {
    const sessionId = this.session(clientId);
    // The kernel alone decides the workspace (the session's grant); this gate narrows to the view.
    const session = await this.core.invoke("sessions.read", { sessionId });
    const discovery = await this.refresh(clientId, workspaceId);
    const tools = await this.core.invoke("tools.list", { sessionId });
    const spec: AgentActionSpec | undefined = discovery.actions.find((action) => action.name === name);
    if (!spec || !tools.some((tool) => tool.name === name)) {
      return refuse(name, "unknown_action", "This tool is not available in the current view");
    }
    if (typeof input !== "object" || input === null || Array.isArray(input)) {
      return { ok: false, error: { action: name, code: "invalid_params", message: "Tool arguments must be an object" } };
    }
    if (!spec.mutates) return this.source.run(clientId, workspaceId, name, input, signal);

    let call = {
      sessionId,
      approvalId: randomUUID(),
      contextRevision: session.contextRevision,
      action: name,
      arguments: input as Record<string, unknown>,
    };
    const approval = await this.core.invoke("approvals.request", call);
    let answer: "allowOnce" | "deny" | AgentNarrowed;
    try {
      answer = await this.prompt(approval, signal);
    } catch {
      answer = "deny";
    }
    let decision: "allowOnce" | "deny" = typeof answer === "string" ? answer : "allowOnce";
    let skipped: string[] = [];
    if (typeof answer === "object") {
      // The person unticked some items: the core approves the narrower call instead (its
      // one-shot approval checks the exact arguments).
      await this.core.invoke("approvals.resolve", { sessionId, approvalId: call.approvalId, contextRevision: call.contextRevision, decision: "deny" }).catch(() => undefined);
      call = { ...call, approvalId: randomUUID(), arguments: answer.input };
      input = answer.input;
      skipped = answer.skipped;
      decision = await this.core.invoke("approvals.request", call).then(() => "allowOnce" as const, () => "deny" as const);
    }
    // The core refuses a decision for a revision the context has since moved past.
    const resolved = await this.core
      .invoke("approvals.resolve", { sessionId, approvalId: call.approvalId, contextRevision: call.contextRevision, decision })
      .catch((error: Error) => ({ status: "revoked" as const, error }));
    if (resolved.status !== "allowed") {
      return refuse(name, "execution_failed", resolved.status === "denied" ? "The user declined this action" : "The view changed before the action was approved");
    }
    // Consuming re-checks the revision, the exact arguments and that the tool is still offered.
    try {
      await this.core.invoke("approvals.consume", call);
    } catch (error) {
      return refuse(name, "execution_failed", (error as Error).message);
    }
    const key = callKey(name, input);
    this.approved.add(key);
    try {
      const reply = await this.source.run(clientId, workspaceId, name, input, signal);
      if (!skipped.length || !reply.ok) return reply;
      const note = `The person left these out, so they were not changed: ${skipped.join(", ")}`;
      const result = reply.result && typeof reply.result === "object" && !Array.isArray(reply.result) ? { ...(reply.result as Record<string, unknown>), keyNote: note } : { result: reply.result, keyNote: note };
      return { ok: true, result };
    } finally {
      this.approved.delete(key);
    }
  }

  /** B2 asks before a destructive call: the card already answered for the exact call the
   *  gate is running. Anything else was not approved here. */
  confirmed(spec: Pick<AgentActionSpec, "name">, params: Record<string, unknown>): boolean {
    return this.approved.has(callKey(spec.name, params));
  }
}
