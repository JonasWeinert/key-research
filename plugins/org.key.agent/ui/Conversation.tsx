// The thread: messages grouped by turn, the agent's answers as Markdown, its thinking folded
// away, and its tool calls as calm rows. The view follows the newest text until the user
// scrolls up; then it stays put and offers a way back. Long threads are virtualised.
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { AgentIcon } from "./AgentIcon";
import { groupable } from "./labels";
import { CopyButton, LinkContext, Markdown, type LinkOpener } from "./markdown";
import { duration, type ApprovalItem, type AssistantItem, type Conversation as Model, type Item, type NoticeItem, type ReasoningItem, type ToolItem, type UserItem } from "./model";
import { ToolGroup, ToolRow } from "./ToolRows";

/** One row of the thread as drawn: a message, a tool row or a folded group of them, a line. */
export type Block =
  | { key: string; kind: "user"; item: UserItem; first: boolean; last: boolean }
  | { key: string; kind: "assistant"; item: AssistantItem; last: boolean }
  | { key: string; kind: "reasoning"; item: ReasoningItem }
  | { key: string; kind: "tool"; item: ToolItem }
  | { key: string; kind: "group"; items: ToolItem[] }
  | { key: string; kind: "decision"; item: ApprovalItem }
  | { key: string; kind: "rule"; label: string }
  | { key: string; kind: "notice"; item: NoticeItem; last: boolean };

/** The thread's items as blocks. Pending questions are drawn above the composer, not here;
 *  answered ones show on their tool row, or as a line when they have none. */
export function toBlocks(items: Item[]): Block[] {
  const blocks: Block[] = [];
  const lastUser = items.findLastIndex((i) => i.kind === "user");
  const lastAssistant = items.findLastIndex((i) => i.kind === "assistant");
  const lastNotice = items.findLastIndex((i) => i.kind === "notice");
  let run: ToolItem[] = [];
  const flush = () => {
    if (run.length >= 2) blocks.push({ key: `g:${run[0].id}`, kind: "group", items: run });
    else if (run.length) blocks.push({ key: `t:${run[0].id}`, kind: "tool", item: run[0] });
    run = [];
  };
  items.forEach((item, index) => {
    if (item.kind === "tool" && groupable(item) && (!run.length || run[0].turn === item.turn)) { run.push(item); return; }
    if (item.kind === "approval" && (item.state === "pending" || item.toolId)) return;
    flush();
    switch (item.kind) {
      case "user": blocks.push({ key: `u:${item.id}`, kind: "user", item, first: !blocks.length, last: index === lastUser }); break;
      case "assistant": if (item.text) blocks.push({ key: `a:${item.id}`, kind: "assistant", item, last: index === lastAssistant }); break;
      case "reasoning": if (item.text.trim()) blocks.push({ key: `r:${item.id}`, kind: "reasoning", item }); break;
      case "tool": blocks.push({ key: `t:${item.id}`, kind: "tool", item }); break;
      case "approval": blocks.push({ key: `d:${item.id}`, kind: "decision", item }); break;
      case "rule": blocks.push({ key: `l:${item.id}`, kind: "rule", label: item.label }); break;
      case "notice": blocks.push({ key: `n:${item.id}`, kind: "notice", item, last: index === lastNotice }); break;
    }
  });
  flush();
  return blocks;
}

/** Keeps the previous block object when nothing in it changed, so its row skips rendering. */
function same(a: Block, b: Block): boolean {
  if (a.kind !== b.kind) return false;
  const x = a as Record<string, unknown>;
  const y = b as Record<string, unknown>;
  for (const key of Object.keys(x)) {
    if (key === "items") {
      const p = x.items as Item[];
      const q = y.items as Item[];
      if (p.length !== q.length || p.some((item, i) => item !== q[i])) return false;
    } else if (x[key] !== y[key]) return false;
  }
  return true;
}
function useStableBlocks(items: Item[]): Block[] {
  const cache = useRef(new Map<string, Block>());
  return useMemo(() => {
    const next = new Map<string, Block>();
    const blocks = toBlocks(items).map((block) => {
      const old = cache.current.get(block.key);
      const kept = old && same(old, block) ? old : block;
      next.set(block.key, kept);
      return kept;
    });
    cache.current = next;
    return blocks;
  }, [items]);
}

const timeOf = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
const dateOf = (at: number) => new Date(at).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** `rewinds`: editing any message rewinds the thread to it (else only the last one is offered). */
export type ThreadActions = { onRetry?: () => void; onEdit?: (text: string, id: string) => void; running: boolean; rewinds?: boolean };

const UserMessage = memo(function UserMessage({ item, last, actions }: { item: UserItem; last: boolean; actions: ThreadActions }) {
  // The text the user wrote; "Attached:" lines become a quiet footnote.
  const [text, attached] = item.text.split(/\n\nAttached:\n/);
  return (
    <div className={`kx-agent-user${item.note ? " is-note" : ""}`}>
      {item.note && <div className="kx-agent-user-label">Your note on a declined step</div>}
      <div className="kx-agent-user-text">{text}</div>
      {attached && <div className="kx-agent-user-attached">{attached.split("\n").map((line) => line.replace(/^- (\[([^\]]*)\]\([^)]*\)|(.*))$/, "$2$3")).join(" · ")}</div>}
      <div className="kx-agent-message-actions is-user">
        <time dateTime={new Date(item.at).toISOString()} title={dateOf(item.at)}>{timeOf(item.at)}</time>
        <CopyButton text={item.text} label="Copy message" />
        {(last || actions.rewinds) && !item.note && !actions.running && actions.onEdit && (
          <button type="button" className="kx-agent-icon is-small" aria-label="Edit and send again" title="Edit and send again" onClick={() => actions.onEdit!(item.text, item.id)}>
            <Icon name="pen" size={14} />
          </button>
        )}
      </div>
    </div>
  );
});

const AssistantMessage = memo(function AssistantMessage({ item, last, actions }: { item: AssistantItem; last: boolean; actions: ThreadActions }) {
  return (
    <div className={`kx-agent-assistant${item.streaming ? " is-streaming" : ""}`}>
      <div className="kx-agent-prose"><Markdown text={item.text} /></div>
      {!item.streaming && (
        <div className="kx-agent-message-actions">
          <CopyButton text={item.text} label="Copy answer" />
          {last && !actions.running && actions.onRetry && (
            <button type="button" className="kx-agent-icon is-small" aria-label="Ask again" title="Ask again" onClick={actions.onRetry}><Icon name="retry" size={14} /></button>
          )}
          <time dateTime={new Date(item.at).toISOString()} title={dateOf(item.at)}>{timeOf(item.at)}</time>
        </div>
      )}
    </div>
  );
});

const Reasoning = memo(function Reasoning({ item }: { item: ReasoningItem }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="kx-agent-reasoning">
      <button type="button" className="kx-agent-tool-row" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="kx-agent-tool-icon"><AgentIcon name="thought" size={14} /></span>
        <span className="kx-agent-tool-text"><span className="kx-agent-tool-words">{item.streaming ? "Thinking" : "Thought"}</span></span>
        <span className="kx-agent-tool-meta">{item.streaming && <span className="kx-agent-spinner" role="img" aria-label="Thinking" />}</span>
        <Icon name="chevronRight" size={12} className="kx-agent-tool-chevron" />
      </button>
      {open && <div className="kx-agent-reasoning-text"><Markdown text={item.text} /></div>}
    </div>
  );
});

function Decision({ item }: { item: ApprovalItem }) {
  return (
    <div className="kx-agent-line">
      <Icon name={item.state === "allow" ? "check" : "close"} size={12} />
      <span>{item.auto ? "Allowed by this thread’s rule" : item.state === "allow" ? "You allowed" : "You declined"}</span>
      <span className="kx-agent-line-target" title={item.title}>{item.title}</span>
    </div>
  );
}

function Notice({ item, last, actions }: { item: NoticeItem; last: boolean; actions: ThreadActions }) {
  if (item.tone === "info") return <div className="kx-agent-line"><Icon name="square" size={10} filled /><span>{item.text}</span></div>;
  return (
    <div className="kx-agent-notice" role="alert">
      <Icon name="warning" size={16} />
      <div className="kx-agent-notice-text"><Markdown text={item.text} /></div>
      {last && !actions.running && actions.onRetry && <button type="button" className="kx-agent-button is-small" onClick={actions.onRetry}>Try again</button>}
    </div>
  );
}

const BlockView = memo(function BlockView({ block, actions }: { block: Block; actions: ThreadActions }) {
  switch (block.kind) {
    case "user": return <UserMessage item={block.item} last={block.last} actions={actions} />;
    case "assistant": return <AssistantMessage item={block.item} last={block.last} actions={actions} />;
    case "reasoning": return <Reasoning item={block.item} />;
    case "tool": return <ToolRow item={block.item} />;
    case "group": return <ToolGroup items={block.items} />;
    case "decision": return <Decision item={block.item} />;
    case "rule": return <div className="kx-agent-line"><Icon name="check" size={12} /><span>Allowed for this thread:</span><span className="kx-agent-line-target">{block.label}</span></div>;
    case "notice": return <Notice item={block.item} last={block.last} actions={actions} />;
  }
});

/** Blocks after which the next starts a new turn, or a new kind of content, get more room. */
const spacing = (block: Block, prev: Block | undefined) => {
  if (!prev) return "is-first";
  if (block.kind === "user") return "is-turn";
  const quiet = (b: Block) => b.kind === "tool" || b.kind === "group" || b.kind === "reasoning" || b.kind === "decision" || b.kind === "rule";
  return quiet(block) && quiet(prev) ? "is-tight" : "";
};

const VIRTUAL_FROM = 120;

function Working({ since }: { since: number | null }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, []);
  return (
    <div className="kx-agent-working" role="status">
      <span className="kx-agent-dots" aria-hidden="true"><i /><i /><i /></span>
      <span>Working</span>
      {since && now - since > 1500 && <span className="kx-agent-working-time">{duration(now - since)}</span>}
    </div>
  );
}

export function Conversation({ model, actions, onOpenLink, empty, waiting }: {
  model: Model; actions: ThreadActions; onOpenLink: LinkOpener; empty?: ReactNode; waiting?: boolean;
}) {
  const blocks = useStableBlocks(model.items);
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const [away, setAway] = useState(false);
  const [unseen, setUnseen] = useState(0);
  const seen = useRef(blocks.length);
  const virtual = blocks.length >= VIRTUAL_FROM;
  const virtualizer = useVirtualizer({
    count: virtual ? blocks.length : 0,
    getScrollElement: () => scroller.current,
    estimateSize: (i) => (blocks[i]?.kind === "assistant" ? 120 : blocks[i]?.kind === "user" ? 64 : 32),
    getItemKey: (i) => blocks[i]?.key ?? i,
    overscan: 8,
  });

  const toBottom = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, []);

  // Follow the newest text while pinned: after every change, and whenever the content
  // grows on its own (a code block highlighted, a row measured).
  useLayoutEffect(() => {
    if (pinned.current) toBottom();
    else if (blocks.length > seen.current) setUnseen(blocks.length - seen.current);
  });
  useEffect(() => {
    const el = content.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => { if (pinned.current) toBottom(); });
    observer.observe(el);
    return () => observer.disconnect();
  }, [toBottom, virtual]);

  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    const atEnd = el.scrollHeight - el.scrollTop - el.clientHeight < 32;
    pinned.current = atEnd;
    if (atEnd) { seen.current = blocks.length; setUnseen(0); }
    setAway(!atEnd);
  };
  // A wheel or key scroll up unpins at once, before the next frame of streaming pulls it down.
  const intent = (up: boolean) => { if (up) { pinned.current = false; setAway(true); seen.current = blocks.length; } };

  const jump = () => {
    pinned.current = true;
    seen.current = blocks.length;
    setUnseen(0);
    setAway(false);
    if (virtual) virtualizer.scrollToIndex(blocks.length - 1, { align: "end" });
    toBottom();
  };

  if (!model.items.length) return <div className="kx-agent-scroll" ref={scroller}>{empty}</div>;
  const rows = virtual ? virtualizer.getVirtualItems() : null;
  return (
    <LinkContext.Provider value={onOpenLink}>
      <div className="kx-agent-stage">
        <div className="kx-agent-scroll" ref={scroller} onScroll={onScroll}
          onWheel={(e) => intent(e.deltaY < 0)}
          onKeyDown={(e) => intent(e.key === "ArrowUp" || e.key === "PageUp" || e.key === "Home")}>
          <div ref={content} className="kx-agent-items" role="log" aria-live="polite" aria-relevant="additions" aria-label="Conversation" aria-busy={model.running}>
            {rows ? (
              <div style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
                {rows.map((row) => {
                  const block = blocks[row.index];
                  return (
                    <div key={row.key} data-index={row.index} ref={virtualizer.measureElement} className={`kx-agent-block ${spacing(block, blocks[row.index - 1])}`}
                      style={{ position: "absolute", top: 0, left: 0, right: 0, transform: `translateY(${row.start}px)` }}>
                      <BlockView block={block} actions={actions} />
                    </div>
                  );
                })}
              </div>
            ) : blocks.map((block, i) => (
              <div key={block.key} className={`kx-agent-block ${spacing(block, blocks[i - 1])}`}><BlockView block={block} actions={actions} /></div>
            ))}
            {model.running && !waiting && <Working since={model.turnStartedAt} />}
          </div>
        </div>
        {away && (
          <button type="button" className="kx-agent-jump" onClick={jump} aria-label={unseen ? `Jump to latest, ${unseen} new` : "Jump to latest"}>
            <Icon name="arrowRight" size={12} className="is-down" />
            <span>{unseen ? `${unseen} new` : "Latest"}</span>
          </button>
        )}
      </div>
    </LinkContext.Provider>
  );
}
