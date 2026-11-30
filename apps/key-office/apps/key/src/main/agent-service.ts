// Agent threads for the whole app: key-agent-core keeps each thread's metadata,
// context and transcript; the runtime runs the user's agent. The service records
// what happens in a turn and tells every window.
import { randomUUID } from "node:crypto";
import type { AgentContext, AgentSession, AgentTranscriptEntry } from "./agent-protocol";
import type { AgentCore } from "./agent-tools";
import type { AgentAccess, AgentProviderId, AgentProviderStatus, AgentRuntime, AgentRuntimeEvent } from "./agent-runtime";

export type AgentThreadSummary = { id: string; title: string; provider: AgentProviderId | null; updatedAt: number | null; workspaceId: string };
export type AgentThread = { session: AgentSession; entries: AgentTranscriptEntry[]; running: boolean };
export type AgentCreate = {
  title?: string; provider: AgentProviderId; access: AgentAccess; model?: string; command?: string[];
  cwd: string; context: AgentContext & { workspaceId: string };
};
export type AgentBroadcast = (event: { threadId: string; event: AgentRuntimeEvent | { type: "thread.changed" } }) => void;

const RECORDED = new Set(["session.ready", "message.completed", "tool.started", "tool.completed", "diff", "approval.requested", "approval.resolved", "turn.completed", "session.exited"]);

export class AgentService {
  private readonly live = new Set<string>();
  private readonly starting = new Map<string, Promise<void>>();
  private readonly output = new Map<string, string>();
  constructor(
    private readonly core: AgentCore,
    private readonly runtime: Pick<AgentRuntime, "invoke">,
    private readonly broadcast: AgentBroadcast,
    private readonly now: () => number = Date.now,
  ) {}

  providers(): Promise<AgentProviderStatus[]> {
    return this.runtime.invoke("providers.detect", {});
  }

  async threads(): Promise<AgentThreadSummary[]> {
    const sessions = await this.core.invoke("sessions.list", {});
    const summaries = await Promise.all(sessions.map(async (session) => {
      const entries = await this.core.invoke("transcript.read", { sessionId: session.id });
      const setup = entries.find((entry) => entry.type === "thread");
      const last = entries.at(-1);
      return {
        id: session.id,
        title: session.title,
        provider: (setup?.provider as AgentProviderId | undefined) ?? null,
        updatedAt: typeof last?.at === "number" ? last.at : null,
        workspaceId: session.grant.workspaceId,
      };
    }));
    return summaries.sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
  }

  async thread(id: string): Promise<AgentThread> {
    const [session, entries] = await Promise.all([
      this.core.invoke("sessions.read", { sessionId: id }),
      this.core.invoke("transcript.read", { sessionId: id }),
    ]);
    return { session, entries, running: this.live.has(id) };
  }

  async create(options: AgentCreate): Promise<AgentThread> {
    const id = `t-${randomUUID()}`;
    const title = options.title?.trim() || "New thread";
    // Grants for Key's own actions come from the API client B2 creates for the session.
    await this.core.invoke("sessions.open", {
      sessionId: id, title, context: options.context,
      grant: { workspaceId: options.context.workspaceId, actions: [], allowMutations: false },
    });
    await this.append(id, [{ type: "thread", provider: options.provider, access: options.access, model: options.model ?? null, command: options.command ?? null, cwd: options.cwd }]);
    this.broadcast({ threadId: id, event: { type: "thread.changed" } });
    return this.thread(id);
  }

  setContext(id: string, expectedRevision: number, context: AgentContext): Promise<AgentSession> {
    return this.core.invoke("context.set", { sessionId: id, expectedRevision, context });
  }

  async send(id: string, text: string): Promise<{ turnId: string }> {
    const message = text.trim();
    if (!message) throw new Error("Write a message first");
    await this.ensureStarted(id);
    await this.append(id, [{ type: "user", text: message }]);
    return this.runtime.invoke("turn.send", { sessionId: id, text: message });
  }

  interrupt(id: string) {
    return this.runtime.invoke("turn.interrupt", { sessionId: id });
  }

  respond(id: string, requestId: string, decision: "allow" | "deny") {
    return this.runtime.invoke("approval.respond", { sessionId: id, requestId, decision });
  }

  async stop(id: string) {
    this.live.delete(id);
    return this.runtime.invoke("session.stop", { sessionId: id });
  }

  /** Called with every runtime event: records the durable ones, then tells the windows. */
  async onRuntimeEvent(event: AgentRuntimeEvent): Promise<void> {
    const id = event.sessionId;
    if (event.type === "session.exited") this.live.delete(id);
    if (event.type === "tool.output") this.output.set(event.itemId, ((this.output.get(event.itemId) ?? "") + event.text).slice(-64_000));
    if (RECORDED.has(event.type)) {
      const entry: AgentTranscriptEntry = { ...event };
      delete entry.sessionId;
      if (event.type === "tool.completed" && !event.output) entry.output = this.output.get(event.itemId) ?? null;
      if (event.type === "tool.completed") this.output.delete(event.itemId);
      await this.append(id, [entry]).catch(() => undefined);
    }
    this.broadcast({ threadId: id, event });
  }

  private async append(id: string, entries: AgentTranscriptEntry[]) {
    await this.core.invoke("transcript.append", { sessionId: id, entries: entries.map((entry) => ({ ...entry, at: this.now() })) });
  }

  private ensureStarted(id: string): Promise<void> {
    if (this.live.has(id)) return Promise.resolve();
    const pending = this.starting.get(id);
    if (pending) return pending;
    const start = (async () => {
      const { session, entries } = await this.thread(id);
      const setup = entries.find((entry) => entry.type === "thread");
      if (!setup) throw new Error("This thread has no agent");
      const ready = entries.findLast((entry) => entry.type === "session.ready");
      await this.runtime.invoke("session.start", {
        sessionId: id,
        provider: setup.provider as AgentProviderId,
        cwd: String(setup.cwd),
        title: session.title,
        access: setup.access as AgentAccess,
        ...(typeof setup.model === "string" ? { model: setup.model } : {}),
        ...(Array.isArray(setup.command) ? { command: setup.command as string[] } : {}),
        ...(typeof ready?.nativeId === "string" ? { resume: ready.nativeId } : {}),
      });
      this.live.add(id);
    })().finally(() => this.starting.delete(id));
    this.starting.set(id, start);
    return start;
  }
}
