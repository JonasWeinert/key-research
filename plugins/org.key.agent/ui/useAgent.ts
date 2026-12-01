import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { agentActions } from "./actions";
import { applyAll, EMPTY, fold, lastUser, type Access, type Conversation, type Entry, type Event, type ProviderId, type ProviderStatus, type ThreadSummary } from "./model";

/** The context the agent sees: what the window shows. Sent with each new thread and on change. */
export type AgentViewContext = {
  workspaceId: string; view: string; documentKind: string | null; activeResourceId: string | null;
  selection: { resourceIds: string[]; text: string | null } | null;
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
  respond(id: string, requestId: string, decision: "allow" | "deny", options?: { scope?: "once" | "thread"; note?: string }): Promise<unknown>;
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

/** The agent's API for a workspace's window: its typed actions (actions.ts). Specimens and
 *  component tests stand in a fake as window.keyAgent. */
export const agentApi = (workspaceId: string): AgentApi | undefined => (window as unknown as { keyAgent?: AgentApi }).keyAgent ?? agentActions(workspaceId);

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

  const refreshThreads = useCallback(() => api.threads().then(setThreads, (e: Error) => setError(clean(e))), [api]);
  const checkProviders = useCallback(() => api.providers().then(setProviders, (e: Error) => setError(clean(e))), [api]);
  useEffect(() => {
    void checkProviders();
    void refreshThreads();
  }, [checkProviders, refreshThreads]);

  const push = useFrameBatch((events) => setConversation((state) => applyAll(state, events)));
  const refreshTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => api.onEvent(({ threadId, event }) => {
    // The user's own messages are shown as they are sent; a note the service sends is not.
    if (threadId === selectedRef.current && (event.type !== "user" || event.note)) push(event);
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
  return useMemo(() => ({
    providers, threads, selected, title: current?.title ?? title, conversation, error, loading, context,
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
        const title = text.replace(/\s+/g, " ").trim().slice(0, 80);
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
    respond: (requestId: string, decision: "allow" | "deny", options?: { scope?: "once" | "thread"; note?: string }) =>
      (selected ? guard(api.respond(selected, requestId, decision, options)) : Promise.resolve()),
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
  }), [providers, threads, selected, current?.title, title, conversation, error, loading, context, open, checkProviders, api, refreshThreads, send, guard]);
}

export type AgentState = ReturnType<typeof useAgent>;
