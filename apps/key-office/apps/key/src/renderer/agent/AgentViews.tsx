import { useState } from "react";
import { Icon } from "../icons";
import { Composer } from "./Composer";
import { Conversation } from "./Conversation";
import { commandRuns, PROVIDER_LABEL, relativeTime, type Conversation as Model, type Diff } from "./model";
import { Setup } from "./Setup";
import type { AgentState } from "./useAgent";

function ErrorBanner({ agent }: { agent: AgentState }) {
  if (!agent.error) return null;
  return (
    <div className="kx-agent-banner" role="alert">
      <Icon name="warning" size={16} />
      <span>{agent.error}</span>
      <button className="kx-agent-link" onClick={agent.dismissError}>Dismiss</button>
    </div>
  );
}

function Thread({ agent, compact }: { agent: AgentState; compact?: boolean }) {
  const c = agent.conversation;
  return (
    <>
      <ErrorBanner agent={agent} />
      <Conversation
        model={c}
        onRespond={agent.respond}
        empty={<div className="kx-agent-empty is-quiet"><p>Ask about what is open, or have the agent change files in its folder.</p></div>}
      />
      <Composer provider={c.provider} access={c.access} model={compact ? null : c.model} running={c.running} onSend={(text) => void agent.send(text)} onStop={() => void agent.interrupt()} />
    </>
  );
}

/** The app-wide agent sidebar: one thread at a time, threads in a pop-up. */
export function AgentPanel({ agent, onClose, onOpenWindow }: { agent: AgentState; onClose?: () => void; onOpenWindow?: () => void }) {
  return (
    <aside className="kx-agent kx-agent-panel" aria-label="Agent">
      <header className="kx-agent-header">
        <label className="kx-agent-picker">
          <span className="kx-agent-picker-title">{agent.selected ? agent.title : "Agent"}</span>
          <Icon name="chevronUpDown" size={12} />
          <select aria-label="Thread" value={agent.selected ?? ""} onChange={(e) => void agent.open(e.target.value || null)}>
            <option value="">New thread</option>
            {agent.threads.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
          </select>
        </label>
        <span className="kx-agent-spring" />
        <button className="kx-agent-icon" aria-label="New thread" title="New thread" onClick={() => void agent.open(null)}><Icon name="plus" size={16} /></button>
        {onOpenWindow && <button className="kx-agent-icon" aria-label="Open in agent window" title="Open in agent window" onClick={onOpenWindow}><Icon name="detach" size={16} /></button>}
        {onClose && <button className="kx-agent-icon" aria-label="Close agent" title="Close" onClick={onClose}><Icon name="close" size={14} /></button>}
      </header>
      {agent.selected ? <Thread agent={agent} compact /> : (
        <div className="kx-agent-scroll"><ErrorBanner agent={agent} /><Setup compact providers={agent.providers} onStart={(p, a, o) => void agent.create(p, a, o)} onHelp={(url) => void agent.installHelp(url)} /></div>
      )}
    </aside>
  );
}

function DiffView({ diffs }: { diffs: Diff[] }) {
  if (!diffs.length) return <div className="kx-agent-empty is-quiet"><span className="kx-agent-empty-tile"><Icon name="doc" size={20} /></span><h3>No changes yet</h3><p>Files the agent edits in this thread appear here.</p></div>;
  return (
    <div className="kx-agent-diffs">
      {diffs.map((diff) => (
        <section key={`${diff.itemId}:${diff.path}`} className="kx-agent-diff" aria-label={diff.path}>
          <header title={diff.path}><Icon name="doc" size={14} /><span>{diff.path.split("/").pop()}</span><span className="kx-agent-diff-dir">{diff.path.split("/").slice(0, -1).join("/")}</span></header>
          <pre>
            {diff.patch.split("\n").filter((line, i, all) => line || i < all.length - 1).map((line, i) => (
              <span key={i} className={line.startsWith("+++") || line.startsWith("---") ? "is-file" : line.startsWith("@@") ? "is-hunk" : line.startsWith("+") ? "is-add" : line.startsWith("-") ? "is-del" : ""}>{line || " "}{"\n"}</span>
            ))}
          </pre>
        </section>
      ))}
    </div>
  );
}

function TerminalView({ model }: { model: Model }) {
  const runs = commandRuns(model);
  if (!runs.length) return <div className="kx-agent-empty is-quiet"><span className="kx-agent-empty-tile"><Icon name="chip" size={20} /></span><h3>No commands yet</h3><p>Commands the agent runs and their output appear here.</p></div>;
  return (
    <div className="kx-agent-terminal" role="log" aria-label="Commands">
      {runs.map((run) => (
        <div key={run.id} className={`kx-agent-run is-${run.status}`}>
          <div className="kx-agent-run-command"><span className="kx-agent-prompt">$</span>{run.title}</div>
          {run.output && <pre>{run.output}</pre>}
          {run.status !== "running" && run.status !== "completed" && <div className="kx-agent-run-status">{run.status === "declined" ? "Declined" : "Failed"}</div>}
        </div>
      ))}
    </div>
  );
}

/** The agent window: threads, the conversation, and the changes and commands of the thread. */
export function AgentWindow({ agent }: { agent: AgentState }) {
  const [pane, setPane] = useState<"changes" | "terminal">("changes");
  const c = agent.conversation;
  const now = Date.now();
  return (
    <div className="kx-agent kx-agent-window">
      <nav className="kx-agent-threads" aria-label="Threads">
        <header className="kx-agent-header">
          <span className="kx-agent-header-title">Threads</span>
          <span className="kx-agent-spring" />
          <button className="kx-agent-icon" aria-label="New thread" title="New thread" onClick={() => void agent.open(null)}><Icon name="plus" size={16} /></button>
        </header>
        <div className="kx-agent-thread-list" role="listbox" aria-label="Threads">
          {!agent.threads.length && <div className="kx-agent-thread-none">No threads yet</div>}
          {agent.threads.map((t) => (
            <div key={t.id} role="option" tabIndex={0} aria-selected={t.id === agent.selected} className={`kx-agent-thread${t.id === agent.selected ? " is-selected" : ""}`}
              onClick={() => void agent.open(t.id)} onKeyDown={(e) => { if (e.key === "Enter") void agent.open(t.id); }}>
              <span className="kx-agent-thread-title">{t.title}</span>
              <span className="kx-agent-thread-meta"><span>{t.provider ? PROVIDER_LABEL[t.provider] : ""}</span><span className="kx-agent-num">{relativeTime(t.updatedAt, now)}</span></span>
            </div>
          ))}
        </div>
      </nav>
      <main className="kx-agent-main">
        <header className="kx-agent-header">
          <span className="kx-agent-header-title">{agent.selected ? agent.title : "New thread"}</span>
          {c.running && <span className="kx-agent-chip is-live">Running</span>}
        </header>
        {agent.selected ? <Thread agent={agent} /> : (
          <div className="kx-agent-scroll"><ErrorBanner agent={agent} /><Setup providers={agent.providers} onStart={(p, a, o) => void agent.create(p, a, o)} onHelp={(url) => void agent.installHelp(url)} /></div>
        )}
      </main>
      <aside className="kx-agent-side" aria-label="Changes and commands">
        <header className="kx-agent-header">
          <div className="kx-agent-segmented" role="tablist" aria-label="Pane">
            <button role="tab" aria-selected={pane === "changes"} className={pane === "changes" ? "is-on" : ""} onClick={() => setPane("changes")}>Changes{c.diffs.length ? <span className="kx-agent-count">{c.diffs.length}</span> : null}</button>
            <button role="tab" aria-selected={pane === "terminal"} className={pane === "terminal" ? "is-on" : ""} onClick={() => setPane("terminal")}>Terminal</button>
          </div>
        </header>
        <div className="kx-agent-scroll" role="tabpanel">{pane === "changes" ? <DiffView diffs={c.diffs} /> : <TerminalView model={c} />}</div>
      </aside>
    </div>
  );
}
