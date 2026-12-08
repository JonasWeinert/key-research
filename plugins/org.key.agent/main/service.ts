// Agent threads for the whole app: key-agent-core keeps each thread's metadata,
// context and transcript; the runtime runs the user's agent. The service records
// what happens in a turn and tells every window.
import { randomUUID } from "node:crypto";
import type { AgentContext, AgentDecision, AgentSession, AgentTranscriptEntry } from "./protocol";
import { PermissionStore, permissionKind, revokeReason, type PermissionKind, type PermissionLevel, type PermissionPreset, type PermissionVia } from "./permissions";
import type { AgentCore } from "./tools";
import { keyBrief, contextBlock, contextIds } from "./brief";
import type { AgentAccess, AgentCatalog, AgentProviderId, AgentProviderStatus, AgentRuntime, AgentRuntimeEvent } from "./runtime";

/** What a thread is doing now: its turn runs, it waits on the user, or it is quiet. */
export type AgentThreadStatus = "running" | "waiting" | "idle" | "failed";
export type AgentThreadSummary = {
  id: string; title: string; provider: AgentProviderId | null; model: string | null; updatedAt: number | null; workspaceId: string;
  status: AgentThreadStatus; archived: boolean; preview: string | null;
  /** The journal actors its Key tools wrote as ("agent:<clientId>"), oldest first. */
  actors: string[];
  /** The source the thread was started on (a reader's Agent tab opens it there), if any. */
  about: string | null;
};
/** How far an approval reaches: this call, every like call in the thread, or in the workspace. */
export type AgentApprovalScope = "once" | "thread" | "workspace";
/** One call of Key's tools, for the thread's tool row (labels come from the catalogue). */
export type AgentKeyCall = {
  name: string; title: string | null; input: unknown; ok: boolean; count: number | null; itemTitle: string | null;
  error: string | null; output: string | null; startedAt: number; endedAt: number;
  /** The action changes something (a library write is journaled under the thread's actor). */
  mutates?: boolean;
  /** The items the person left out on the card, which the call did not touch. */
  skipped?: string[];
};
export type AgentThread = { session: AgentSession; entries: AgentTranscriptEntry[]; running: boolean };
/** What the person decided on the agent window's work pane, saved with the thread (a `desk`
 *  transcript entry, the newest wins): draft changes accepted, evidence rows checked, and
 *  evidence cells corrected (cell key → the person's value). */
export type AgentDeskState = { accepted: string[]; checked: string[]; edits: Record<string, string> };
const DESK_LIMIT = 5000;
const cleanDesk = (value: Partial<AgentDeskState> | null | undefined): AgentDeskState => {
  const list = (v: unknown) => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string" && x.length <= 2000))].slice(-DESK_LIMIT) : []);
  const edits: Record<string, string> = {};
  if (value?.edits && typeof value.edits === "object" && !Array.isArray(value.edits))
    for (const [k, v] of Object.entries(value.edits).slice(-DESK_LIMIT)) if (typeof v === "string" && k.length <= 2000) edits[k] = v.slice(0, 20000);
  return { accepted: list(value?.accepted), checked: list(value?.checked), edits };
};
/** The thread's desk state: its newest `desk` entry (rewinds leave it, as they leave the files). */
export const deskState = (entries: AgentTranscriptEntry[]): AgentDeskState =>
  cleanDesk(entries.findLast((entry) => entry.type === "desk") as Partial<AgentDeskState> | undefined);
export type AgentCreate = {
  title?: string; provider: AgentProviderId; access: AgentAccess; model?: string; command?: string[];
  /** Standing instructions for the thread (Key-wide and the workspace's), given to the agent
   *  with the thread's first message. */
  instructions?: string;
  cwd: string; context: AgentContext & { workspaceId: string };
  /** Start Claude Code with the person's own plugins, MCP servers and user settings. */
  ownSetup?: boolean;
};
/** Key's tools for a running session: an MCP endpoint, closed when the session ends. */
export type AgentToolsSession = { mcp: { url: string; headers: Record<string, string> }; close(): Promise<void> };
export type AgentToolsOpener = (threadId: string, workspaceId: string, title: string, folder: string | null) => Promise<AgentToolsSession | null>;
/** A question for the user on the thread's approval card; `action` and `input` name one of
 *  Key's actions, so the card can show its arguments as a preview. */
export type AgentApprovalCard = {
  title: string; detail: string | null; action?: string; input?: Record<string, unknown>; destructive?: boolean;
  /** The real items the call touches, for the card's checkboxes; `key` names the argument. */
  items?: { id: string; title: string }[]; itemsKey?: string;
  /** The works a citation call cites, by title (not choosable: a citation is one whole). */
  works?: string[];
};
/** The person's answer, with the items they kept when the card listed some. */
export type AgentApprovalAnswer = { allow: boolean; keep?: string[] };
/** Events the service adds to the runtime's: thread changes and Key's tool calls. */
export type AgentServiceEvent =
  | { type: "thread.changed" }
  | ({ type: "key.call"; sessionId: string } & AgentKeyCall)
  | { type: "approval.rule"; sessionId: string; rule: string; label: string; scope?: "thread" | "workspace" }
  | { type: "permissions.changed" };
export type AgentBroadcast = (event: { threadId: string; event: AgentRuntimeEvent | AgentServiceEvent }) => void;

const RECORDED = new Set(["tools.client", "session.ready", "turn.started", "message.completed", "tool.started", "tool.completed", "diff", "file.snapshot", "session.catalog", "approval.requested", "approval.resolved", "turn.completed", "session.exited", "key.call", "approval.rule"]);

/** The entries a thread shows: each `rewind` entry drops what came from its user message on. */
export function visibleEntries(entries: AgentTranscriptEntry[]): AgentTranscriptEntry[] {
  const visible: AgentTranscriptEntry[] = [];
  for (const entry of entries) {
    if (entry.type !== "rewind") { visible.push(entry); continue; }
    let users = 0;
    const cut = visible.findIndex((e) => e.type === "user" && users++ === Number(entry.index));
    if (cut >= 0) visible.splice(cut);
  }
  return visible;
}

/** Where edit-and-resend of the `index`-th message rewinds the provider to: the turn that
 *  message started, and the provider's marker for the end of the turn before it. */
export function rewindPoint(entries: AgentTranscriptEntry[], index: number) {
  const visible = visibleEntries(entries);
  let users = 0;
  const at = visible.findIndex((e) => e.type === "user" && users++ === index);
  if (at < 0) throw new Error("That message is not in this thread");
  const started = visible.slice(at).find((e) => e.type === "turn.started");
  const before = visible.slice(0, at).findLast((e) => e.type === "turn.completed");
  const checkpoint = typeof before?.checkpoint === "string" ? before.checkpoint : null;
  return { beforeTurnId: typeof started?.turnId === "string" ? started.turnId : null, checkpoint };
}

/** The rule "allow for this thread" records: edits, one program, or one tool. Destructive
 *  actions never get one. */
export function approvalRule(kind: string, title: string, action?: string): { rule: string; label: string } {
  if (kind === "fileChange") return { rule: "fileChange", label: "File edits" };
  if (kind === "command") {
    const program = title.trim().split(/\s+/)[0]?.split("/").pop() ?? "";
    return { rule: `command:${program}`, label: program ? `Commands starting with ${program}` : "Commands" };
  }
  return { rule: `tool:${action ?? title}`, label: title };
}

export class AgentService {
  private readonly live = new Set<string>();
  private readonly starting = new Map<string, Promise<void>>();
  private readonly output = new Map<string, string>();
  private readonly tools = new Map<string, AgentToolsSession>();
  /** Approvals Key asks itself (its tools), as opposed to the provider's own. */
  private readonly asking = new Map<string, { threadId: string; answer: (allow: boolean, keep?: string[], scope?: AgentDecision) => void }>();
  /** Questions waiting on the user, per thread, with what "allow for this thread" would allow. */
  private readonly pending = new Map<string, { threadId: string; rule: { rule: string; label: string } | null; kind: PermissionKind; title: string }>();
  /** Each thread's workspace and title, for its grants and decisions. */
  private readonly workspaces = new Map<string, string>();
  private readonly titles = new Map<string, string>();
  /** Ask / Allow / Never per kind, standing grants, revokes and recent decisions. */
  permissions: PermissionStore = new PermissionStore(null);
  /** "Allow for this thread" rules, per thread (recorded in the transcript, read back on start). */
  private readonly rules = new Map<string, Set<string>>();
  /** A note the user wrote when declining, sent to the agent once its turn ends. */
  private readonly notes = new Map<string, string[]>();
  private readonly turns = new Set<string>();
  /** A rewind the next start of a thread's agent applies (edit and resend). */
  private readonly rewinds = new Map<string, { beforeTurnId: string; checkpoint: string | null }>();
  /** The providers' own model and command lists, asked of their CLIs, for a few minutes. */
  private readonly catalogs = new Map<string, { at: number; catalog: Promise<AgentCatalog> }>();
  private readonly failed = new Set<string>();
  /** Each thread's desk write in progress (setDesk). */
  private readonly deskWrites = new Map<string, Promise<AgentDeskState>>();
  /** Opens Key's tools for a session; set by org.key.agent once org.key.api is there. */
  openTools?: AgentToolsOpener;
  /** What org.key.api says about Key's tools, for the brief; set with `openTools`. */
  toolsBrief?: () => string | null | undefined;
  /** Books a turn's tokens on the kernel's ledger (the plugin's `usage`). */
  usage?: (tokens: number) => void;
  /** The titles of library items by id, through the thread's own Key tools (set when they open). */
  private readonly titleLookups = new Map<string, (ids: string[]) => Promise<{ id: string; title: string }[]>>();
  /** Whether messages carry Key's brief and the context block (recorded provider sessions,
   *  which pin the exact text sent, turn it off). */
  briefing = true;
  /** The context each thread's agent was last told, so a message repeats it only when it changed. */
  private readonly told = new Map<string, string>();
  setTitleLookup(threadId: string, lookup: ((ids: string[]) => Promise<{ id: string; title: string }[]>) | null) {
    if (lookup) this.titleLookups.set(threadId, lookup); else this.titleLookups.delete(threadId);
  }
  constructor(
    private readonly core: AgentCore,
    private readonly runtime: Pick<AgentRuntime, "invoke">,
    private readonly broadcast: AgentBroadcast,
    private readonly now: () => number = Date.now,
  ) {}

  providers(): Promise<AgentProviderStatus[]> {
    return this.runtime.invoke("providers.detect", {});
  }

  /** The models and slash commands the provider's own tool offers (a short-lived cache). */
  catalog(provider: AgentProviderId, cwd: string, command?: string[]): Promise<AgentCatalog> {
    const key = JSON.stringify([provider, command ?? null]);
    const cached = this.catalogs.get(key);
    if (cached && this.now() - cached.at < 10 * 60_000) return cached.catalog;
    const catalog = this.runtime.invoke("providers.catalog", { provider, cwd, ...(command ? { command } : {}) });
    this.catalogs.set(key, { at: this.now(), catalog });
    catalog.catch(() => this.catalogs.delete(key));
    return catalog;
  }

  async threads(): Promise<AgentThreadSummary[]> {
    const sessions = await this.core.invoke("sessions.list", {});
    const summaries = await Promise.all(sessions.map(async (session): Promise<AgentThreadSummary> => {
      const entries = await this.core.invoke("transcript.read", { sessionId: session.id });
      const setup = entries.find((entry) => entry.type === "thread");
      const settings = entries.filter((entry) => entry.type === "settings" || entry.type === "thread.meta");
      const model = settings.findLast((entry) => "model" in entry)?.model ?? setup?.model;
      // Decisions on the desk are not new work: they leave the thread where it sorts.
      const last = entries.findLast((entry) => entry.type !== "desk");
      const user = entries.findLast((entry) => entry.type === "user");
      this.workspaces.set(session.id, session.grant.workspaceId);
      this.titles.set(session.id, session.title);
      return {
        id: session.id,
        title: session.title,
        provider: (setup?.provider as AgentProviderId | undefined) ?? null,
        model: typeof model === "string" ? model : null,
        updatedAt: typeof last?.at === "number" ? last.at : null,
        workspaceId: session.grant.workspaceId,
        status: this.status(session.id),
        archived: settings.findLast((entry) => "archived" in entry)?.archived === true,
        preview: typeof user?.text === "string" ? user.text.slice(0, 160) : null,
        actors: entries.filter((entry) => entry.type === "tools.client" && typeof entry.actor === "string").map((entry) => String(entry.actor)),
        about: (session.contextHistory[0]?.context ?? session.context).activeResourceId ?? null,
      };
    }));
    return summaries.sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
  }

  async thread(id: string): Promise<AgentThread> {
    const [session, entries] = await Promise.all([
      this.core.invoke("sessions.read", { sessionId: id }),
      this.core.invoke("transcript.read", { sessionId: id }),
    ]);
    this.workspaces.set(id, session.grant.workspaceId);
    this.titles.set(id, session.title);
    return { session, entries, running: this.live.has(id) };
  }

  private status(id: string): AgentThreadStatus {
    if ([...this.pending.values()].some((p) => p.threadId === id)) return "waiting";
    if (this.turns.has(id)) return "running";
    return this.failed.has(id) ? "failed" : "idle";
  }

  private changed(id: string) {
    this.broadcast({ threadId: id, event: { type: "thread.changed" } });
  }

  async rename(id: string, title: string): Promise<AgentSession> {
    const session = await this.core.invoke("sessions.rename", { sessionId: id, title });
    this.changed(id);
    return session;
  }

  async archive(id: string, archived: boolean) {
    await this.append(id, [{ type: "thread.meta", archived }]);
    this.changed(id);
    return { archived };
  }

  /** The thread's desk state (the agent window's work pane). */
  async desk(id: string): Promise<AgentDeskState> {
    return deskState(await this.core.invoke("transcript.read", { sessionId: id }));
  }

  /** Changes the thread's desk state: the fields given replace the saved ones. Writes to one
   *  thread run in order, so quick clicks do not lose each other. */
  setDesk(id: string, patch: Partial<AgentDeskState>): Promise<AgentDeskState> {
    const run = (this.deskWrites.get(id) ?? Promise.resolve()).catch(() => undefined).then(async () => {
      const next = cleanDesk({ ...(await this.desk(id)), ...patch });
      await this.append(id, [{ type: "desk", ...next }]);
      return next;
    });
    this.deskWrites.set(id, run);
    void run.finally(() => { if (this.deskWrites.get(id) === run) this.deskWrites.delete(id); }).catch(() => undefined);
    return run;
  }

  /** Deletes a thread for good: its agent stops first. */
  async delete(id: string) {
    if (this.live.has(id)) await this.stop(id).catch(() => undefined);
    this.turns.delete(id);
    this.failed.delete(id);
    this.rules.delete(id);
    this.notes.delete(id);
    this.rewinds.delete(id);
    this.permissions.forgetThread(id);
    await this.core.invoke("sessions.delete", { sessionId: id });
    this.changed(id);
    return { deleted: true };
  }

  /** The thread's model or permissions from now on; a running agent restarts on the next
   *  message (resuming the provider's own thread). */
  async configure(id: string, settings: { model?: string | null; access?: AgentAccess }) {
    const entry: AgentTranscriptEntry = { type: "settings" };
    if (settings.model !== undefined) entry.model = settings.model;
    if (settings.access) entry.access = settings.access;
    if (Object.keys(entry).length === 1) throw new Error("Nothing to change");
    if (this.turns.has(id)) throw new Error("Wait for the agent to finish, or stop it, before changing this");
    await this.append(id, [entry]);
    if (this.live.has(id)) {
      this.live.delete(id);
      await this.closeTools(id);
      await this.runtime.invoke("session.stop", { sessionId: id }).catch(() => undefined);
    }
    this.changed(id);
    return this.thread(id);
  }

  async create(options: AgentCreate): Promise<AgentThread> {
    const id = `t-${randomUUID()}`;
    const title = options.title?.trim() || "New thread";
    // Grants for Key's own actions come from the API client B2 creates for the session.
    await this.core.invoke("sessions.open", {
      sessionId: id, title, context: options.context,
      grant: { workspaceId: options.context.workspaceId, actions: [], allowMutations: false },
    });
    const instructions = options.instructions?.trim().slice(0, 20_000) || null;
    await this.append(id, [{ type: "thread", provider: options.provider, access: options.access, model: options.model ?? null, command: options.command ?? null, cwd: options.cwd, ...(instructions ? { instructions } : {}), ...(options.ownSetup ? { ownSetup: true } : {}) }]);
    this.workspaces.set(id, options.context.workspaceId);
    this.titles.set(id, title);
    this.broadcast({ threadId: id, event: { type: "thread.changed" } });
    return this.thread(id);
  }

  async setContext(id: string, expectedRevision: number, context: AgentContext): Promise<AgentSession> {
    const session = await this.core.invoke("context.set", { sessionId: id, expectedRevision, context });
    // A new view or selection revokes what the user was asked under the old one.
    if (session.contextRevision !== expectedRevision) this.withdraw(id);
    return session;
  }

  /** Puts a question on the thread's approval card; resolves with the user's answer. A view
   *  change, an aborted call or the session ending answers no. */
  requestApproval(threadId: string, card: AgentApprovalCard, signal?: AbortSignal): Promise<boolean> {
    return this.requestDecision(threadId, card, signal).then((answer) => answer.allow);
  }

  /** What Settings and the thread's grants answer without asking, and how. */
  private decide(threadId: string, kind: string, title: string, action: string | null | undefined, destructive: boolean) {
    const workspaceId = this.workspaces.get(threadId) ?? "";
    const permission = permissionKind(kind, action, destructive);
    const rule = destructive ? null : approvalRule(kind, title, action ?? undefined);
    const level: PermissionLevel = workspaceId ? this.permissions.level(workspaceId, permission) : "ask";
    const out = (auto: "allow" | "deny" | null, via: PermissionVia, reason: string | null = null) => ({ auto, via, rule, permission, reason, workspaceId });
    if (level === "never") return out("deny", "never");
    if (rule) {
      const grant = workspaceId ? this.permissions.match(threadId, workspaceId, rule.rule) : null;
      if (this.rules.get(threadId)?.has(rule.rule)) { if (grant?.scope === "thread") this.permissions.used(grant); return out("allow", "thread"); }
      if (grant?.scope === "workspace") { this.permissions.used(grant); return out("allow", "workspace"); }
      if (level === "allow") return out("allow", "settings");
    }
    const revoke = rule && workspaceId ? this.permissions.takeRevoke(threadId, workspaceId, rule.rule) : null;
    return out(null, "you", revoke ? revokeReason(revoke, this.now()) : null);
  }

  private remember(threadId: string, title: string, kind: PermissionKind, decision: AgentDecision, via: PermissionVia) {
    const workspaceId = this.workspaces.get(threadId);
    if (!workspaceId) return;
    this.permissions.record({ threadId, threadTitle: this.titles.get(threadId) ?? null, workspaceId, title, kind, decision, via });
    this.broadcast({ threadId: "", event: { type: "permissions.changed" } });
  }

  /** `requestApproval` with the items the person kept, when the card listed some. */
  requestDecision(threadId: string, card: AgentApprovalCard, signal?: AbortSignal): Promise<AgentApprovalAnswer> {
    if (signal?.aborted) return Promise.resolve({ allow: false });
    const requestId = `key-${randomUUID()}`;
    const decided = this.decide(threadId, "tool", card.title, card.action, card.destructive === true);
    const extra = {
      ...(card.action ? { action: card.action } : {}), ...(card.input ? { input: card.input } : {}), ...(card.destructive ? { destructive: true } : {}),
      ...(card.items?.length ? { items: card.items, itemsKey: card.itemsKey ?? null } : {}), ...(card.works?.length ? { works: card.works } : {}), permission: decided.permission, ...(decided.reason ? { reason: decided.reason } : {}),
    };
    const requested = { type: "approval.requested", sessionId: threadId, requestId, kind: "tool", title: card.title, detail: card.detail, cwd: null, ...extra } as AgentRuntimeEvent;
    // Settings or a grant answer at once; the thread still shows what ran and how it was allowed.
    if (decided.auto) {
      const allow = decided.auto === "allow";
      void this.onRuntimeEvent(requested)
        .then(() => this.onRuntimeEvent({ type: "approval.resolved", sessionId: threadId, requestId, decision: allow ? "allow" : "deny", auto: true, via: decided.via } as AgentRuntimeEvent));
      this.remember(threadId, card.title, decided.permission, allow ? "allowOnce" : "deny", decided.via);
      return Promise.resolve({ allow });
    }
    return new Promise((resolve) => {
      // The agent gave up waiting (its call stopped or timed out): nobody declined.
      const aborted = () => answer(false, undefined, undefined, "expired");
      const answer = (allow: boolean, keep?: string[], scope?: AgentDecision, via: "you" | "expired" = "you") => {
        if (!this.asking.delete(requestId)) return;
        signal?.removeEventListener("abort", aborted);
        void this.onRuntimeEvent({ type: "approval.resolved", sessionId: threadId, requestId, decision: allow ? "allow" : "deny", via, ...(scope ? { scope } : {}), ...(keep ? { keep } : {}) } as AgentRuntimeEvent);
        resolve({ allow, ...(allow && keep ? { keep } : {}) });
      };
      this.asking.set(requestId, { threadId, answer });
      signal?.addEventListener("abort", aborted, { once: true });
      void this.onRuntimeEvent(requested);
    });
  }

  /** A call of Key's tools finished: its row in the thread shows it in words. */
  noteKeyCall(threadId: string, call: AgentKeyCall) {
    void this.onRuntimeEvent({ type: "key.call", sessionId: threadId, ...call } as unknown as AgentRuntimeEvent);
  }

  private withdraw(threadId: string) {
    for (const pending of [...this.asking.values()]) if (pending.threadId === threadId) pending.answer(false);
  }

  /** `note`: the service sends it (a declined call's note), so the windows are told of it. */
  async send(id: string, text: string, options: { note?: boolean; edited?: boolean } = {}): Promise<{ turnId: string }> {
    const message = text.trim();
    if (!message) throw new Error("Write a message first");
    await this.ensureStarted(id);
    // The thread's standing instructions go to the agent ahead of its first message only.
    const { session, entries } = await this.thread(id).catch(() => ({ session: null, entries: [] as AgentTranscriptEntry[] }));
    const setup = entries.find((entry) => entry.type === "thread");
    const first = !entries.some((entry) => entry.type === "user");
    const parts: string[] = [];
    // Claude Code has the brief in its system prompt; other agents get it with the first message.
    if (this.briefing && first && setup?.provider !== "claude") parts.push(`About Key (from Key):\n${keyBrief(this.toolsBrief?.())}`);
    if (first && typeof setup?.instructions === "string" && setup.instructions) parts.push(`Standing instructions for this thread (from Key's settings):\n${setup.instructions}`);
    // What the window shows, when it changed since the agent was last told.
    const block = options.note || !this.briefing ? null : await this.describeContext(id, session?.context);
    if (block && this.told.get(id) !== block) { parts.push(block); this.told.set(id, block); }
    const prompt = parts.length ? `${parts.join("\n\n---\n\n")}\n\n---\n\n${message}` : message;
    await this.append(id, [{ type: "user", text: message, ...(options.note ? { note: true } : {}) }]);
    if (options.note || options.edited) this.broadcast({ threadId: id, event: { type: "user", sessionId: id, text: message, ...(options.note ? { note: true } : { edited: true }) } as unknown as AgentRuntimeEvent });
    this.turns.add(id);
    this.failed.delete(id);
    this.changed(id);
    try {
      return await this.runtime.invoke("turn.send", { sessionId: id, text: prompt });
    } catch (error) {
      this.turns.delete(id);
      this.changed(id);
      throw error;
    }
  }

  /** The context block for the thread's current view, with the items' titles where they can be read. */
  private async describeContext(id: string, context: AgentContext | undefined): Promise<string | null> {
    const ids = contextIds(context);
    const lookup = this.titleLookups.get(id);
    const titles = new Map<string, string>();
    if (ids.length && lookup) {
      const found = await Promise.race([lookup(ids).catch(() => []), new Promise<{ id: string; title: string }[]>((r) => setTimeout(() => r([]), 3000))]);
      for (const { id: itemId, title } of found) if (title && title !== itemId) titles.set(itemId, title);
    }
    return contextBlock(context, titles);
  }

  /** Edit and resend: the thread, and the provider's own conversation, go back to before the
   *  `index`-th message; the edited text is sent in its place. */
  async edit(id: string, index: number, text: string): Promise<{ turnId: string }> {
    const message = text.trim();
    if (!message) throw new Error("Write a message first");
    if (this.turns.has(id)) throw new Error("Wait for the agent to finish, or stop it, before editing");
    const { entries } = await this.thread(id);
    const setup = entries.find((entry) => entry.type === "thread");
    if (setup?.provider === "acp") throw new Error("This agent can't rewind its conversation");
    const point = rewindPoint(entries, index);
    const ready = entries.findLast((entry) => entry.type === "session.ready");
    if (this.live.has(id)) await this.stop(id).catch(() => undefined);
    // Only a conversation the provider has seen needs rewinding.
    if (point.beforeTurnId && typeof ready?.nativeId === "string") this.rewinds.set(id, { beforeTurnId: point.beforeTurnId, checkpoint: point.checkpoint });
    await this.append(id, [{ type: "rewind", index }]);
    this.broadcast({ threadId: id, event: { type: "rewind", sessionId: id, index } as unknown as AgentRuntimeEvent });
    try {
      return await this.send(id, message, { edited: true });
    } finally {
      this.rewinds.delete(id);
    }
  }

  /** Puts one file back as it was before the agent's change. */
  async revertFile(id: string, snapshot: string) {
    const result = await this.core.invoke("files.revert", { sessionId: id, snapshot });
    await this.append(id, [{ type: "file.reverted", snapshot, path: result.path }]);
    this.broadcast({ threadId: id, event: { type: "file.reverted", sessionId: id, snapshot, path: result.path } as unknown as AgentRuntimeEvent });
    return result;
  }

  /** Withdraws an "allow for this thread" rule: the agent asks again. */
  async revokeRule(id: string, rule: string) {
    const label = this.permissions.view(null).grants.find((g) => g.scope === "thread" && g.threadId === id && g.rule === rule)?.label ?? rule;
    this.rules.get(id)?.delete(rule);
    this.permissions.revokeThreadRule(id, rule, label, this.workspaces.get(id) ?? "");
    this.broadcast({ threadId: "", event: { type: "permissions.changed" } });
    await this.append(id, [{ type: "approval.rule.revoked", rule }]);
    this.broadcast({ threadId: id, event: { type: "approval.rule.revoked", sessionId: id, rule } as unknown as AgentRuntimeEvent });
    return { revoked: true };
  }

  interrupt(id: string) {
    return this.runtime.invoke("turn.interrupt", { sessionId: id });
  }

  /** The person's answer. `decision` is the protocol's ("allowOnce" | "allowThread" |
   *  "allowWorkspace" | "deny"); "allow" with a scope is the older form of the same. `keep`:
   *  the listed items left ticked. */
  async respond(id: string, requestId: string, decision: AgentDecision | "allow", options: { scope?: AgentApprovalScope; note?: string; keep?: string[] } = {}) {
    const scoped: AgentDecision = decision === "allow"
      ? options.scope === "thread" ? "allowThread" : options.scope === "workspace" ? "allowWorkspace" : "allowOnce"
      : decision;
    const allow = scoped !== "deny";
    const question = this.pending.get(requestId);
    if (question && question.threadId !== id) throw new Error("That approval belongs to another thread");
    if (scoped === "allowThread" && question?.rule) await this.addRule(id, question.rule, question.kind);
    if (scoped === "allowWorkspace" && question?.rule) await this.addWorkspaceGrant(id, question.rule, question.kind);
    if (question) this.remember(id, question.title, question.kind, scoped, "you");
    const note = options.note?.trim();
    if (!allow && note) this.notes.set(id, [...(this.notes.get(id) ?? []), note.slice(0, 4000)]);
    const pending = this.asking.get(requestId);
    if (pending) {
      if (pending.threadId !== id) throw new Error("That approval belongs to another thread");
      pending.answer(allow, options.keep, scoped);
      return { decision: allow ? "allow" as const : "deny" as const, scope: scoped };
    }
    if (requestId.startsWith("key-")) throw new Error("This approval is no longer pending");
    return this.runtime.invoke("approval.respond", { sessionId: id, requestId, decision: allow ? "allow" : "deny" });
  }

  private async addRule(id: string, rule: { rule: string; label: string }, kind: PermissionKind = "tools") {
    const rules = this.rules.get(id) ?? new Set<string>();
    const workspaceId = this.workspaces.get(id);
    if (workspaceId) this.permissions.grant({ scope: "thread", threadId: id, threadTitle: this.titles.get(id) ?? null, workspaceId, rule: rule.rule, label: rule.label, kind });
    if (rules.has(rule.rule)) return;
    rules.add(rule.rule);
    this.rules.set(id, rules);
    await this.onRuntimeEvent({ type: "approval.rule", sessionId: id, ...rule } as unknown as AgentRuntimeEvent);
  }

  /** "Always in the workspace": a standing grant, listed in Settings, for every thread there. */
  private async addWorkspaceGrant(id: string, rule: { rule: string; label: string }, kind: PermissionKind) {
    const workspaceId = this.workspaces.get(id);
    if (!workspaceId) return this.addRule(id, rule, kind);
    this.permissions.grant({ scope: "workspace", threadId: null, threadTitle: null, workspaceId, rule: rule.rule, label: rule.label, kind });
    await this.onRuntimeEvent({ type: "approval.rule", sessionId: id, ...rule, scope: "workspace" } as unknown as AgentRuntimeEvent);
    this.broadcast({ threadId: "", event: { type: "permissions.changed" } });
  }

  /** Settings › Agent permissions: the policy for a workspace, every grant, recent decisions. */
  permissionsView(workspaceId: string | null) {
    return this.permissions.view(workspaceId);
  }
  setPermission(workspaceId: string, change: { kind: PermissionKind; level: PermissionLevel } | { preset: PermissionPreset }) {
    if ("preset" in change) this.permissions.setPreset(workspaceId, change.preset);
    else this.permissions.setLevel(workspaceId, change.kind, change.level);
    this.broadcast({ threadId: "", event: { type: "permissions.changed" } });
    return this.permissions.view(workspaceId);
  }
  /** Revokes any grant (Settings, the thread's popover): a thread grant also leaves its thread. */
  async revokeGrant(grantId: string) {
    const grant = this.permissions.view(null).grants.find((g) => g.id === grantId);
    if (!grant) throw new Error("That permission is no longer granted");
    if (grant.scope === "thread" && grant.threadId) return this.revokeRule(grant.threadId, grant.rule);
    this.permissions.revoke(grantId);
    this.broadcast({ threadId: "", event: { type: "permissions.changed" } });
    return { revoked: true };
  }

  /** The API caller a running session's Key tools use: library writes are journaled under
   *  `agent:<clientId>`, so the thread's Changes can list and undo them. */
  async noteClient(id: string, clientId: string, workspaceId: string) {
    const entry = { type: "tools.client", clientId, actor: `agent:${clientId}`, workspaceId };
    await this.append(id, [entry]).catch(() => undefined);
    this.broadcast({ threadId: id, event: { ...entry, sessionId: id } as unknown as AgentRuntimeEvent });
  }

  async stop(id: string) {
    this.live.delete(id);
    await this.closeTools(id);
    return this.runtime.invoke("session.stop", { sessionId: id });
  }

  /** Ends every session's tools (quitting). */
  async closeAll() {
    await Promise.all([...this.tools.keys()].map((id) => this.closeTools(id)));
  }

  private async closeTools(id: string) {
    this.withdraw(id);
    const tools = this.tools.get(id);
    this.tools.delete(id);
    await tools?.close().catch(() => undefined);
  }

  /** Called with every runtime event: records the durable ones, then tells the windows. */
  async onRuntimeEvent(event: AgentRuntimeEvent): Promise<void> {
    const id = event.sessionId;
    let statusChanged = false;
    if (event.type === "session.exited") { this.live.delete(id); void this.closeTools(id); statusChanged = this.turns.delete(id); }
    if (event.type === "turn.started") { this.turns.add(id); this.failed.delete(id); statusChanged = true; }
    if (event.type === "approval.requested") {
      const card = event as AgentRuntimeEvent & { action?: string; destructive?: boolean };
      const rule = card.destructive ? null : approvalRule(event.kind, event.title, card.action);
      const kind = permissionKind(event.kind, card.action, card.destructive === true);
      // The provider's own question, already answered by a grant or Settings: answered at once.
      if (!event.requestId.startsWith("key-")) {
        const decided = this.decide(id, event.kind, event.title, card.action, card.destructive === true);
        if (decided.auto) {
          await this.record(id, event);
          this.broadcast({ threadId: id, event });
          const decision = decided.auto === "allow" ? "allow" : "deny";
          await this.runtime.invoke("approval.respond", { sessionId: id, requestId: event.requestId, decision }).catch(() => undefined);
          this.remember(id, event.title, kind, decision === "allow" ? "allowOnce" : "deny", decided.via);
          return this.onRuntimeEvent({ type: "approval.resolved", sessionId: id, requestId: event.requestId, decision, auto: true, via: decided.via } as AgentRuntimeEvent);
        }
        if (decided.reason) (event as unknown as Record<string, unknown>).reason = decided.reason;
        (event as unknown as Record<string, unknown>).permission = kind;
      }
      this.pending.set(event.requestId, { threadId: id, rule, kind, title: event.title });
      statusChanged = true;
    }
    if (event.type === "approval.resolved") statusChanged = this.pending.delete(event.requestId);
    if (event.type === "turn.completed") {
      // The tokens the provider says the turn used, on org.key.agent's account in the ledger.
      if (typeof event.tokens === "number" && event.tokens > 0) this.usage?.(event.tokens);
      this.turns.delete(id);
      for (const [requestId, p] of this.pending) if (p.threadId === id) this.pending.delete(requestId);
      if (event.status === "failed") this.failed.add(id);
      statusChanged = true;
    }
    await this.record(id, event);
    this.broadcast({ threadId: id, event });
    if (statusChanged) this.changed(id);
    // What the user told the agent when declining goes to it once the turn is over.
    if (event.type === "turn.completed" && this.notes.has(id)) {
      const notes = this.notes.get(id)!;
      this.notes.delete(id);
      void this.send(id, notes.join("\n\n"), { note: true }).catch(() => undefined);
    }
  }

  private async record(id: string, event: AgentRuntimeEvent) {
    if (event.type === "tool.output") this.output.set(event.itemId, ((this.output.get(event.itemId) ?? "") + event.text).slice(-64_000));
    if (RECORDED.has(event.type)) {
      const entry: AgentTranscriptEntry = { ...event };
      delete entry.sessionId;
      if (event.type === "tool.completed" && !event.output) entry.output = this.output.get(event.itemId) ?? null;
      if (event.type === "tool.completed") this.output.delete(event.itemId);
      await this.append(id, [entry]).catch(() => undefined);
    }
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
      const first = entries.find((entry) => entry.type === "thread");
      if (!first) throw new Error("This thread has no agent");
      // Later model and permission choices override the thread's first ones.
      const setup = entries.filter((entry) => entry.type === "settings").reduce<AgentTranscriptEntry>((all, entry) => ({ ...all, ...entry, type: "thread" }), first);
      const rules = new Set<string>();
      for (const entry of entries) {
        if (entry.type === "approval.rule") rules.add(String(entry.rule));
        if (entry.type === "approval.rule.revoked") rules.delete(String(entry.rule));
      }
      this.rules.set(id, rules);
      const ready = entries.findLast((entry) => entry.type === "session.ready");
      const rewind = this.rewinds.get(id);
      // The files' contents before the agent writes them go beside the thread, for a revert.
      const snapshots = await this.core.invoke("snapshots.directory", { sessionId: id }).then((r) => r.directory, () => null);
      // Key's tools: the session's own API caller, served to the agent over MCP.
      const tools = this.openTools ? await this.openTools(id, session.grant.workspaceId, session.title, typeof setup.cwd === "string" ? setup.cwd : null).catch(() => null) : null;
      if (tools) this.tools.set(id, tools);
      await this.runtime.invoke("session.start", {
        sessionId: id,
        provider: setup.provider as AgentProviderId,
        cwd: String(setup.cwd),
        title: session.title,
        access: setup.access as AgentAccess,
        ...(typeof setup.model === "string" ? { model: setup.model } : {}),
        ...(Array.isArray(setup.command) ? { command: setup.command as string[] } : {}),
        ...(typeof ready?.nativeId === "string" ? { resume: ready.nativeId } : {}),
        ...(rewind && typeof ready?.nativeId === "string" ? { rewind } : {}),
        ...(snapshots ? { snapshots } : {}),
        ...(tools ? { mcp: [{ name: "key", ...tools.mcp }] } : {}),
        ...(setup.provider === "claude" ? { systemPrompt: keyBrief(this.toolsBrief?.()), ...(setup.ownSetup === true ? {} : { isolated: true }) } : {}),
      }).catch(async (error) => { await this.closeTools(id); throw error; });
      this.live.add(id);
      // A new agent process has not been told the view yet.
      this.told.delete(id);
    })().finally(() => this.starting.delete(id));
    this.starting.set(id, start);
    return start;
  }
}
