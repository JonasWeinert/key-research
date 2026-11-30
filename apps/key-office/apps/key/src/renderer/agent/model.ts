// A thread's conversation as the UI shows it, folded from its stored transcript
// and the live events of the running turn. Pure: no IPC, no React.

export type ProviderId = "codex" | "claude" | "acp";
export type Access = "ask" | "auto" | "full";
export type ToolKind = "command" | "fileChange" | "tool";
export type ProviderStatus = {
  id: ProviderId; label: string; available: boolean; path: string | null; version: string | null;
  install: { summary: string; command: string | null; url: string } | null; problem: string | null;
};
export type ThreadSummary = { id: string; title: string; provider: ProviderId | null; updatedAt: number | null; workspaceId: string };
export type Entry = { type: string; [key: string]: unknown };
export type Event = Entry & { sessionId?: string };

export type Item =
  | { kind: "user"; id: string; text: string }
  | { kind: "assistant"; id: string; text: string; streaming: boolean }
  | { kind: "reasoning"; id: string; text: string }
  | { kind: "tool"; id: string; tool: ToolKind; title: string; detail: string | null; status: "running" | "completed" | "failed" | "declined"; output: string }
  | { kind: "approval"; id: string; tool: ToolKind; title: string; detail: string | null; cwd: string | null; state: "pending" | "allow" | "deny" }
  | { kind: "notice"; id: string; tone: "error" | "info"; text: string };

export type Diff = { itemId: string; path: string; patch: string };
export type Conversation = {
  items: Item[]; diffs: Diff[]; running: boolean; provider: ProviderId | null; access: Access | null;
  model: string | null; nativeId: string | null;
};

export const EMPTY: Conversation = { items: [], diffs: [], running: false, provider: null, access: null, model: null, nativeId: null };

const str = (value: unknown) => (typeof value === "string" ? value : "");
const nullable = (value: unknown) => (typeof value === "string" ? value : null);

function upsert(items: Item[], item: Item, merge?: (old: Item) => Item): Item[] {
  const index = items.findIndex((existing) => existing.kind === item.kind && existing.id === item.id);
  if (index < 0) return [...items, item];
  const next = items.slice();
  next[index] = merge ? merge(items[index]) : item;
  return next;
}

let notices = 0;
/** Applies one transcript entry or live event. */
export function apply(state: Conversation, event: Event): Conversation {
  switch (event.type) {
    case "thread":
      return { ...state, provider: event.provider as ProviderId, access: event.access as Access, model: nullable(event.model) };
    case "session.ready":
      return { ...state, nativeId: str(event.nativeId), model: nullable(event.model) ?? state.model };
    case "user":
      return { ...state, running: true, items: [...state.items, { kind: "user", id: `u${state.items.length}`, text: str(event.text) }] };
    case "turn.started":
      return { ...state, running: true };
    case "message.delta": {
      const id = str(event.itemId);
      return { ...state, items: upsert(state.items, { kind: "assistant", id, text: str(event.text), streaming: true }, (old) => ({ ...(old as Extract<Item, { kind: "assistant" }>), text: (old as { text: string }).text + str(event.text) })) };
    }
    case "message.completed":
      return { ...state, items: upsert(state.items, { kind: "assistant", id: str(event.itemId), text: str(event.text), streaming: false }) };
    case "reasoning.delta": {
      const id = str(event.itemId);
      return { ...state, items: upsert(state.items, { kind: "reasoning", id, text: str(event.text) }, (old) => ({ ...(old as Extract<Item, { kind: "reasoning" }>), text: (old as { text: string }).text + str(event.text) })) };
    }
    case "tool.started":
      return { ...state, items: upsert(state.items, { kind: "tool", id: str(event.itemId), tool: event.kind as ToolKind, title: str(event.title), detail: nullable(event.detail), status: "running", output: "" }) };
    case "tool.output":
      return { ...state, items: upsert(state.items, { kind: "tool", id: str(event.itemId), tool: "command", title: "", detail: null, status: "running", output: str(event.text) }, (old) => ({ ...(old as Extract<Item, { kind: "tool" }>), output: ((old as { output: string }).output + str(event.text)).slice(-64_000) })) };
    case "tool.completed":
      return {
        ...state,
        items: upsert(state.items, { kind: "tool", id: str(event.itemId), tool: "tool", title: "Tool", detail: null, status: event.status as "completed", output: str(event.output) }, (old) => ({
          ...(old as Extract<Item, { kind: "tool" }>), status: event.status as "completed" | "failed" | "declined",
          output: str(event.output) || (old as { output: string }).output,
        })),
      };
    case "diff":
      return { ...state, diffs: [...state.diffs.filter((d) => !(d.itemId === event.itemId && d.path === event.path)), { itemId: str(event.itemId), path: str(event.path), patch: str(event.patch) }] };
    case "approval.requested":
      return { ...state, items: upsert(state.items, { kind: "approval", id: str(event.requestId), tool: event.kind as ToolKind, title: str(event.title), detail: nullable(event.detail), cwd: nullable(event.cwd), state: "pending" }) };
    case "approval.resolved":
      return { ...state, items: state.items.map((item) => (item.kind === "approval" && item.id === event.requestId ? { ...item, state: event.decision as "allow" | "deny" } : item)) };
    case "turn.completed": {
      const items = state.items.map((item) => (item.kind === "assistant" && item.streaming ? { ...item, streaming: false } : item.kind === "approval" && item.state === "pending" ? { ...item, state: "deny" as const } : item));
      if (event.status === "failed") items.push({ kind: "notice", id: `n${++notices}`, tone: "error", text: str(event.error) || "The agent stopped with an error." });
      if (event.status === "interrupted") items.push({ kind: "notice", id: `n${++notices}`, tone: "info", text: "Stopped." });
      return { ...state, running: false, items };
    }
    case "session.exited":
      return event.error
        ? { ...state, running: false, items: [...state.items, { kind: "notice", id: `n${++notices}`, tone: "error", text: str(event.error) }] }
        : { ...state, running: false };
    default:
      return state;
  }
}

export const fold = (entries: Entry[], running = false): Conversation => {
  const state = entries.reduce(apply, EMPTY);
  return { ...state, running: running && state.running };
};

export const pendingApprovals = (state: Conversation) => state.items.filter((item): item is Extract<Item, { kind: "approval" }> => item.kind === "approval" && item.state === "pending");

/** Command output for the terminal pane, newest command last. */
export const commandRuns = (state: Conversation) => state.items.filter((item): item is Extract<Item, { kind: "tool" }> => item.kind === "tool" && item.tool === "command");

export const PROVIDER_LABEL: Record<ProviderId, string> = { codex: "Codex", claude: "Claude Code", acp: "ACP agent" };
export const ACCESS_LABEL: Record<Access, { title: string; detail: string }> = {
  ask: { title: "Ask first", detail: "Reads freely; asks before it changes files or runs commands." },
  auto: { title: "Edit workspace", detail: "Edits files in the folder; asks before anything outside it." },
  full: { title: "Full access", detail: "Runs without asking. Use only in a folder you can restore." },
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
