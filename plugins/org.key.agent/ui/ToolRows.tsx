// Tool calls in a thread: one calm row each (icon, words, duration, status), expandable to
// the full input and output. Consecutive reads and searches fold into one row. Rows have a
// fixed height whatever their status, so a call finishing never moves the thread.
//
// A turn's steps fold into one trace (Trace): "Worked for 12 s · searched twice, read 3, 1
// change", which opens into groups by purpose (Looked, Read, Changed, Couldn't). Each step
// shows Key's objects (queries with hits, sources with pages, how a change was allowed), and
// its Details the raw call and output. While the turn runs, a live strip says what it does.
import { memo, useEffect, useState, type ReactNode } from "react";
import "./agent-perms.css";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { AgentIcon, type AgentIconName } from "./AgentIcon";
import { allowedBy, describe, groupLabel, pagesOf, purpose, PURPOSE_LABEL, queryOfItem, type Purpose, type ToolClass } from "./labels";
import { duration, type ReasoningItem, type ToolItem } from "./model";
import { Markdown } from "./markdown";
import { CopyButton } from "./markdown";
import { Waiting } from "../../../apps/key-office/apps/key/src/renderer/motion";

export const CLASS_ICON: Record<ToolClass, AgentIconName> = {
  read: "doc", search: "search", edit: "pen", run: "terminal", web: "globe", key: "key", plan: "checklist", tool: "puzzle",
};
const OUTPUT_LINES = 24;

/** Long output shows its first lines, then all of it on request. */
export function Output({ text, label = "Output" }: { text: string; label?: string }) {
  const [all, setAll] = useState(false);
  const lines = text.replace(/\n$/, "").split("\n");
  const long = lines.length > OUTPUT_LINES || text.length > 6000;
  const shown = all || !long ? text.replace(/\n$/, "") : lines.slice(0, OUTPUT_LINES).join("\n").slice(0, 6000);
  return (
    <div className="kx-agent-output">
      <div className="kx-agent-output-bar"><span>{label}</span><CopyButton text={text} label={`Copy ${label.toLowerCase()}`} /></div>
      <pre>{shown}</pre>
      {long && (
        <button type="button" className="kx-agent-output-more" onClick={() => setAll(!all)}>
          {all ? "Show less" : `Show all ${lines.length.toLocaleString()} lines`}
        </button>
      )}
    </div>
  );
}

function Arguments({ input }: { input: Record<string, unknown> }) {
  const entries = Object.entries(input).filter(([key]) => key !== "workspaceId" && key !== "windowId");
  if (!entries.length) return null;
  return (
    <dl className="kx-agent-args">
      {entries.map(([key, value]) => (
        <div key={key}>
          <dt>{key}</dt>
          <dd>{typeof value === "string" ? value : JSON.stringify(value)}</dd>
        </div>
      ))}
    </dl>
  );
}

function Status({ item }: { item: ToolItem }) {
  if (item.status === "running") return <Waiting size={12} className="kx-agent-spinner" role="img" aria-label="Running" />;
  if (item.status === "failed") return <span className="kx-agent-tool-flag is-failed">Failed</span>;
  if (item.status === "declined") return <span className="kx-agent-tool-flag">Declined</span>;
  if (item.decision === "auto") return <span className="kx-agent-tool-flag" title="Allowed by a rule for this thread">Auto-allowed</span>;
  if (item.decision === "allow") return <span className="kx-agent-tool-flag" title="You allowed this">Allowed</span>;
  return null;
}

function elapsed(item: ToolItem): string | null {
  const start = item.call?.startedAt ?? item.at;
  const end = item.call?.endedAt ?? item.endedAt;
  return end && end >= start ? duration(end - start) : null;
}

export function Details({ item }: { item: ToolItem }) {
  const label = describe(item);
  const parts: ReactNode[] = [];
  if (item.call) {
    parts.push(<div key="a" className="kx-agent-tool-target"><span className="kx-agent-caption">Action</span><code>{item.call.name}</code></div>);
    parts.push(<Arguments key="b" input={item.call.input} />);
    if (item.call.error) parts.push(<p key="e" className="kx-agent-tool-error">{item.call.error}</p>);
    if (item.call.output) parts.push(<Output key="o" text={item.call.output} label="Result" />);
  } else {
    parts.push(
      <div key="t" className="kx-agent-tool-target">
        <span className="kx-agent-caption">{label.cls === "run" || item.tool === "command" ? "Command" : label.cls === "edit" ? "Files" : "Call"}</span>
        <code>{label.full}</code>
        <CopyButton text={label.full} label="Copy" />
      </div>,
    );
    if (item.detail && item.detail !== label.full) parts.push(<p key="d" className="kx-agent-tool-detail">{item.detail}</p>);
    if (item.output) parts.push(<Output key="o" text={item.output} />);
  }
  return <div className="kx-agent-tool-details">{parts}</div>;
}

export const ToolRow = memo(function ToolRow({ item, nested }: { item: ToolItem; nested?: boolean }) {
  const [open, setOpen] = useState(false);
  const label = describe(item);
  const time = elapsed(item);
  const failed = item.status === "failed" || (item.call && !item.call.ok);
  return (
    <div className={`kx-agent-tool is-${item.status}${failed ? " is-failed" : ""}${nested ? " is-nested" : ""}`} data-tool={label.cls}>
      <button type="button" className="kx-agent-tool-row" aria-expanded={open} onClick={() => setOpen(!open)} title={label.full}>
        <span className="kx-agent-tool-icon"><AgentIcon name={failed ? "warning" : CLASS_ICON[label.cls]} size={14} /></span>
        <span className="kx-agent-tool-text">
          <span className="kx-agent-tool-words">{label.text}</span>
          {label.code && <code className="kx-agent-tool-code">{label.code}</code>}
        </span>
        <span className="kx-agent-tool-meta">
          <Status item={failed && item.status !== "failed" ? { ...item, status: "failed" } : item} />
          {time && item.status !== "running" && <span className="kx-agent-tool-time">{time}</span>}
        </span>
        <Icon name="chevronRight" size={12} className="kx-agent-tool-chevron" />
      </button>
      {open && <Details item={item} />}
    </div>
  );
});

/** Several reads and searches in a row: "Read 4 files, searched twice". */
export const ToolGroup = memo(function ToolGroup({ items }: { items: ToolItem[] }) {
  const [open, setOpen] = useState(false);
  const first = items[0].at;
  const last = Math.max(...items.map((i) => i.endedAt ?? i.at));
  return (
    <div className="kx-agent-tool is-group">
      <button type="button" className="kx-agent-tool-row" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="kx-agent-tool-icon"><AgentIcon name={items.some((i) => describe(i).cls === "search") ? "search" : "doc"} size={14} /></span>
        <span className="kx-agent-tool-text"><span className="kx-agent-tool-words">{groupLabel(items)}</span></span>
        <span className="kx-agent-tool-meta"><span className="kx-agent-tool-time">{duration(last - first)}</span></span>
        <Icon name="chevronRight" size={12} className="kx-agent-tool-chevron" />
      </button>
      {open && <div className="kx-agent-tool-children">{items.map((item) => <ToolRow key={item.id} item={item} nested />)}</div>}
    </div>
  );
});

/** "searched 2 times, read 3, 1 change, 1 couldn’t". */
export function traceTally(items: ToolItem[]): string {
  const by = (p: Purpose) => items.filter((i) => purpose(i) === p).length;
  const looked = by("looked");
  const read = by("read");
  const changed = by("changed");
  const failed = by("failed");
  return [
    looked ? `searched ${looked === 1 ? "once" : looked === 2 ? "twice" : `${looked} times`}` : null,
    read ? `read ${read}` : null,
    changed ? `${changed} ${changed === 1 ? "change" : "changes"}` : null,
    failed ? `${failed} couldn’t` : null,
  ].filter(Boolean).join(", ");
}

/** One step in Key's terms: words, the query's hits or the pages read, how it was allowed. */
export const TraceStep = memo(function TraceStep({ item }: { item: ToolItem }) {
  const [open, setOpen] = useState(false);
  const label = describe(item);
  const p = purpose(item);
  const pages = pagesOf(item.call?.input);
  const query = queryOfItem(item);
  const allowed = p === "changed" || item.decision ? allowedBy(item) ?? (p === "changed" ? "Allowed by default" : null) : null;
  const reason = p === "failed" ? (item.call?.error ?? (item.status === "declined" ? "Declined" : item.output.split("\n").find((l) => l.trim())?.slice(0, 160) ?? null)) : null;
  const time = elapsed(item);
  return (
    <li className={`kx-agent-step is-${p}`}>
      <div className="kx-agent-step-row">
        <span className="kx-agent-step-icon"><AgentIcon name={p === "failed" ? "warning" : CLASS_ICON[label.cls]} size={12} /></span>
        <span className="kx-agent-step-text">
          <span className="kx-agent-step-words">{label.text}</span>
          {label.code && <code className="kx-agent-tool-code">{label.code}</code>}
          {pages && <span className="kx-agent-step-meta">{pages}</span>}
          {query && item.call?.count !== null && item.call?.count !== undefined && !label.text.includes("—") && <span className="kx-agent-step-meta">{item.call.count} hits</span>}
          {allowed && <span className="kx-agent-step-via">{allowed}</span>}
        </span>
        {item.status === "running" ? <Waiting size={12} className="kx-agent-spinner" role="img" aria-label="Running" /> : time && <span className="kx-agent-tool-time">{time}</span>}
        <button type="button" className="kx-agent-link kx-agent-step-details" aria-expanded={open} onClick={() => setOpen(!open)}>Details</button>
      </div>
      {reason && <p className="kx-agent-step-reason">{reason}</p>}
      {open && <Details item={item} />}
    </li>
  );
});

/** "Reasoning": its first line as a preview, the rest on request. */
export const ReasoningPreview = memo(function ReasoningPreview({ item }: { item: ReasoningItem }) {
  const [open, setOpen] = useState(false);
  const first = item.text.split("\n").map((l) => l.replace(/^[#*_>\s-]+|[*_]+$/g, "").trim()).find(Boolean) ?? "";
  return (
    <div className="kx-agent-reasoning-preview">
      <button type="button" className="kx-agent-step-row" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="kx-agent-step-icon"><AgentIcon name="thought" size={12} /></span>
        <span className="kx-agent-step-words">Reasoning</span>
        {!open && <span className="kx-agent-reasoning-line">{first}</span>}
        <Icon name="chevronRight" size={12} className="kx-agent-tool-chevron" />
      </button>
      {open && <div className="kx-agent-reasoning-text"><Markdown text={item.text} /></div>}
    </div>
  );
});

const ORDER: Purpose[] = ["looked", "read", "changed", "failed"];
const defaultExpanded = () => { try { return localStorage.getItem("key.agent.threads.stepsExpanded") === "true"; } catch { return false; } };

/** A turn's work as one line that opens into its steps, grouped by purpose. */
export const Trace = memo(function Trace({ items, reasoning, running, elapsed = null }: { items: ToolItem[]; reasoning: ReasoningItem[]; running: boolean; elapsed?: number | null }) {
  const [open, setOpen] = useState(defaultExpanded);
  const start = Math.min(...items.map((i) => i.call?.startedAt ?? i.at), ...reasoning.map((r) => r.at));
  const end = Math.max(...items.map((i) => i.call?.endedAt ?? i.endedAt ?? i.at), ...reasoning.map((r) => r.at));
  const tally = traceTally(items);
  const failed = items.some((i) => purpose(i) === "failed");
  return (
    <div className={`kx-agent-trace${failed ? " has-failed" : ""}`}>
      <button type="button" className="kx-agent-trace-summary" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="chevronRight" size={12} className="kx-agent-tool-chevron" />
        <span className="kx-agent-trace-words">{running ? "Working" : `Worked for ${duration(elapsed ?? Math.max(0, end - start))}`}</span>
        {tally && <span className="kx-agent-trace-tally">· {tally}</span>}
      </button>
      {open && (
        <div className="kx-agent-trace-body">
          {reasoning.filter((r) => r.text.trim()).map((r) => <ReasoningPreview key={r.id} item={r} />)}
          {ORDER.map((p) => {
            const steps = items.filter((i) => purpose(i) === p);
            if (!steps.length) return null;
            return (
              <section key={p} className={`kx-agent-trace-group is-${p}`} aria-label={PURPOSE_LABEL[p]}>
                <h4>{PURPOSE_LABEL[p]} <span>{steps.length}</span></h4>
                <ul>{steps.map((item) => <TraceStep key={item.id} item={item} />)}</ul>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
});

/** While a turn runs: the current step, how many are done, and Stop. */
export function LiveStrip({ items, since, onStop }: { items: ToolItem[]; since: number | null; onStop?: () => void }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, []);
  const current = items.findLast((i) => i.status === "running");
  const done = items.filter((i) => i.status !== "running").length;
  const last = items.findLast((i) => i.status !== "running");
  return (
    <div className="kx-agent-live" role="status" aria-live="polite">
      <Waiting kind="agent" className="kx-agent-dots" />
      <span className="kx-agent-live-now">{current ? describe(current).text : last ? "Thinking about the next step" : "Starting"}</span>
      {done > 0 && <span className="kx-agent-live-done" title={last ? `Last: ${describe(last).text}` : undefined}>{done} done</span>}
      {since && now - since > 1500 && <span className="kx-agent-working-time">{duration(now - since)}</span>}
      <span className="kx-agent-spring" />
      {onStop && <button type="button" className="kx-agent-button is-small" onClick={onStop}>Stop</button>}
    </div>
  );
}
