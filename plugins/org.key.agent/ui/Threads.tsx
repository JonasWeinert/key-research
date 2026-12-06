// The thread list: searchable, grouped by recency, with each thread's agent and what it is
// doing (running, waiting on you, failed). Rename, archive and delete from the row's menu or
// the keyboard (Return opens, F2 renames, Delete asks to delete).
import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { PROVIDER_LABEL, recencyGroups, relativeTime, type ThreadStatus, type ThreadSummary } from "./model";
import { Popover } from "./Popover";
import type { AgentState } from "./useAgent";

const STATUS_LABEL: Record<ThreadStatus, string> = { running: "Running", waiting: "Needs your answer", failed: "Stopped with an error", idle: "" };

export function StatusDot({ status }: { status: ThreadStatus | undefined }) {
  if (!status || status === "idle") return null;
  return <span className={`kx-agent-status is-${status}`} role="img" aria-label={STATUS_LABEL[status]} title={STATUS_LABEL[status]} />;
}

function RowMenu({ thread, agent, onRename, onDelete }: { thread: ThreadSummary; agent: AgentState; onRename: () => void; onDelete: () => void }) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const items = [
    { label: "Rename", icon: "pen" as const, run: onRename },
    { label: thread.archived ? "Move out of archive" : "Archive", icon: "archive" as const, run: () => void agent.archive(thread.id, !thread.archived) },
    { label: "Delete…", icon: "trash" as const, run: onDelete },
  ];
  return (
    <>
      <button ref={anchor} type="button" className="kx-agent-icon is-small kx-agent-row-action" aria-label={`More for ${thread.title}`} title="More" aria-haspopup="menu" aria-expanded={open}
        onClick={(e) => { e.stopPropagation(); setOpen(!open); }}>
        <Icon name="more" size={14} />
      </button>
      {open && (
        <Popover anchor={anchor} onClose={() => setOpen(false)} label="Thread" width={200} className="is-menu">
          <div role="menu" className="kx-agent-menu" ref={(el) => (el?.querySelector("button") as HTMLButtonElement | null)?.focus()}
            onKeyDown={(e) => {
              const buttons = [...e.currentTarget.querySelectorAll("button")];
              const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
              if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); buttons[(i + (e.key === "ArrowDown" ? 1 : buttons.length - 1)) % buttons.length]?.focus(); }
            }}>
            {items.map((item) => (
              <button key={item.label} type="button" role="menuitem" className={item.icon === "trash" ? "is-danger" : undefined}
                onClick={(e) => { e.stopPropagation(); setOpen(false); item.run(); }}>
                <Icon name={item.icon} size={14} />{item.label}
              </button>
            ))}
          </div>
        </Popover>
      )}
    </>
  );
}

/** The desk's order: threads that need you, then running ones, then the rest by date. */
export function stateGroups(threads: ThreadSummary[], now = Date.now()): { label: string; threads: ThreadSummary[] }[] {
  const waiting = threads.filter((t) => t.status === "waiting");
  const running = threads.filter((t) => t.status === "running");
  const rest = threads.filter((t) => t.status !== "waiting" && t.status !== "running");
  return [
    ...(waiting.length ? [{ label: "Needs you", threads: waiting }] : []),
    ...(running.length ? [{ label: "Running", threads: running }] : []),
    ...recencyGroups(rest, now),
  ];
}

/** The collapsed thread list: one status dot per thread, Needs you and Running first. */
export function ThreadRail({ agent, onExpand }: { agent: AgentState; onExpand: () => void }) {
  const order = stateGroups(agent.threads.filter((t) => !t.archived)).flatMap((g) => g.threads).slice(0, 24);
  return (
    <div className="kx-desk-rail" role="listbox" aria-label="Threads">
      <button type="button" className="kx-agent-icon" aria-label="Show threads" title="Show threads" onClick={onExpand}><Icon name="sidebar" size={16} /></button>
      <button type="button" className="kx-agent-icon" aria-label="New thread" title="New thread (⌘N)" onClick={() => void agent.open(null)}><Icon name="plus" size={16} /></button>
      <span className="kx-desk-rail-rule" />
      {order.map((thread) => (
        <button key={thread.id} type="button" role="option" aria-selected={thread.id === agent.selected} title={`${thread.title}${thread.status && thread.status !== "idle" ? ` · ${STATUS_LABEL[thread.status]}` : ""}`}
          className={`kx-desk-rail-thread${thread.id === agent.selected ? " is-selected" : ""}`} onClick={() => void agent.open(thread.id)}>
          <span className={`kx-desk-rail-dot is-${thread.status ?? "idle"}`} />
        </button>
      ))}
    </div>
  );
}

function ThreadRow({ thread, agent, selected, now, onKeyDown, desk }: { thread: ThreadSummary; agent: AgentState; selected: boolean; now: number; onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => void; desk?: boolean }) {
  const [renaming, setRenaming] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [name, setName] = useState(thread.title);
  if (confirm) {
    return (
      <div className="kx-agent-thread is-confirm" role="option" aria-selected={selected}>
        <span className="kx-agent-thread-confirm">Delete “{thread.title}”? This can’t be undone.</span>
        <span className="kx-agent-thread-confirm-actions">
          <button type="button" className="kx-agent-button is-small" autoFocus onClick={() => setConfirm(false)} onKeyDown={(e) => { if (e.key === "Escape") setConfirm(false); }}>Cancel</button>
          <button type="button" className="kx-agent-button is-small is-danger" onClick={() => { setConfirm(false); void agent.remove(thread.id); }}>Delete</button>
        </span>
      </div>
    );
  }
  return (
    <div
      className={`kx-agent-thread${selected ? " is-selected" : ""}`}
      role="option"
      aria-selected={selected}
      tabIndex={selected ? 0 : -1}
      data-thread={thread.id}
      onClick={() => !renaming && void agent.open(thread.id)}
      onKeyDown={(e) => {
        if (renaming) return;
        if (e.key === "F2") { e.preventDefault(); setName(thread.title); setRenaming(true); }
        else if (e.key === "Backspace" && e.metaKey) { e.preventDefault(); setConfirm(true); }
        else onKeyDown(e);
      }}
    >
      <span className="kx-agent-thread-lead"><StatusDot status={thread.status} /></span>
      <span className="kx-agent-thread-text">
        {renaming ? (
          <input className="kx-agent-rename" autoFocus value={name} aria-label="Thread name" onClick={(e) => e.stopPropagation()}
            onChange={(e) => setName(e.target.value)}
            onBlur={() => { setRenaming(false); if (name.trim() && name.trim() !== thread.title) void agent.rename(thread.id, name.trim()); }}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Enter") (e.target as HTMLInputElement).blur();
              if (e.key === "Escape") { setName(thread.title); setRenaming(false); }
            }} />
        ) : <span className="kx-agent-thread-title" title={thread.title}>{thread.title}</span>}
        <span className="kx-agent-thread-detail">
          {/* On the desk the subtitle says what the thread is about, not which agent ran it. */}
          <span>{thread.status && thread.status !== "idle" ? STATUS_LABEL[thread.status] : desk ? thread.preview || "No messages yet" : thread.provider ? PROVIDER_LABEL[thread.provider] : "Agent"}</span>
        </span>
        {desk && thread.status === "running" && <span className="kx-desk-progress" role="progressbar" aria-label="Working" />}
      </span>
      <span className="kx-agent-thread-trailing">
        <span className="kx-agent-thread-time">{relativeTime(thread.updatedAt, now)}</span>
        <RowMenu thread={thread} agent={agent} onRename={() => { setName(thread.title); setRenaming(true); }} onDelete={() => setConfirm(true)} />
      </span>
    </div>
  );
}

export function ThreadList({ agent, autoFocusSearch, byState }: { agent: AgentState; autoFocusSearch?: boolean; byState?: boolean }) {
  const [query, setQuery] = useState("");
  const [archived, setArchived] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const now = Date.now();
  const q = query.trim().toLowerCase();
  const visible = useMemo(() => agent.threads.filter((t) => Boolean(t.archived) === archived && (!q || `${t.title} ${t.preview ?? ""}`.toLowerCase().includes(q))), [agent.threads, archived, q]);
  const groups = byState && !archived ? stateGroups(visible, now) : recencyGroups(visible, now);
  const archivedCount = agent.threads.filter((t) => t.archived).length;
  const order = groups.flatMap((g) => g.threads);
  const step = (e: KeyboardEvent<HTMLDivElement>) => {
    const i = order.findIndex((t) => t.id === (e.currentTarget.dataset.thread ?? ""));
    if (e.key === "Enter") { e.preventDefault(); void agent.open(order[i].id); return; }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const next = order[Math.min(order.length - 1, Math.max(0, i + (e.key === "ArrowDown" ? 1 : -1)))];
    if (next) {
      void agent.open(next.id);
      requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(`[data-thread="${next.id}"]`)?.focus());
    }
  };
  return (
    <div className="kx-agent-threadlist">
      <div className="kx-agent-search">
        <Icon name="search" size={14} />
        <input type="search" value={query} placeholder="Search threads" aria-label="Search threads" autoFocus={autoFocusSearch}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" && order[0]) { e.preventDefault(); list.current?.querySelector<HTMLElement>(`[data-thread="${order[0].id}"]`)?.focus(); }
            if (e.key === "Escape" && query) { e.preventDefault(); setQuery(""); }
          }} />
      </div>
      <div ref={list} className="kx-agent-thread-list" role="listbox" aria-label="Threads">
        {!visible.length && (
          <div className="kx-agent-thread-none">
            {q ? <>No thread matches “{query}”. <button type="button" className="kx-agent-link" onClick={() => setQuery("")}>Clear search</button></>
              : archived ? "No archived threads" : "No threads yet. Write a message to start one."}
          </div>
        )}
        {groups.map((group) => (
          <div key={group.label} role="group" aria-label={group.label}>
            <div className="kx-agent-section">{group.label}</div>
            {group.threads.map((thread) => (
              <ThreadRow key={thread.id} thread={thread} agent={agent} selected={thread.id === agent.selected} now={now} onKeyDown={step} desk={byState} />
            ))}
          </div>
        ))}
      </div>
      {(archivedCount > 0 || archived) && (
        <button type="button" className="kx-agent-archive-toggle" onClick={() => setArchived(!archived)}>
          <Icon name={archived ? "arrowLeft" : "archive"} size={14} />
          {archived ? "Back to threads" : `Archived (${archivedCount})`}
        </button>
      )}
    </div>
  );
}
