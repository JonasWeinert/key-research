// A thread's conversation as the UI shows it, folded from its stored transcript
// and the live events of the running turn. Pure: no IPC, no React.
//
// Items are immutable: an event replaces only the item it touches, so rows that did not
// change keep their identity (and their memoised render) while a turn streams.

export type ProviderId = "codex" | "claude" | "acp";
export type Access = "ask" | "auto" | "full";
export type ToolKind = "command" | "fileChange" | "tool";
export type ToolStatus = "running" | "completed" | "failed" | "declined";
export type ProviderStatus = {
  id: ProviderId; label: string; available: boolean; path: string | null; version: string | null;
  install: { summary: string; command: string | null; url: string } | null; problem: string | null;
};
export type ThreadStatus = "running" | "waiting" | "idle" | "failed";
export type ThreadSummary = {
  id: string; title: string; provider: ProviderId | null; updatedAt: number | null; workspaceId: string;
  model?: string | null; status?: ThreadStatus; archived?: boolean; preview?: string | null;
  /** The journal actors its Key tools wrote as ("agent:<clientId>"). */
  actors?: string[];
  /** The source the thread was started on, if any. */
  about?: string | null;
};
export type Entry = { type: string; [key: string]: unknown };
export type Event = Entry & { sessionId?: string };

/** One call of Key's own tools (main/session-tools.ts reports them). */
export type KeyCall = {
  name: string; title: string | null; input: Record<string, unknown>; ok: boolean; count: number | null;
  itemTitle: string | null; error: string | null; output: string | null; startedAt: number; endedAt: number;
  /** The action changes something (journaled under the thread's actor when it is the library's). */
  mutates?: boolean;
};
/** How a step was allowed: by the person, a thread or workspace grant, or Settings. */
export type Via = "you" | "thread" | "workspace" | "settings" | "never" | "expired";
/** One of the items a question lists, by its title. */
export type ApprovalListed = { id: string; title: string };

type Base = { id: string; at: number; turn: number };
export type UserItem = Base & { kind: "user"; text: string; note?: boolean };
export type AssistantItem = Base & { kind: "assistant"; text: string; streaming: boolean };
export type ReasoningItem = Base & { kind: "reasoning"; text: string; streaming: boolean };
export type ToolItem = Base & {
  kind: "tool"; tool: ToolKind; title: string; detail: string | null; status: ToolStatus; output: string;
  endedAt: number | null; call: KeyCall | null;
  /** How the user answered the question this call raised, if it raised one. */
  decision: "allow" | "deny" | "auto" | null;
  /** Who or what allowed it, when it asked. */
  via?: Via | null;
};
export type ApprovalItem = Base & {
  kind: "approval"; tool: ToolKind; title: string; detail: string | null; cwd: string | null;
  state: "pending" | "allow" | "deny"; auto: boolean;
  /** When the person answered (the time the turn waited on them). */
  resolvedAt?: number;
  action: string | null; input: Record<string, unknown> | null; destructive: boolean;
  /** The tool row this question is about, when there is one. */
  toolId: string | null;
  /** The real items it touches, for the card's checkboxes. */
  items?: ApprovalListed[] | null;
  /** The works a citation call cites, by title. */
  works?: string[] | null;
  /** Why it asks (again): a revoke of the grant that would have answered it. */
  reason?: string | null;
  /** The kind of action, as Settings lists it ("library", "notes", "files", …). */
  permission?: string | null;
  via?: Via | null;
  /** The answer's reach: "allowOnce" | "allowThread" | "allowWorkspace" | "deny". */
  scope?: string | null;
  /** The listed items the person kept. */
  keep?: string[] | null;
};
export type NoticeItem = Base & { kind: "notice"; tone: "error" | "info"; text: string };
export type RuleItem = Base & { kind: "rule"; label: string };
export type Item = UserItem | AssistantItem | ReasoningItem | ToolItem | ApprovalItem | NoticeItem | RuleItem;

export type Diff = { itemId: string; path: string; patch: string; at: number; turn: number };
/** The copy of a file kept before the agent changed it: `snapshot` names it for a revert. */
export type Snapshot = { snapshot: string; existed: boolean; reverted: boolean };
export type ModelInfo = { id: string; label: string; description: string | null; isDefault: boolean };
export type CommandInfo = { name: string; description: string | null; hint: string | null };
/** The provider's own lists, as its CLI reported them (models null: it did not list any). */
export type ProviderLists = { models: ModelInfo[] | null; commands: CommandInfo[] };
/** An "allow for this thread" rule in force. */
export type Rule = { rule: string; label: string };
/** The API caller a session's Key tools ran as: its library writes are journaled as `actor`. */
export type Actor = { actor: string; workspaceId: string };
export type Conversation = {
  items: Item[]; diffs: Diff[]; running: boolean; provider: ProviderId | null; access: Access | null;
  model: string | null; nativeId: string | null; turn: number;
  /** When the running turn started (for its elapsed time). */
  turnStartedAt: number | null;
  /** Kept copies by `snapshotKey(itemId, path)`. */
  snapshots: Record<string, Snapshot>;
  rules: Rule[];
  lists: ProviderLists | null;
  /** The thread's journal actors, oldest first (one per start of its agent). */
  actors?: Actor[];
  /** When each finished turn ended, by turn number (for its "Worked for"). */
  turnEnds?: Record<number, number>;
};

export const EMPTY: Conversation = { items: [], diffs: [], running: false, provider: null, access: null, model: null, nativeId: null, turn: 0, turnStartedAt: null, snapshots: {}, rules: [], lists: null, actors: [] };

/** Paths compare by their file name: the runtime reports absolute paths, Codex relative ones. */
export const snapshotKey = (itemId: string, path: string) => `${itemId}\u0000${path.replace(/^.*\//, "")}`;
export const snapshotFor = (state: Conversation, diff: { itemId: string; path: string }) => state.snapshots[snapshotKey(diff.itemId, diff.path)] ?? null;

const str = (value: unknown) => (typeof value === "string" ? value : "");
const nullable = (value: unknown) => (typeof value === "string" ? value : null);
const MAX_OUTPUT = 64_000;

/** The index of the newest item of `kind` with `id`: events are about recent items, so search from the end. */
function find(items: Item[], kind: Item["kind"], id: string): number {
  for (let i = items.length - 1; i >= 0; i--) if (items[i].kind === kind && items[i].id === id) return i;
  return -1;
}
function replace(items: Item[], index: number, item: Item): Item[] {
  const next = items.slice();
  next[index] = item;
  return next;
}
function upsert<T extends Item>(items: Item[], fresh: T, merge: (old: T) => T): Item[] {
  const index = find(items, fresh.kind, fresh.id);
  return index < 0 ? [...items, fresh] : replace(items, index, merge(items[index] as T));
}

/** Tool names compare without their server prefix and separators: `mcp__key__library_search`,
 *  `key.library_search` and `library.search` are one action. */
export const toolKey = (name: string) => name.replace(/^mcp__[^_]+__/, "").replace(/^key[._]/, "").replace(/[._-]/g, "").toLowerCase();

let counter = 0;
const nextId = (prefix: string) => `${prefix}${++counter}`;

/** Applies one transcript entry or live event. `now` is the event's time when it has none. */
export function apply(state: Conversation, event: Event, now = Date.now()): Conversation {
  const at = typeof event.at === "number" ? event.at : now;
  const turn = state.turn;
  switch (event.type) {
    case "thread":
      return { ...state, provider: event.provider as ProviderId, access: event.access as Access, model: nullable(event.model) };
    case "settings":
      return {
        ...state,
        ...("model" in event ? { model: nullable(event.model) } : {}),
        ...(event.access ? { access: event.access as Access } : {}),
      };
    case "session.ready":
      return { ...state, nativeId: str(event.nativeId), model: nullable(event.model) ?? state.model };
    case "user": {
      const next = turn + 1;
      return {
        ...state, running: true, turn: next, turnStartedAt: at,
        items: [...state.items, { kind: "user", id: nextId("u"), at, turn: next, text: str(event.text), ...(event.note ? { note: true } : {}) }],
      };
    }
    case "turn.started":
      return { ...state, running: true, turnStartedAt: state.turnStartedAt ?? at };
    case "message.delta": {
      const text = str(event.text);
      return {
        ...state,
        items: upsert<AssistantItem>(settle(state.items), { kind: "assistant", id: str(event.itemId), at, turn, text, streaming: true }, (old) => ({ ...old, text: old.text + text })),
      };
    }
    case "message.completed":
      return {
        ...state,
        items: upsert<AssistantItem>(state.items, { kind: "assistant", id: str(event.itemId), at, turn, text: str(event.text), streaming: false },
          (old) => ({ ...old, text: str(event.text) || old.text, streaming: false })),
      };
    case "reasoning.delta": {
      const text = str(event.text);
      return {
        ...state,
        items: upsert<ReasoningItem>(state.items, { kind: "reasoning", id: str(event.itemId), at, turn, text, streaming: true }, (old) => ({ ...old, text: old.text + text })),
      };
    }
    case "tool.started": {
      const fresh: ToolItem = {
        kind: "tool", id: str(event.itemId), at, turn, tool: event.kind as ToolKind, title: str(event.title), detail: nullable(event.detail),
        status: "running", output: "", endedAt: null, call: null, decision: null,
      };
      let items = upsert<ToolItem>(settle(state.items), fresh, (old) => ({ ...old, tool: fresh.tool, title: fresh.title || old.title, detail: fresh.detail ?? old.detail }));
      // A question asked before its call started belongs to it.
      const asked = findQuestion(items, fresh.tool, fresh.title, turn);
      if (asked >= 0) {
        const approval = items[asked] as ApprovalItem;
        items = replace(items, asked, { ...approval, toolId: fresh.id });
        if (approval.state !== "pending") items = setDecision(items, fresh.id, approval.auto ? "auto" : approval.state, approval.via ?? null);
      }
      return { ...state, items };
    }
    case "tool.output": {
      const text = str(event.text);
      return {
        ...state,
        items: upsert<ToolItem>(state.items, {
          kind: "tool", id: str(event.itemId), at, turn, tool: "command", title: "", detail: null, status: "running", output: text, endedAt: null, call: null, decision: null,
        }, (old) => ({ ...old, output: (old.output + text).slice(-MAX_OUTPUT) })),
      };
    }
    case "tool.completed": {
      const status = (event.status as ToolStatus) ?? "completed";
      return {
        ...state,
        items: upsert<ToolItem>(state.items, {
          kind: "tool", id: str(event.itemId), at, turn, tool: "tool", title: "Tool", detail: null, status, output: str(event.output), endedAt: at, call: null, decision: null,
        }, (old) => ({ ...old, status, output: str(event.output) || old.output, endedAt: at })),
      };
    }
    case "key.call": {
      const call: KeyCall = {
        name: str(event.name), title: nullable(event.title), input: (event.input as Record<string, unknown>) ?? {}, ok: event.ok !== false,
        count: typeof event.count === "number" ? event.count : null, itemTitle: nullable(event.itemTitle), error: nullable(event.error),
        output: nullable(event.output), startedAt: typeof event.startedAt === "number" ? event.startedAt : at, endedAt: typeof event.endedAt === "number" ? event.endedAt : at,
        ...(event.mutates === true ? { mutates: true } : {}),
      };
      // The provider's row for this call: the oldest in the turn for this tool with no call yet.
      const key = toolKey(call.name);
      const index = state.items.findIndex((item) => item.kind === "tool" && item.turn === turn && !item.call && item.tool === "tool" && toolKey(item.title) === key);
      if (index >= 0) return { ...state, items: replace(state.items, index, { ...(state.items[index] as ToolItem), call }) };
      return {
        ...state,
        items: [...state.items, {
          kind: "tool", id: nextId("k"), at: call.startedAt, turn, tool: "tool", title: call.name, detail: null,
          status: call.ok ? "completed" : "failed", output: call.output ?? call.error ?? "", endedAt: call.endedAt, call, decision: null,
        }],
      };
    }
    case "diff": {
      const diff = { itemId: str(event.itemId), path: str(event.path), patch: str(event.patch), at, turn };
      return { ...state, diffs: [...state.diffs.filter((d) => !(d.itemId === diff.itemId && d.path === diff.path)), diff] };
    }
    case "approval.requested": {
      const id = str(event.requestId);
      if (find(state.items, "approval", id) >= 0) return state;
      const tool = event.kind as ToolKind;
      const title = str(event.title);
      const row = findTool(state.items, tool, title, turn);
      const approval: ApprovalItem = {
        kind: "approval", id, at, turn, tool, title, detail: nullable(event.detail), cwd: nullable(event.cwd), state: "pending", auto: false,
        action: nullable(event.action), input: (event.input as Record<string, unknown>) ?? null, destructive: event.destructive === true,
        toolId: row >= 0 ? state.items[row].id : null,
        items: Array.isArray(event.items) ? (event.items as ApprovalListed[]) : null,
        works: Array.isArray(event.works) ? (event.works as string[]) : null,
        reason: nullable(event.reason), permission: nullable(event.permission),
      };
      return { ...state, items: [...state.items, approval] };
    }
    case "approval.resolved": {
      const index = find(state.items, "approval", str(event.requestId));
      if (index < 0) return state;
      const approval = state.items[index] as ApprovalItem;
      const decision = event.decision === "allow" ? "allow" : "deny";
      const via = (nullable(event.via) ?? (event.auto === true ? "thread" : "you")) as Via;
      let items = replace(state.items, index, {
        ...approval, state: decision, auto: event.auto === true, via, scope: nullable(event.scope), resolvedAt: at,
        keep: Array.isArray(event.keep) ? (event.keep as string[]) : null,
      });
      if (approval.toolId) items = setDecision(items, approval.toolId, event.auto === true ? "auto" : decision, via);
      return { ...state, items };
    }
    case "tools.client": {
      const actor = { actor: str(event.actor), workspaceId: str(event.workspaceId) };
      if (!actor.actor || (state.actors ?? []).some((a) => a.actor === actor.actor)) return state;
      return { ...state, actors: [...(state.actors ?? []), actor] };
    }
    case "approval.rule": {
      const rule = { rule: str(event.rule) || str(event.label), label: str(event.label) };
      // "Always in the workspace" is the workspace's (Settings), not a rule of this thread.
      if (event.scope === "workspace") return { ...state, items: [...state.items, { kind: "rule", id: nextId("r"), at, turn, label: `${rule.label} (always in this workspace)` }] };
      return {
        ...state, rules: [...state.rules.filter((r) => r.rule !== rule.rule), rule],
        items: [...state.items, { kind: "rule", id: nextId("r"), at, turn, label: rule.label }],
      };
    }
    case "approval.rule.revoked": {
      const gone = state.rules.find((r) => r.rule === str(event.rule));
      return {
        ...state, rules: state.rules.filter((r) => r.rule !== str(event.rule)),
        items: gone ? [...state.items, { kind: "notice", id: nextId("n"), at, turn, tone: "info", text: `Asks again: ${gone.label}` }] : state.items,
      };
    }
    case "file.snapshot":
      return { ...state, snapshots: { ...state.snapshots, [snapshotKey(str(event.itemId), str(event.path))]: { snapshot: str(event.snapshot), existed: event.existed !== false, reverted: false } } };
    case "file.reverted": {
      const snapshots = Object.fromEntries(Object.entries(state.snapshots).map(([key, value]) => [key, value.snapshot === event.snapshot ? { ...value, reverted: true } : value]));
      return { ...state, snapshots };
    }
    case "session.catalog":
      return {
        ...state,
        lists: {
          models: Array.isArray(event.models) && event.models.length ? (event.models as ModelInfo[]) : (state.lists?.models ?? null),
          commands: Array.isArray(event.commands) && event.commands.length ? (event.commands as CommandInfo[]) : (state.lists?.commands ?? []),
        },
      };
    case "rewind": {
      // Edit and resend: everything from the edited message on is gone, in Key and the agent.
      let users = 0;
      const cut = state.items.findIndex((item) => item.kind === "user" && users++ === Number(event.index));
      if (cut < 0) return state;
      const from = state.items[cut].turn;
      return { ...state, items: state.items.slice(0, cut), diffs: state.diffs.filter((d) => d.turn < from), turn: from - 1, running: false, turnStartedAt: null };
    }
    case "turn.completed": {
      const items = state.items.map((item) => {
        if ((item.kind === "assistant" || item.kind === "reasoning") && item.streaming) return { ...item, streaming: false };
        if (item.kind === "approval" && item.state === "pending") return { ...item, state: "deny" as const };
        if (item.kind === "tool" && item.status === "running") return { ...item, status: (event.status === "interrupted" ? "declined" : "completed") as ToolStatus, endedAt: at };
        return item;
      });
      if (event.status === "failed") items.push({ kind: "notice", id: nextId("n"), at, turn, tone: "error", text: str(event.error) || "The agent stopped with an error." });
      if (event.status === "interrupted") items.push({ kind: "notice", id: nextId("n"), at, turn, tone: "info", text: "Stopped" });
      return { ...state, running: false, turnStartedAt: null, items, turnEnds: { ...state.turnEnds, [turn]: at } };
    }
    case "session.exited":
      return event.error
        ? { ...state, running: false, turnStartedAt: null, items: [...state.items, { kind: "notice", id: nextId("n"), at, turn, tone: "error", text: str(event.error) }] }
        : { ...state, running: false, turnStartedAt: null };
    default:
      return state;
  }
}

/** Thinking that something else followed is done thinking. */
function settle(items: Item[]): Item[] {
  const last = items.findLastIndex((item) => item.kind === "reasoning");
  if (last < 0 || !(items[last] as ReasoningItem).streaming) return items;
  return replace(items, last, { ...(items[last] as ReasoningItem), streaming: false });
}

function findTool(items: Item[], tool: ToolKind, title: string, turn: number): number {
  for (let i = items.length - 1; i >= 0 && items[i].turn === turn; i--) {
    const item = items[i];
    if (item.kind === "tool" && item.status === "running" && item.decision === null && (item.title === title || (tool !== "command" && item.tool === tool && toolKey(item.title) === toolKey(title)))) return i;
  }
  return -1;
}
function findQuestion(items: Item[], tool: ToolKind, title: string, turn: number): number {
  for (let i = items.length - 1; i >= 0 && items[i].turn === turn; i--) {
    const item = items[i];
    if (item.kind === "approval" && !item.toolId && item.tool === tool && (item.title === title || toolKey(item.title) === toolKey(title))) return i;
  }
  return -1;
}
function setDecision(items: Item[], toolId: string, decision: ToolItem["decision"], via: Via | null = null): Item[] {
  const index = find(items, "tool", toolId);
  return index < 0 ? items : replace(items, index, { ...(items[index] as ToolItem), decision, via });
}

/** Applies several events at once (a frame's worth while streaming). */
export const applyAll = (state: Conversation, events: Event[], now = Date.now()) => events.reduce((s, e) => apply(s, e, now), state);

export const fold = (entries: Entry[], running = false): Conversation => {
  const state = applyAll(EMPTY, entries);
  return { ...state, running: running && state.running, turnStartedAt: running && state.running ? state.turnStartedAt : null };
};

export const pendingApprovals = (state: Conversation) => state.items.filter((item): item is ApprovalItem => item.kind === "approval" && item.state === "pending");

/** Command output for the terminal pane, newest command last. */
export const commandRuns = (state: Conversation) => state.items.filter((item): item is ToolItem => item.kind === "tool" && item.tool === "command");

/** The newest user message, which the user can edit and send again. */
export const lastUser = (state: Conversation) => state.items.findLast((item): item is UserItem => item.kind === "user") ?? null;

/** A user message's place among the thread's messages (what edit-and-resend names). */
export const userIndex = (state: Conversation, id: string) => state.items.filter((item) => item.kind === "user").findIndex((item) => item.id === id);

export const PROVIDER_LABEL: Record<ProviderId, string> = { codex: "Codex", claude: "Claude Code", acp: "ACP agent" };
export const ACCESS_LABEL: Record<Access, { title: string; short: string; detail: string }> = {
  ask: { title: "Ask first", short: "Ask first", detail: "Reads freely; asks before it changes files, runs commands or changes your library." },
  auto: { title: "Edit its folder", short: "Edits folder", detail: "Edits files in the thread’s folder without asking; asks before anything else." },
  full: { title: "Full access", short: "Full access", detail: "Runs commands and edits without asking. Changes to your library still ask." },
};

export function relativeTime(at: number | null, now = Date.now()): string {
  if (!at) return "";
  const minutes = Math.round((now - at) / 60_000);
  if (minutes < 1) return "Now";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h`;
  return new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** "0.4 s", "12 s", "3 min 4 s". */
export function duration(ms: number): string {
  if (ms < 1000) return `${Math.max(0.1, Math.round(ms / 100) / 10)} s`;
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  return s % 60 ? `${m} min ${s % 60} s` : `${m} min`;
}

/** Threads by recency: Today, Yesterday, Previous 7 days, Previous 30 days, then by month. */
export function recencyGroups<T extends { updatedAt: number | null }>(threads: T[], now = Date.now()): { label: string; threads: T[] }[] {
  const day = new Date(now);
  day.setHours(0, 0, 0, 0);
  const today = day.getTime();
  const groups = new Map<string, T[]>();
  for (const thread of threads) {
    const at = thread.updatedAt ?? 0;
    const label = at >= today ? "Today" : at >= today - 86_400_000 ? "Yesterday" : at >= today - 7 * 86_400_000 ? "Previous 7 days"
      : at >= today - 30 * 86_400_000 ? "Previous 30 days" : at ? new Date(at).toLocaleDateString(undefined, { month: "long", year: "numeric" }) : "Older";
    groups.set(label, [...(groups.get(label) ?? []), thread]);
  }
  return [...groups].map(([label, list]) => ({ label, threads: list }));
}
