import { useCallback, useEffect, useRef, useState } from "react";
import { apply, EMPTY, fold, type Access, type Conversation, type Entry, type Event, type ProviderId, type ProviderStatus, type ThreadSummary } from "./model";

/** The context the agent sees: what the window shows. Sent with each new thread and on change. */
export type AgentViewContext = {
  workspaceId: string; view: string; documentKind: string | null; activeResourceId: string | null;
  selection: { resourceIds: string[]; text: string | null } | null;
};

/** window.keyAgent (preload/agent.ts). */
export interface AgentApi {
  providers(): Promise<ProviderStatus[]>;
  threads(): Promise<ThreadSummary[]>;
  thread(id: string): Promise<{ session: { id: string; title: string; contextRevision: number }; entries: Entry[]; running: boolean }>;
  create(options: { title?: string; provider: ProviderId; access: Access; model?: string; command?: string[]; cwd?: string; context: AgentViewContext }): Promise<{ session: { id: string } }>;
  send(id: string, message: string): Promise<unknown>;
  interrupt(id: string): Promise<unknown>;
  respond(id: string, requestId: string, decision: "allow" | "deny"): Promise<unknown>;
  context(id: string, revision: number, context: AgentViewContext): Promise<{ contextRevision: number }>;
  installHelp(url: string): Promise<unknown>;
  openWindow(workspaceId: string, threadId: string | null): Promise<unknown>;
  onEvent(callback: (message: { threadId: string; event: Event }) => void): () => void;
}

const ACCESS_KEY = "key.agent.access";
/** The permissions new threads start with (Settings › Agent). */
export function defaultAccess(): Access {
  try { const value = localStorage.getItem(ACCESS_KEY); return value === "auto" || value === "full" ? value : "ask"; } catch { return "ask"; }
}
export function setDefaultAccess(access: Access) {
  try { localStorage.setItem(ACCESS_KEY, access); } catch { /* private mode */ }
}

export const agentApi = (): AgentApi | undefined => (window as unknown as { keyAgent?: AgentApi }).keyAgent;

const lastThreadKey = (workspaceId: string) => `key.agent.thread.${workspaceId}`;

/** `remember`: reopen the workspace's last thread (the sidebar, which comes and goes). */
export function useAgent(api: AgentApi, context: AgentViewContext, options: { remember?: boolean } = {}) {
  const [providers, setProviders] = useState<ProviderStatus[] | null>(null);
  const [threads, setThreads] = useState<ThreadSummary[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [conversation, setConversation] = useState<Conversation>(EMPTY);
  const [error, setError] = useState<string | null>(null);
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const revision = useRef(0);

  const refreshThreads = useCallback(() => api.threads().then(setThreads, (e: Error) => setError(e.message)), [api]);
  useEffect(() => {
    api.providers().then(setProviders, (e: Error) => setError(e.message));
    void refreshThreads();
  }, [api, refreshThreads]);

  useEffect(() => api.onEvent(({ threadId, event }) => {
    if (threadId === selectedRef.current) setConversation((state) => apply(state, event));
    if (event.type === "turn.completed" || event.type === "thread.changed") void refreshThreads();
  }), [api, refreshThreads]);

  const open = useCallback(async (id: string | null) => {
    setError(null);
    if (!id) { setSelected(null); setConversation(EMPTY); setTitle(""); return; }
    const thread = await api.thread(id);
    // The revision first: selecting the thread sends the window's context against it.
    revision.current = thread.session.contextRevision;
    setTitle(thread.session.title);
    setConversation(fold(thread.entries, thread.running));
    setSelected(id);
  }, [api]);

  const remember = options.remember ?? false;
  const workspaceId = context.workspaceId;
  useEffect(() => {
    if (!remember) return;
    let stored: string | null = null;
    try { stored = localStorage.getItem(lastThreadKey(workspaceId)); } catch { /* private mode */ }
    if (stored) void open(stored).catch(() => undefined);
  }, [remember, workspaceId, open]);
  useEffect(() => {
    if (!remember) return;
    try {
      if (selected) localStorage.setItem(lastThreadKey(workspaceId), selected);
      else localStorage.removeItem(lastThreadKey(workspaceId));
    } catch { /* private mode */ }
  }, [remember, workspaceId, selected]);

  // The agent follows the window: a new view or selection is a new context revision.
  const contextKey = JSON.stringify(context);
  useEffect(() => {
    if (!selected) return;
    api.context(selected, revision.current, context).then((session) => { revision.current = session.contextRevision; }, () => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, selected, contextKey]);

  const guard = (work: Promise<unknown>) => work.catch((e: Error) => setError(e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "")));

  return {
    providers, threads, selected, title, conversation, error,
    dismissError: () => setError(null),
    open,
    create: async (provider: ProviderId, access: Access, options: { model?: string; command?: string[]; title?: string } = {}) => {
      const thread = await api.create({ ...options, provider, access, context });
      await refreshThreads();
      await open(thread.session.id);
      return thread.session.id;
    },
    send: (text: string, id = selected) => {
      if (!id) return Promise.resolve();
      setConversation((state) => apply(state, { type: "user", text }));
      return guard(api.send(id, text).catch((e) => { setConversation((state) => ({ ...state, running: false })); throw e; }));
    },
    interrupt: () => (selected ? guard(api.interrupt(selected)) : Promise.resolve()),
    respond: (requestId: string, decision: "allow" | "deny") => (selected ? guard(api.respond(selected, requestId, decision)) : Promise.resolve()),
    installHelp: (url: string) => guard(api.installHelp(url)),
  };
}

export type AgentState = ReturnType<typeof useAgent>;
