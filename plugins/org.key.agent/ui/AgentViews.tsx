// The agent sidebar (one thread, a thread switcher, compact) and the agent window (threads,
// the conversation, and the thread's changes and commands in resizable panes).
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { ApprovalCard, type ApprovalAnswer } from "./Approval";
import { Composer, messageWithAttachments, type ContextChip, type MentionSearch, type SlashCommand } from "./Composer";
import { Conversation, type ThreadActions } from "./Conversation";
import { PROVIDER_LABEL, pendingApprovals, snapshotFor, userIndex, type Access, type ProviderId, type ProviderStatus } from "./model";
import { modelLabel } from "./models";
import { DiffView, TerminalView } from "./Panes";
import { Popover } from "./Popover";
import { Setup } from "./Setup";
import { StatusDot, ThreadList } from "./Threads";
import { acpCommand } from "./Setup";
import { defaultAccess, defaultModel, defaultProvider, rememberChoice, setDefaultAccess, type AgentState } from "./useAgent";

export type SurfaceProps = {
  agent: AgentState;
  /** What the agent sees, as removable chips. */
  context?: ContextChip[];
  search?: MentionSearch;
};

function ErrorBanner({ agent }: { agent: AgentState }) {
  if (!agent.error) return null;
  return (
    <div className="kx-agent-banner" role="alert">
      <Icon name="warning" size={16} />
      <span>{agent.error}</span>
      <button type="button" className="kx-agent-link" onClick={agent.dismissError}>Dismiss</button>
    </div>
  );
}

/** The new thread's agent, model and permissions until it exists; then the thread's own. */
function useChoice(agent: AgentState) {
  const available = agent.providers?.filter((p) => p.available) ?? [];
  const [draft, setDraft] = useState<{ provider: ProviderId | null; model: string | null }>(() => {
    const provider = defaultProvider();
    return { provider, model: provider ? defaultModel(provider) : null };
  });
  const [access, setAccess] = useState<Access>(defaultAccess);
  // Before the user chooses: the first installed agent (Claude Code, then Codex).
  const fallback = available.find((p) => p.id === "claude") ?? available.find((p) => p.id === "codex") ?? null;
  const draftProvider = draft.provider && available.some((p) => p.id === draft.provider) ? draft.provider : fallback?.id ?? null;
  const c = agent.conversation;
  const inThread = Boolean(agent.selected);
  return {
    inThread,
    picker: inThread ? { provider: c.provider, model: c.model } : { provider: draftProvider, model: draftProvider === draft.provider ? draft.model : null },
    access: (inThread ? c.access : null) ?? access,
    setDraft: (provider: ProviderId, model: string | null) => { setDraft({ provider, model }); rememberChoice(provider, model); },
    setAccess: (next: Access) => { setAccess(next); setDefaultAccess(next); },
  };
}

function ApprovalDock({ agent }: { agent: AgentState }) {
  const pending = pendingApprovals(agent.conversation);
  if (!pending.length) return null;
  const [first] = pending;
  return (
    <div className="kx-agent-dock-approval">
      <ApprovalCard key={first.id} item={first} diffs={agent.conversation.diffs} index={0} count={pending.length}
        onAnswer={(answer: ApprovalAnswer) => void agent.respond(first.id, answer.decision, { scope: answer.scope, ...(answer.note ? { note: answer.note } : {}) })} />
    </div>
  );
}

function Thread({ agent, context, search, onSetup, commands, compact }: SurfaceProps & {
  onSetup: (provider: ProviderStatus) => void; commands: SlashCommand[]; compact?: boolean;
}) {
  const c = agent.conversation;
  const choice = useChoice(agent);
  const [draft, setDraft] = useState<{ text: string; seq: number } | null>(null);
  /** The message being edited: sending rewinds the thread (and the agent) to before it. */
  const [editing, setEditing] = useState<number | null>(null);
  const actions: ThreadActions = useMemo(() => ({
    running: c.running,
    rewinds: agent.canRewind,
    onRetry: () => void agent.retry(),
    onEdit: (text: string, id: string) => {
      setDraft((d) => ({ text: text.split(/\n\nAttached:\n/)[0], seq: (d?.seq ?? 0) + 1 }));
      if (agent.canRewind) setEditing(userIndex(c, id));
    },
  }), [c, agent.retry, agent.canRewind]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setEditing(null); }, [agent.selected]);
  // What the agent is allowed for this thread, and the edit in progress, as removable chips.
  const chips = useMemo<ContextChip[]>(() => [
    ...(editing !== null ? [{ id: "editing", icon: "pen" as const, label: "Editing a message", title: "Sending replaces this message and everything after it, for the agent too", removeLabel: "Cancel editing", onRemove: () => setEditing(null) }] : []),
    ...c.rules.map((rule) => ({ id: `rule:${rule.rule}`, icon: "unlock" as const, label: `Allowed: ${rule.label}`, title: "Allowed for this thread. Remove to have the agent ask again.", removeLabel: `Ask again: ${rule.label}`, onRemove: () => void agent.revokeRule(rule.rule) })),
    ...(context ?? []),
  ], [editing, c.rules, context, agent]);
  const waiting = pendingApprovals(c).length > 0;
  // ACP agents need a command, so they alone do not count as an installed agent.
  const installed = agent.providers?.some((p) => p.available && p.id !== "acp");
  const empty = (
    <div className="kx-agent-hello">
      <span className="kx-agent-empty-tile"><Icon name="sparkle" size={20} /></span>
      <h2>{agent.selected ? "Nothing here yet" : "Ask the agent"}</h2>
      <p>{compact ? "It sees what this window shows and works with your sources and notes." : "It sees the view you came from and works with your sources, notes and files through Key."}</p>
    </div>
  );
  const send = (text: string, attachments: Parameters<typeof messageWithAttachments>[1]) => {
    const message = messageWithAttachments(text, attachments);
    if (agent.selected && editing !== null) {
      setEditing(null);
      return void agent.edit(editing, message);
    }
    if (agent.selected) return void agent.send(message);
    const { provider, model } = choice.picker;
    if (!provider) return;
    if (provider === "acp") {
      const command = acpCommand();
      if (!command.length) return onSetup(agent.providers!.find((p) => p.id === "acp")!);
      return void agent.start(provider, choice.access, message, { command });
    }
    void agent.start(provider, choice.access, message, model ? { model } : {});
  };
  return (
    <>
      <ErrorBanner agent={agent} />
      {agent.providers && !installed ? (
        <div className="kx-agent-scroll"><Setup providers={agent.providers} onHelp={(url) => void agent.installHelp(url)} onCheck={agent.checkProviders} /></div>
      ) : (
        <Conversation model={c} actions={actions} onOpenLink={(href) => void agent.openLink(href)} empty={empty} waiting={waiting} />
      )}
      <ApprovalDock agent={agent} />
      <div className="kx-agent-composer-wrap">
        <Composer
          providers={agent.providers}
          threads={agent.threads}
          picker={choice.picker}
          access={choice.access}
          inThread={choice.inThread}
          running={c.running}
          disabled={!installed}
          commands={commands}
          context={chips}
          lists={agent.lists}
          search={search}
          pathOf={agent.pathOf}
          draft={draft}
          onSend={send}
          onStop={() => void agent.interrupt()}
          onSetup={onSetup}
          onPick={(pick, newThread) => {
            if (!choice.inThread || newThread) {
              choice.setDraft(pick.provider, pick.model);
              if (newThread) void agent.open(null);
              return;
            }
            void agent.configure({ model: pick.model });
          }}
          onAccess={(next) => (choice.inThread ? void agent.configure({ access: next }) : choice.setAccess(next))}
        />
      </div>
    </>
  );
}

function useCommands(agent: AgentState, extra: SlashCommand[] = []): SlashCommand[] {
  return useMemo(() => {
    const own: SlashCommand[] = [
      { name: "new", description: "Start a new thread", run: () => void agent.open(null) },
      ...(agent.selected ? [{ name: "retry", description: "Send your last message again", run: () => void agent.retry() }] : []),
      ...(agent.conversation.running ? [{ name: "stop", description: "Stop the agent", run: () => void agent.interrupt() }] : []),
      ...extra,
    ];
    // The thread's agent's own commands: `/name` goes to the agent with the message. Key's win a clash.
    const provider = agent.conversation.provider;
    const theirs = provider ? agent.lists[provider]?.commands ?? [] : [];
    const taken = new Set(own.map((c) => c.name));
    return [...own, ...theirs.filter((c) => !taken.has(c.name)).map((c) => ({
      name: c.name, hint: c.hint, fill: `/${c.name} `, run: () => undefined,
      description: `${c.description ?? "Runs in the agent"} · ${PROVIDER_LABEL[provider!]}`,
    }))];
  }, [agent, extra]);
}

/** Setting up one agent, over the thread (from the picker's "Set up…"). */
function SetupSheet({ agent, provider, onClose }: { agent: AgentState; provider: ProviderId; onClose: () => void }) {
  return (
    <div className="kx-agent-sheet-scrim" onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }}>
      <div className="kx-agent-sheet" role="dialog" aria-modal="true" aria-label={`Set up ${PROVIDER_LABEL[provider]}`}>
        <Setup providers={agent.providers} focus={provider} onHelp={(url) => void agent.installHelp(url)} onCheck={agent.checkProviders} onClose={onClose} />
      </div>
    </div>
  );
}

/** The sidebar's header: the thread switcher, a new thread, the window, close. */
function ThreadSwitcher({ agent }: { agent: AgentState }) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const current = agent.threads.find((t) => t.id === agent.selected);
  useEffect(() => { setOpen(false); }, [agent.selected]);
  return (
    <>
      <button ref={anchor} type="button" className="kx-agent-switcher" aria-haspopup="dialog" aria-expanded={open} title="Threads (⌘⇧O)"
        onClick={() => setOpen(!open)}>
        <StatusDot status={current?.status} />
        <span className="kx-agent-switcher-title">{agent.selected ? agent.title : "New thread"}</span>
        <Icon name="chevronDown" size={12} />
      </button>
      {open && (
        <Popover anchor={anchor} onClose={() => setOpen(false)} label="Threads" width={340} className="is-threads">
          <ThreadList agent={agent} autoFocusSearch />
        </Popover>
      )}
    </>
  );
}

/** The app-wide agent sidebar: one thread at a time, threads in a switcher. */
export function AgentPanel({ agent, context, search, onClose, onOpenWindow }: SurfaceProps & { onClose?: () => void; onOpenWindow?: () => void }) {
  const [setup, setSetup] = useState<ProviderId | null>(null);
  const extra = useMemo<SlashCommand[]>(() => (onOpenWindow ? [{ name: "window", description: "Open this thread in the agent window", run: onOpenWindow }] : []), [onOpenWindow]);
  const commands = useCommands(agent, extra);
  const c = agent.conversation;
  return (
    <aside className="kx-agent kx-agent-panel key-ui-root" aria-label="Agent"
      onKeyDown={(e) => {
        if (e.key === "Escape" && c.running && !e.defaultPrevented) { e.preventDefault(); void agent.interrupt(); }
      }}>
      <header className="kx-agent-header">
        <ThreadSwitcher agent={agent} />
        <span className="kx-agent-spring" />
        <button type="button" className="kx-agent-icon" aria-label="New thread" title="New thread" onClick={() => void agent.open(null)}><Icon name="plus" size={16} /></button>
        {onOpenWindow && <button type="button" className="kx-agent-icon" aria-label="Open in agent window" title="Open in agent window" onClick={onOpenWindow}><Icon name="detach" size={16} /></button>}
        {onClose && <button type="button" className="kx-agent-icon" aria-label="Close agent" title="Close" onClick={onClose}><Icon name="close" size={14} /></button>}
      </header>
      <Thread agent={agent} context={context} search={search} onSetup={(p) => setSetup(p.id)} commands={commands} compact />
      {setup && <SetupSheet agent={agent} provider={setup} onClose={() => setSetup(null)} />}
    </aside>
  );
}

type Pane = "changes" | "terminal";
const read = (key: string, fallback: number) => { try { return Number(localStorage.getItem(key)) || fallback; } catch { return fallback; } };
const write = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* private mode */ } };

/** A vertical sash between two columns: drag, arrow keys, double-click to reset. */
function Sash({ label, value, min, max, reset, onChange, side }: { label: string; value: number; min: number; max: number; reset: number; onChange: (width: number) => void; side: "left" | "right" }) {
  const drag = useRef<{ x: number; width: number } | null>(null);
  const clamp = (w: number) => Math.round(Math.min(max, Math.max(min, w)));
  return (
    <div className="kx-agent-sash" role="separator" aria-orientation="vertical" aria-label={label} aria-valuemin={min} aria-valuemax={max} aria-valuenow={value}
      tabIndex={0} title="Drag to resize · double-click to reset"
      onPointerDown={(e: ReactPointerEvent<HTMLDivElement>) => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); drag.current = { x: e.clientX, width: value }; }}
      onPointerMove={(e) => { const d = drag.current; if (d) onChange(clamp(d.width + (side === "left" ? e.clientX - d.x : d.x - e.clientX))); }}
      onPointerUp={() => { drag.current = null; }}
      onPointerCancel={() => { drag.current = null; }}
      onDoubleClick={() => onChange(reset)}
      onKeyDown={(e) => {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        e.preventDefault();
        const grow = (e.key === "ArrowRight") === (side === "left");
        onChange(clamp(value + (grow ? 16 : -16)));
      }} />
  );
}

const THREADS = { min: 200, max: 360, reset: 248 };
const SIDE = { min: 300, max: 720, reset: 400 };
const MAIN_MIN = 420;

/** The agent window: threads, the conversation, and the thread's changes and commands. */
export function AgentWindow({ agent, search }: SurfaceProps) {
  const root = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(1280);
  const [threadsWidth, setThreadsWidth] = useState(() => read("key.agent.window.threads", THREADS.reset));
  const [sideWidth, setSideWidth] = useState(() => read("key.agent.window.side", SIDE.reset));
  const [threadsOpen, setThreadsOpen] = useState(true);
  const [sideOpen, setSideOpen] = useState(() => { try { return localStorage.getItem("key.agent.window.sideOpen") !== "false"; } catch { return true; } });
  const [pane, setPane] = useState<Pane>("changes");
  const [setup, setSetup] = useState<ProviderId | null>(null);
  const commands = useCommands(agent);
  const c = agent.conversation;

  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    setWidth(el.clientWidth || 1280);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Narrow windows give the conversation its room: the side pane goes first, then the threads.
  const showThreads = threadsOpen && width >= threadsWidth + MAIN_MIN + (sideOpen ? 0 : 0) && width >= 720;
  const fitsSide = width - (showThreads ? threadsWidth : 0) - MAIN_MIN >= SIDE.min;
  const showSide = sideOpen && fitsSide;
  const side = showSide ? Math.min(sideWidth, width - (showThreads ? threadsWidth : 0) - MAIN_MIN) : 0;
  const toggleSide = useCallback(() => setSideOpen((open) => { write("key.agent.window.sideOpen", String(!open)); return !open; }), []);

  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (!e.metaKey || e.altKey || e.ctrlKey) return;
      if (e.key === "n" && !e.shiftKey) { e.preventDefault(); void agent.open(null); requestAnimationFrame(() => root.current?.querySelector<HTMLTextAreaElement>(".kx-agent-composer textarea")?.focus()); }
      else if (e.key === "\\" && !e.shiftKey) { e.preventDefault(); toggleSide(); }
      else if (e.key === "f" && e.shiftKey) { e.preventDefault(); setThreadsOpen(true); requestAnimationFrame(() => root.current?.querySelector<HTMLInputElement>(".kx-agent-search input")?.focus()); }
    };
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  }, [agent, toggleSide]);

  const current = agent.threads.find((t) => t.id === agent.selected);
  const columns = `${showThreads ? `${threadsWidth}px ` : ""}minmax(${MAIN_MIN}px, 1fr)${showSide ? ` ${side}px` : ""}`;
  return (
    <div ref={root} className={`kx-agent kx-agent-window key-ui-root${showThreads ? "" : " is-threads-hidden"}`} style={{ gridTemplateColumns: columns } as CSSProperties}
      onKeyDown={(e) => { if (e.key === "Escape" && c.running && !e.defaultPrevented) { e.preventDefault(); void agent.interrupt(); } }}>
      {showThreads && (
        <nav className="kx-agent-threads" aria-label="Threads">
          <header className="kx-agent-header">
            <span className="kx-agent-spring" />
            <button type="button" className="kx-agent-icon" aria-label="Hide threads" title="Hide threads" onClick={() => setThreadsOpen(false)}><Icon name="sidebar" size={16} /></button>
            <button type="button" className="kx-agent-icon" aria-label="New thread" title="New thread (⌘N)" onClick={() => void agent.open(null)}><Icon name="plus" size={16} /></button>
          </header>
          <ThreadList agent={agent} />
          <Sash label="Resize threads" side="left" value={threadsWidth} min={THREADS.min} max={THREADS.max} reset={THREADS.reset}
            onChange={(w) => { setThreadsWidth(w); write("key.agent.window.threads", String(w)); }} />
        </nav>
      )}
      <main className="kx-agent-main">
        <header className="kx-agent-header">
          {!showThreads && <button type="button" className="kx-agent-icon" aria-label="Show threads" title="Show threads" onClick={() => setThreadsOpen(true)}><Icon name="sidebar" size={16} /></button>}
          <div className="kx-agent-title">
            <span className="kx-agent-header-title">{agent.selected ? agent.title : "New thread"}</span>
            {agent.selected && c.provider && <span className="kx-agent-header-meta">{PROVIDER_LABEL[c.provider]} · {modelLabel(c.provider, c.model, agent.lists[c.provider])}</span>}
          </div>
          {current?.status && current.status !== "idle" && <span className={`kx-agent-state is-${current.status}`}><StatusDot status={current.status} />{current.status === "running" ? "Running" : current.status === "waiting" ? "Needs your answer" : "Stopped"}</span>}
          <span className="kx-agent-spring" />
          <button type="button" className={`kx-agent-icon${showSide ? " is-on" : ""}`} aria-pressed={showSide} aria-label={showSide ? "Hide changes and terminal" : "Show changes and terminal"}
            title={fitsSide ? "Changes and terminal (⌘\\)" : "Widen the window to show changes and terminal"} disabled={!fitsSide} onClick={toggleSide}>
            <Icon name="panelRight" size={16} />
          </button>
        </header>
        <Thread agent={agent} search={search} onSetup={(p) => setSetup(p.id)} commands={commands} />
      </main>
      {showSide && (
        <aside className="kx-agent-side" aria-label="Changes and commands">
          <Sash label="Resize changes and terminal" side="right" value={side} min={SIDE.min} max={SIDE.max} reset={SIDE.reset}
            onChange={(w) => { setSideWidth(w); write("key.agent.window.side", String(w)); }} />
          <header className="kx-agent-header">
            <div className="kx-agent-segmented" role="tablist" aria-label="Pane">
              <button type="button" role="tab" aria-selected={pane === "changes"} className={pane === "changes" ? "is-on" : ""} onClick={() => setPane("changes")}>
                Changes{c.diffs.length ? <span className="kx-agent-count">{c.diffs.length}</span> : null}
              </button>
              <button type="button" role="tab" aria-selected={pane === "terminal"} className={pane === "terminal" ? "is-on" : ""} onClick={() => setPane("terminal")}>Terminal</button>
            </div>
          </header>
          <div className="kx-agent-pane" role="tabpanel">{pane === "changes" ? <div className="kx-agent-scroll"><DiffView diffs={c.diffs} snapshotOf={(diff) => snapshotFor(c, diff)} onRevert={(snapshot) => void agent.revertFile(snapshot)} /></div> : <TerminalView model={c} />}</div>
        </aside>
      )}
      {setup && <SetupSheet agent={agent} provider={setup} onClose={() => setSetup(null)} />}
    </div>
  );
}
