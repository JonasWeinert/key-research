import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { agentActions } from "./actions";
import { applyAll, EMPTY, fold, lastUser, type Access, type CommandInfo, type Conversation, type Entry, type Event, type ModelInfo, type ProviderId, type ProviderStatus, type ThreadSummary } from "./model";
import type { ListsByProvider } from "./models";

/** The person's answer: the protocol's decisions, or "allow" with a scope (the older form). */
export type AgentDecision = "allowOnce" | "allowThread" | "allowWorkspace" | "deny";
export type RespondOptions = { scope?: "once" | "thread" | "workspace"; note?: string; keep?: string[] };
export type PermissionKind = "library" | "notes" | "files" | "commands" | "tools" | "permanent";
export type PermissionLevel = "ask" | "allow" | "never";
export type PermissionPreset = "careful" | "balanced" | "trusting";
export type PermissionGrant = {
  id: string; scope: "thread" | "workspace"; threadId: string | null; threadTitle: string | null; workspaceId: string;
  rule: string; label: string; kind: PermissionKind; grantedAt: number; lastUsedAt: number | null; uses: number;
};
export type PermissionDecision = {
  at: number; threadId: string; threadTitle: string | null; workspaceId: string; title: string; kind: PermissionKind;
  decision: AgentDecision; via: "you" | "thread" | "workspace" | "settings" | "never";
};
export type PermissionView = { policy: Record<PermissionKind, PermissionLevel>; preset: PermissionPreset | null; grants: PermissionGrant[]; decisions: PermissionDecision[] };
/** One library change in the journal (the kernel's JournalEntry). */
export type JournalEntry = { seq: number; kind: string; label: string; count: number; createdAt: number; ids: string[]; undone: boolean; actor: string | null };

/** The context the agent sees: what the window shows. Sent with each new thread and on change. */
export type AgentViewContext = {
  workspaceId: string; view: string; documentKind: string | null; activeResourceId: string | null;
  selection: { resourceIds: string[]; text: string | null } | null;
  /** The open document's or file's name, for its chip only (not sent to the agent's session). */
  title?: string | null;
};
/** What the window shows, in words, for the composer's context chips (not sent to main). */
export type ContextLabels = { view: string | null; selection: string | null };

/** Something the user attached to a message: a Key item or a file. */
export type Attachment = { id: string; kind: "item" | "file"; title: string; href: string; icon?: string };

/** The agent as the renderer reaches it (actions.ts). */
export interface AgentApi {
  providers(): Promise<ProviderStatus[]>;
  threads(): Promise<ThreadSummary[]>;
  thread(id: string): Promise<{ session: { id: string; title: string; contextRevision: number }; entries: Entry[]; running: boolean }>;
  create(options: { title?: string; provider: ProviderId; access: Access; model?: string; command?: string[]; cwd?: string; context: AgentViewContext }): Promise<{ session: { id: string } }>;
  send(id: string, message: string): Promise<unknown>;
  interrupt(id: string): Promise<unknown>;
  respond(id: string, requestId: string, decision: AgentDecision | "allow", options?: RespondOptions): Promise<unknown>;
  permissions?(workspaceId: string | null): Promise<PermissionView>;
  setPermission?(workspaceId: string, change: { kind: PermissionKind; level: PermissionLevel } | { preset: PermissionPreset }): Promise<PermissionView>;
  revokeGrant?(grantId: string): Promise<unknown>;
  /** One of the library's actions, as the person (history.list, history.undoEntry, …). */
  library?<T = unknown>(name: string, params: Record<string, unknown>): Promise<T>;
  context(id: string, revision: number, context: AgentViewContext): Promise<{ contextRevision: number }>;
  installHelp(url: string): Promise<unknown>;
  openWindow(workspaceId: string, threadId: string | null): Promise<unknown>;
  onEvent(callback: (message: { threadId: string; event: Event }) => void): () => void;
  rename?(id: string, title: string): Promise<unknown>;
  archive?(id: string, archived: boolean): Promise<unknown>;
  remove?(id: string): Promise<unknown>;
  configure?(id: string, settings: { model?: string | null; access?: Access }): Promise<unknown>;
  openLink?(url: string): Promise<unknown>;
  pathOf?(file: File): string | null;
  /** The models and slash commands the agent's own tool offers. */
  catalog?(provider: ProviderId, command?: string[]): Promise<{ models: ModelInfo[]; commands: CommandInfo[]; rewind: boolean }>;
  /** Edit and resend: rewinds the thread (and the agent's conversation) to before message `index`. */
  edit?(id: string, index: number, message: string): Promise<unknown>;
  revertFile?(id: string, snapshot: string): Promise<unknown>;
  revokeRule?(id: string, rule: string): Promise<unknown>;
  /** The thread's desk state (the agent window's work pane), saved with the thread. */
  desk?(id: string): Promise<DeskState>;
  /** Saves fields of the thread's desk state; the ones given replace the saved ones. */
  setDesk?(id: string, patch: Partial<DeskState>): Promise<DeskState>;
}
/** What the person decided on the work pane: draft changes accepted, evidence rows checked,
 *  evidence cells corrected (cell key → value). */
export type DeskState = { accepted: string[]; checked: string[]; edits: Record<string, string> };

/** A thread's name from its first message: the request itself, without greetings, attachments
 *  or a trailing question mark, cut at a word near 60 characters. */
export function threadTitle(text: string): string {
  let words = text.split(/\n\nAttached:\n/)[0].replace(/\s+/g, " ").trim();
  words = words.replace(/^(hi|hey|hello|please|can you|could you|would you|i want you to|i'd like you to)[,!.]?\s+/i, "").replace(/^(please)\s+/i, "");
  const sentence = /^(.{12,}?[.?!])(\s|$)/.exec(words)?.[1] ?? words;
  let title = sentence.replace(/[.?!]+$/, "").trim();
  if (title.length > 60) title = `${title.slice(0, 60).replace(/\s+\S*$/, "")}…`;
  title = title.charAt(0).toUpperCase() + title.slice(1);
  return title || "New thread";
}

const ACCESS_KEY = "key.agent.access";
const PROVIDER_KEY = "key.agent.provider";
const MODEL_KEY = (provider: ProviderId) => `key.agent.model.${provider}`;
const read = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };
const write = (key: string, value: string | null) => { try { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); } catch { /* private mode */ } };

/** The permissions new threads start with (Settings › Agent). */
export function defaultAccess(): Access {
  const value = read(ACCESS_KEY);
  return value === "auto" || value === "full" ? value : "ask";
}
export const setDefaultAccess = (access: Access) => write(ACCESS_KEY, access);
/** The agent and model the user last chose for a new thread. */
export const defaultProvider = (): ProviderId | null => { const v = read(PROVIDER_KEY); return v === "codex" || v === "claude" || v === "acp" ? v : null; };
export const defaultModel = (provider: ProviderId): string | null => read(MODEL_KEY(provider));
export const rememberChoice = (provider: ProviderId, model: string | null) => { write(PROVIDER_KEY, provider); write(MODEL_KEY(provider), model); };

/** The agent's API for a Key window: its typed actions (actions.ts). Specimens and component
 *  tests stand in a fake as window.keyAgent. */
export const agentApi = (): AgentApi | undefined => (window as unknown as { keyAgent?: AgentApi }).keyAgent ?? agentActions();

const lastThreadKey = (workspaceId: string) => `key.agent.thread.${workspaceId}`;
const clean = (e: Error) => e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "");

/** Live events are applied once per animation frame, however many arrive: a streaming answer
 *  re-renders at most at the display's rate, never once per token. */
function useFrameBatch(apply: (events: Event[]) => void) {
  const queue = useRef<Event[]>([]);
  const frame = useRef(0);
  const applyRef = useRef(apply);
  applyRef.current = apply;
  const flush = useCallback(() => {
    frame.current = 0;
    const events = queue.current;
    queue.current = [];
    if (events.length) applyRef.current(events);
  }, []);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  return useCallback((event: Event) => {
    queue.current.push(event);
    if (!frame.current) frame.current = typeof requestAnimationFrame === "function" ? requestAnimationFrame(flush) : (setTimeout(flush, 16) as unknown as number);
  }, [flush]);
}

/** `remember`: reopen the workspace's last thread (the sidebar, which comes and goes). */
export function useAgent(api: AgentApi, context: AgentViewContext, options: { remember?: boolean } = {}) {
  const [providers, setProviders] = useState<ProviderStatus[] | null>(null);
  const [threads, setThreads] = useState<ThreadSummary[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [conversation, setConversation] = useState<Conversation>(EMPTY);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const revision = useRef(0);

  // What agents may do here, and every standing grant: the thread header's "N allowed".
  const [permissions, setPermissions] = useState<PermissionView | null>(null);
  const refreshPermissions = useCallback(() => {
    if (!api.permissions) return Promise.resolve();
    return api.permissions(context.workspaceId).then(setPermissions, () => undefined);
  }, [api, context.workspaceId]);
  useEffect(() => { void refreshPermissions(); }, [refreshPermissions]);
  useEffect(() => api.onEvent(({ event }) => {
    if (event.type === "permissions.changed" || event.type === "approval.rule" || event.type === "approval.rule.revoked") void refreshPermissions();
  }), [api, refreshPermissions]);

  const refreshThreads = useCallback(() => api.threads().then(setThreads, (e: Error) => setError(clean(e))), [api]);
  const checkProviders = useCallback(() => api.providers().then(setProviders, (e: Error) => setError(clean(e))), [api]);
  useEffect(() => {
    void checkProviders();
    void refreshThreads();
  }, [checkProviders, refreshThreads]);

  // The installed agents' own model and command lists (main keeps them a few minutes). A
  // tool that cannot list them leaves the built-in defaults.
  const [catalogs, setCatalogs] = useState<ListsByProvider>({});
  const [rewinds, setRewinds] = useState<Partial<Record<ProviderId, boolean>>>({});
  const installedKey = (providers ?? []).filter((p) => p.available && p.id !== "acp").map((p) => p.id).join(",");
  useEffect(() => {
    if (!api.catalog || !installedKey) return;
    let live = true;
    for (const id of installedKey.split(",") as ProviderId[]) {
      api.catalog(id).then((found) => {
        if (!live) return;
        setCatalogs((all) => ({ ...all, [id]: { models: found.models.length ? found.models : null, commands: found.commands } }));
        setRewinds((all) => ({ ...all, [id]: found.rewind }));
      }, () => undefined);
    }
    return () => { live = false; };
  }, [api, installedKey]);

  const push = useFrameBatch((events) => setConversation((state) => applyAll(state, events)));
  const refreshTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => api.onEvent(({ threadId, event }) => {
    // The user's own messages are shown as they are sent; a note the service sends, and an
    // edited message (it follows its rewind), are not.
    if (threadId === selectedRef.current && (event.type !== "user" || event.note || event.edited)) push(event);
    if (event.type === "thread.changed" || event.type === "turn.completed") {
      clearTimeout(refreshTimer.current);
      refreshTimer.current = setTimeout(() => void refreshThreads(), 50);
    }
  }), [api, refreshThreads, push]);

  const open = useCallback(async (id: string | null) => {
    setError(null);
    if (!id) { setSelected(null); setConversation(EMPTY); setTitle(""); return; }
    setLoading(true);
    try {
      const thread = await api.thread(id);
      // The revision first: selecting the thread sends the window's context against it.
      revision.current = thread.session.contextRevision;
      setTitle(thread.session.title);
      setConversation(fold(thread.entries, thread.running));
      setSelected(id);
    } finally {
      setLoading(false);
    }
  }, [api]);

  const remember = options.remember ?? false;
  const workspaceId = context.workspaceId;
  useEffect(() => {
    if (!remember) return;
    const stored = read(lastThreadKey(workspaceId));
    if (stored) void open(stored).catch(() => write(lastThreadKey(workspaceId), null));
  }, [remember, workspaceId, open]);
  useEffect(() => {
    if (remember) write(lastThreadKey(workspaceId), selected);
  }, [remember, workspaceId, selected]);

  // The agent follows the window: a new view or selection is a new context revision.
  const contextKey = JSON.stringify(context);
  useEffect(() => {
    if (!selected) return;
    api.context(selected, revision.current, context).then((session) => { revision.current = session.contextRevision; }, () => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, selected, contextKey]);

  const guard = useCallback(<T,>(work: Promise<T>) => work.catch((e: Error) => { setError(clean(e)); return undefined; }), []);

  const send = useCallback((text: string, id = selectedRef.current) => {
    if (!id) return Promise.resolve();
    setConversation((state) => applyAll(state, [{ type: "user", text }]));
    return guard(api.send(id, text).catch((e) => {
      setConversation((state) => applyAll(state, [{ type: "turn.completed", status: "failed", error: clean(e) }]));
      throw e;
    }));
  }, [api, guard]);

  const current = threads.find((t) => t.id === selected);
  // The thread's running agent reports its lists itself; they are the newest.
  const lists = useMemo<ListsByProvider>(() => {
    const provider = conversation.provider;
    if (!provider || !conversation.lists) return catalogs;
    const known = catalogs[provider];
    return { ...catalogs, [provider]: { models: conversation.lists.models ?? known?.models ?? null, commands: conversation.lists.commands.length ? conversation.lists.commands : known?.commands ?? [] } };
  }, [catalogs, conversation.provider, conversation.lists]);
  const canRewind = Boolean(api.edit && conversation.provider && conversation.provider !== "acp" && rewinds[conversation.provider] !== false);
  return useMemo(() => ({
    providers, threads, selected, title: current?.title ?? title, conversation, error, loading, context, lists, canRewind,
    /** Edit and resend message `index`: the thread and the agent's conversation go back to before it. */
    edit: (index: number, text: string) => (selected && api.edit ? guard(api.edit(selected, index, text)) : Promise.resolve()),
    revertFile: (snapshot: string) => (selected && api.revertFile ? guard(api.revertFile(selected, snapshot)) : Promise.resolve()),
    revokeRule: (rule: string) => (selected && api.revokeRule ? guard(api.revokeRule(selected, rule)) : Promise.resolve()),
    /** A thread's saved desk state (null when this API keeps none). */
    desk: (id: string): Promise<DeskState | null> => (api.desk ? api.desk(id) : Promise.resolve(null)),
    /** Saves fields of a thread's desk state. */
    saveDesk: (id: string, patch: Partial<DeskState>) => (api.setDesk ? guard(api.setDesk(id, patch)) : Promise.resolve(undefined)),
    dismissError: () => setError(null),
    open,
    checkProviders,
    create: async (provider: ProviderId, access: Access, options: { model?: string; command?: string[]; title?: string } = {}) => {
      const thread = await api.create({ ...options, provider, access, context });
      await refreshThreads();
      await open(thread.session.id);
      return thread.session.id;
    },
    /** Starts a thread with the chosen agent and sends the first message in one step. */
    start: async (provider: ProviderId, access: Access, text: string, options: { model?: string; command?: string[] } = {}) => {
      try {
        const title = threadTitle(text);
        const thread = await api.create({ ...options, provider, access, context, title });
        await open(thread.session.id);
        void refreshThreads();
        await send(text, thread.session.id);
      } catch (e) { setError(clean(e as Error)); }
    },
    send,
    /** Sends the last message again (after an error, or for another answer). */
    retry: () => { const last = lastUser(conversation); return last ? send(last.text) : Promise.resolve(); },
    interrupt: () => (selected ? guard(api.interrupt(selected)) : Promise.resolve()),
    respond: (requestId: string, decision: AgentDecision | "allow", options?: RespondOptions) =>
      (selected ? guard(api.respond(selected, requestId, decision, options)) : Promise.resolve()),
    permissions,
    refreshPermissions,
    /** Revokes a grant (this thread's or the workspace's): the agent asks again, saying why. */
    revokeGrant: (grantId: string) => guard((api.revokeGrant?.(grantId) ?? Promise.resolve()).then(refreshPermissions)),
    setPermission: (change: { kind: PermissionKind; level: PermissionLevel } | { preset: PermissionPreset }) =>
      guard((api.setPermission?.(context.workspaceId, change) ?? Promise.resolve(null)).then((view) => { if (view) setPermissions(view); })),
    installHelp: (url: string) => guard(api.installHelp(url)),
    rename: (id: string, name: string) => guard((api.rename?.(id, name) ?? Promise.resolve()).then(refreshThreads)),
    archive: (id: string, archived: boolean) => guard((api.archive?.(id, archived) ?? Promise.resolve()).then(refreshThreads)),
    remove: async (id: string) => {
      await guard((api.remove?.(id) ?? Promise.resolve()).then(refreshThreads));
      if (id === selectedRef.current) await open(null);
    },
    configure: async (settings: { model?: string | null; access?: Access }) => {
      if (!selected) return;
      const done = await guard(api.configure?.(selected, settings) ?? Promise.resolve());
      if (done !== undefined) setConversation((state) => applyAll(state, [{ type: "settings", ...settings }]));
    },
    openLink: (href: string) => guard(api.openLink?.(href) ?? Promise.resolve()),
    pathOf: (file: File) => api.pathOf?.(file) ?? null,
  }), [providers, threads, selected, current?.title, title, conversation, error, loading, context, lists, canRewind, open, checkProviders, api, refreshThreads, send, guard, permissions, refreshPermissions]);
}

export type AgentState = ReturnType<typeof useAgent>;
