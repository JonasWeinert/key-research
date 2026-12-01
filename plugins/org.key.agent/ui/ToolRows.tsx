// Tool calls in a thread: one calm row each (icon, words, duration, status), expandable to
// the full input and output. Consecutive reads and searches fold into one row. Rows have a
// fixed height whatever their status, so a call finishing never moves the thread.
import { memo, useState, type ReactNode } from "react";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { AgentIcon, type AgentIconName } from "./AgentIcon";
import { describe, groupLabel, type ToolClass } from "./labels";
import { duration, type ToolItem } from "./model";
import { CopyButton } from "./markdown";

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
  if (item.status === "running") return <span className="kx-agent-spinner" role="img" aria-label="Running" />;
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

function Details({ item }: { item: ToolItem }) {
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
