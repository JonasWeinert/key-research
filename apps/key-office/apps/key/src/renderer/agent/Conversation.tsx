import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { Icon, type IconName } from "../icons";
import type { Conversation as Model, Item, ToolKind } from "./model";

const TOOL_ICON: Record<ToolKind, IconName> = { command: "chip", fileChange: "pen", tool: "puzzle" };
const ASK: Record<ToolKind, string> = { command: "Run this command?", fileChange: "Change this file?", tool: "Use this tool?" };

/** Paragraphs, fenced code and inline code: enough for agent answers, no HTML. */
export function AgentText({ text }: { text: string }) {
  const parts = text.split(/```[^\n]*\n?/);
  return (
    <>
      {parts.map((part, index) =>
        index % 2 ? (
          <pre key={index} className="kx-agent-code"><code>{part.replace(/\n$/, "")}</code></pre>
        ) : (
          part.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean).map((paragraph, i) => (
            <p key={`${index}-${i}`}>
              {paragraph.split(/(`[^`\n]+`)/).map((span, j) => (span.startsWith("`") && span.endsWith("`") && span.length > 2 ? <code key={j}>{span.slice(1, -1)}</code> : <Fragment key={j}>{span}</Fragment>))}
            </p>
          ))
        ),
      )}
    </>
  );
}

function ToolRow({ item }: { item: Extract<Item, { kind: "tool" }> }) {
  const [open, setOpen] = useState(false);
  const status = item.status === "running" ? "Running" : item.status === "completed" ? "Done" : item.status === "declined" ? "Declined" : "Failed";
  return (
    <div className={`kx-agent-tool is-${item.status}`}>
      <button className="kx-agent-tool-row" aria-expanded={open} onClick={() => setOpen(!open)} disabled={!item.output}>
        <Icon name={TOOL_ICON[item.tool]} size={14} />
        <span className="kx-agent-tool-title" title={item.title}>{item.title || "Tool"}</span>
        <span className="kx-agent-tool-status">{status}</span>
        {item.output ? <Icon name={open ? "chevronDown" : "chevronRight"} size={12} /> : <span className="kx-agent-tool-spacer" />}
      </button>
      {open && item.output && <pre className="kx-agent-output">{item.output}</pre>}
    </div>
  );
}

export function ApprovalCard({ item, hasTool, onRespond }: { item: Extract<Item, { kind: "approval" }>; hasTool?: boolean; onRespond: (decision: "allow" | "deny") => void }) {
  const allow = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (item.state === "pending") allow.current?.focus({ preventScroll: true }); }, [item.state]);
  // An answered approval shows on its tool row; one without a row keeps a line of its own.
  if (item.state !== "pending") {
    if (hasTool) return null;
    return (
      <div className="kx-agent-decided">
        <Icon name={item.state === "allow" ? "check" : "close"} size={12} />
        <span>{item.state === "allow" ? "Allowed" : "Declined"}</span>
        <span className="kx-agent-decided-title" title={item.title}>{item.title}</span>
      </div>
    );
  }
  return (
    <section className="kx-agent-approval" role="group" aria-label={ASK[item.tool]}>
      <header>
        <Icon name={TOOL_ICON[item.tool]} size={16} />
        <span>{ASK[item.tool]}</span>
      </header>
      <pre className="kx-agent-approval-target">{item.title}</pre>
      {item.detail && <p className="kx-agent-approval-detail">{item.detail}</p>}
      {item.cwd && <p className="kx-agent-approval-cwd" title={item.cwd}>In {item.cwd}</p>}
      <footer>
        <button className="kx-agent-button" onClick={() => onRespond("deny")}>Decline</button>
        <button ref={allow} className="kx-agent-button is-primary" onClick={() => onRespond("allow")}>Allow once</button>
      </footer>
    </section>
  );
}

export function Conversation({ model, onRespond, empty }: { model: Model; onRespond: (requestId: string, decision: "allow" | "deny") => void; empty?: ReactNode }) {
  const end = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const last = model.items.at(-1);
  const signature = `${model.items.length}:${last && "text" in last ? last.text.length : 0}:${model.running}`;
  useEffect(() => { if (pinned.current) end.current?.scrollIntoView?.({ block: "end" }); }, [signature]);
  const tools = new Set(model.items.flatMap((item) => (item.kind === "tool" ? [item.title] : [])));
  if (!model.items.length) return <div className="kx-agent-scroll">{empty}</div>;
  return (
    <div className="kx-agent-scroll" ref={scroller} onScroll={(e) => {
      const el = e.currentTarget;
      pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    }}>
      <div className="kx-agent-items" role="log" aria-live="polite" aria-label="Conversation">
        {model.items.map((item) => {
          switch (item.kind) {
            case "user":
              return <div key={item.id} className="kx-agent-user"><AgentText text={item.text} /></div>;
            case "assistant":
              return <div key={item.id} className={`kx-agent-assistant${item.streaming ? " is-streaming" : ""}`}><AgentText text={item.text} /></div>;
            case "reasoning":
              return <details key={item.id} className="kx-agent-reasoning"><summary>Thinking</summary><p>{item.text}</p></details>;
            case "tool":
              return <ToolRow key={item.id} item={item} />;
            case "approval":
              return <ApprovalCard key={item.id} item={item} hasTool={tools.has(item.title)} onRespond={(decision) => onRespond(item.id, decision)} />;
            case "notice":
              return (
                <div key={item.id} className={`kx-agent-notice is-${item.tone}`} role={item.tone === "error" ? "alert" : undefined}>
                  {item.tone === "error" && <Icon name="warning" size={14} />}
                  <span><AgentText text={item.text} /></span>
                </div>
              );
          }
        })}
        {model.running && !model.items.some((item) => item.kind === "approval" && item.state === "pending") && (
          <div className="kx-agent-working" role="status"><span className="kx-agent-dot" />Working</div>
        )}
        <div ref={end} />
      </div>
    </div>
  );
}
