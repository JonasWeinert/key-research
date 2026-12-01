// The question the agent is waiting on, pinned above the composer so it can never scroll
// away: what will happen, its target, a preview (the diff, the command, Key's arguments), and
// Allow once (Return), Allow for this thread, or Decline (Esc) with an optional note.
import { useEffect, useRef, useState } from "react";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { AgentIcon } from "./AgentIcon";
import { DiffBody } from "./Panes";
import type { ApprovalItem, Diff } from "./model";

export type ApprovalAnswer = { decision: "allow" | "deny"; scope?: "once" | "thread"; note?: string };

const base = (path: string) => path.split("/").pop() || path;

/** The card's question and what "allow for this thread" would cover. */
export function question(item: ApprovalItem): { ask: string; target: string | null; mono: boolean; thread: string | null } {
  if (item.tool === "fileChange") {
    const path = /^[A-Za-z]+\s+(\/?\S.*)$/.exec(item.title)?.[1] ?? item.detail?.split(/,\s*/)[0] ?? null;
    return { ask: path ? `Edit ${base(path)}?` : "Edit files?", target: path ?? item.title, mono: true, thread: "Allow all edits in this thread" };
  }
  if (item.tool === "command") {
    const program = item.title.trim().split(/\s+/)[0]?.split("/").pop() ?? "";
    return { ask: "Run this command?", target: item.title, mono: true, thread: program ? `Allow ${program} commands in this thread` : null };
  }
  if (item.action) return { ask: `${item.title}?`, target: null, mono: false, thread: item.destructive ? null : `Allow “${item.title}” in this thread` };
  return { ask: item.title.endsWith("?") ? item.title : `Allow ${item.title}?`, target: null, mono: false, thread: `Allow ${item.title} in this thread` };
}

function Preview({ item, diffs }: { item: ApprovalItem; diffs: Diff[] }) {
  const diff = diffs.filter((d) => d.itemId === item.toolId || d.itemId === item.id);
  if (diff.length) return <div className="kx-agent-approval-preview">{diff.map((d) => <DiffBody key={d.path} diff={d} limit={40} />)}</div>;
  if (item.input && Object.keys(item.input).length) {
    const entries = Object.entries(item.input).filter(([key]) => key !== "workspaceId" && key !== "windowId");
    if (!entries.length) return null;
    return (
      <dl className="kx-agent-args is-card">
        {entries.map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{typeof value === "string" ? value : JSON.stringify(value)}</dd></div>)}
      </dl>
    );
  }
  return null;
}

export function ApprovalCard({ item, diffs, index, count, onAnswer, autoFocus = true }: {
  item: ApprovalItem; diffs: Diff[]; index: number; count: number; onAnswer: (answer: ApprovalAnswer) => void; autoFocus?: boolean;
}) {
  const allow = useRef<HTMLButtonElement>(null);
  const card = useRef<HTMLElement>(null);
  const [noting, setNoting] = useState(false);
  const [note, setNote] = useState("");
  const q = question(item);
  useEffect(() => {
    if (!autoFocus) return;
    // Take focus only from nothing in particular: never from a message being written.
    const active = document.activeElement as HTMLElement | null;
    const busy = active && (active.tagName === "TEXTAREA" || active.tagName === "INPUT") && (active as HTMLTextAreaElement).value;
    if (!busy) allow.current?.focus({ preventScroll: true });
  }, [item.id, autoFocus]);
  const decline = () => onAnswer({ decision: "deny", ...(note.trim() ? { note: note.trim() } : {}) });
  const detail = item.action ? item.detail?.split("\n").filter((line) => line && !line.startsWith("{") && line !== item.action && !/^\s|^}/.test(line))[0] : item.detail;
  return (
    <section
      ref={card}
      className={`kx-agent-approval${item.destructive ? " is-destructive" : ""}`}
      role="alertdialog"
      aria-label={q.ask}
      aria-describedby={`${item.id}-target`}
      onKeyDown={(e) => {
        const inNote = (e.target as HTMLElement).tagName === "TEXTAREA";
        if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); if (inNote && note === "") setNoting(false); else decline(); }
        else if (e.key === "Enter" && !e.shiftKey && !inNote && (e.target as HTMLElement).tagName !== "BUTTON") { e.preventDefault(); onAnswer({ decision: "allow", scope: "once" }); }
        else if (e.key === "Enter" && inNote && (e.metaKey || !e.shiftKey)) { e.preventDefault(); decline(); }
      }}
    >
      <header>
        <span className="kx-agent-approval-icon"><AgentIcon name={item.destructive ? "warning" : item.tool === "command" ? "terminal" : item.tool === "fileChange" ? "pen" : "key"} size={16} /></span>
        <span className="kx-agent-approval-ask">{q.ask}</span>
        {count > 1 && <span className="kx-agent-approval-count">{index + 1} of {count}</span>}
      </header>
      <div className="kx-agent-approval-body">
      {q.target && <div id={`${item.id}-target`} className={`kx-agent-approval-target${q.mono ? " is-mono" : ""}`} title={q.target}>{q.target}</div>}
      {detail && <p className="kx-agent-approval-detail">{detail}</p>}
      {item.destructive && <p className="kx-agent-approval-warning"><Icon name="warning" size={12} />This can’t be undone.</p>}
      <Preview item={item} diffs={diffs} />
      {(item.cwd || !noting) && (
        <div className="kx-agent-approval-meta">
          {item.cwd && <span className="kx-agent-approval-cwd" title={item.cwd}>In {item.cwd.replace(/^\/Users\/[^/]+/, "~")}</span>}
          <span className="kx-agent-spring" />
          {!noting && <button type="button" className="kx-agent-link" onClick={() => setNoting(true)}>Add a note…</button>}
        </div>
      )}
      {noting && (
        <textarea className="kx-agent-approval-note" autoFocus rows={2} value={note} placeholder="Tell the agent what to do instead (optional)" aria-label="Note to the agent" onChange={(e) => setNote(e.target.value)} />
      )}
      </div>
      <footer>
        <button type="button" className="kx-agent-button" onClick={decline} title="Decline (Esc)">{note.trim() ? "Decline with note" : "Decline"}</button>
        {q.thread && !noting && (
          <button type="button" className="kx-agent-button" title={q.thread} onClick={() => onAnswer({ decision: "allow", scope: "thread" })}>Allow for thread</button>
        )}
        {!noting && <button ref={allow} type="button" className="kx-agent-button is-primary" title="Allow once (Return)" onClick={() => onAnswer({ decision: "allow", scope: "once" })}>Allow once</button>}
      </footer>
    </section>
  );
}
