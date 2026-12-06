// The agent window's side panes: the thread's changes as unified diffs with word-level
// highlights, and the commands it ran with their output in ANSI colour.
import { memo, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { AgentIcon } from "./AgentIcon";
import { CopyButton } from "./markdown";
import { commandRuns, duration, type Conversation, type Diff, type Snapshot, type ToolItem } from "./model";
import { Waiting } from "../../../apps/key-office/apps/key/src/renderer/motion";

type Line = { kind: "add" | "del" | "ctx" | "hunk"; text: string; old: number | null; new: number | null; words?: ReactNode };

const TOKEN = /\s+|\w+|[^\w\s]/g;
/** Marks the words that differ between a removed and an added line (longest common subsequence of tokens). */
export function wordDiff(before: string, after: string): [ReactNode, ReactNode] {
  const a = before.match(TOKEN) ?? [];
  const b = after.match(TOKEN) ?? [];
  if (a.length * b.length > 40_000) return [before, after];
  const table = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) table[i][j] = a[i] === b[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
  const left: ReactNode[] = [];
  const right: ReactNode[] = [];
  let i = 0;
  let j = 0;
  const push = (list: ReactNode[], text: string, changed: boolean) => list.push(changed ? <mark key={list.length}>{text}</mark> : text);
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { push(left, a[i++], false); push(right, b[j++], false); }
    else if (table[i + 1][j] >= table[i][j + 1]) push(left, a[i++], true);
    else push(right, b[j++], true);
  }
  while (i < a.length) push(left, a[i++], true);
  while (j < b.length) push(right, b[j++], true);
  return [left, right];
}

export function parsePatch(patch: string): { lines: Line[]; added: number; removed: number } {
  const lines: Line[] = [];
  let old = 0;
  let neu = 0;
  let added = 0;
  let removed = 0;
  for (const raw of patch.split("\n")) {
    if (raw.startsWith("+++") || raw.startsWith("---") || raw.startsWith("diff ") || raw.startsWith("index ")) continue;
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(raw);
    if (hunk) { old = Number(hunk[1]); neu = Number(hunk[2]); lines.push({ kind: "hunk", text: hunk[3].trim(), old: null, new: null }); continue; }
    if (raw.startsWith("+")) { lines.push({ kind: "add", text: raw.slice(1), old: null, new: neu++ }); added++; }
    else if (raw.startsWith("-")) { lines.push({ kind: "del", text: raw.slice(1), old: old++, new: null }); removed++; }
    else if (raw.startsWith(" ") || (raw === "" && lines.length)) lines.push({ kind: "ctx", text: raw.slice(1), old: old++, new: neu++ });
  }
  while (lines.at(-1)?.kind === "ctx" && lines.at(-1)?.text === "") lines.pop();
  // Pair each run of removed lines with the added run after it for word highlights.
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].kind !== "del") continue;
    let d = i;
    while (lines[d]?.kind === "del") d++;
    let e = d;
    while (lines[e]?.kind === "add") e++;
    const pairs = Math.min(d - i, e - d);
    for (let k = 0; k < pairs; k++) {
      const [l, r] = wordDiff(lines[i + k].text, lines[d + k].text);
      lines[i + k].words = l;
      lines[d + k].words = r;
    }
    i = e - 1;
  }
  return { lines, added, removed };
}

export const DiffBody = memo(function DiffBody({ diff, limit }: { diff: Diff; limit?: number }) {
  const [all, setAll] = useState(false);
  const { lines } = useMemo(() => parsePatch(diff.patch), [diff.patch]);
  const shown = limit && !all ? lines.slice(0, limit) : lines;
  return (
    <div className="kx-agent-diff-body" role="table" aria-label={`Changes to ${diff.path}`}>
      {shown.map((line, i) => (
        line.kind === "hunk" ? (
          <div key={i} className="kx-agent-diff-line is-hunk" role="row"><span className="kx-agent-diff-hunk">{line.text || "⋯"}</span></div>
        ) : (
          <div key={i} className={`kx-agent-diff-line is-${line.kind}`} role="row">
            <span className="kx-agent-diff-num" aria-hidden="true">{line.old ?? ""}</span>
            <span className="kx-agent-diff-num" aria-hidden="true">{line.new ?? ""}</span>
            <span className="kx-agent-diff-sign" aria-label={line.kind === "add" ? "Added" : line.kind === "del" ? "Removed" : undefined}>{line.kind === "add" ? "+" : line.kind === "del" ? "−" : ""}</span>
            <span className="kx-agent-diff-text">{line.words ?? line.text}{"\n"}</span>
          </div>
        )
      ))}
      {limit && lines.length > limit && (
        <button type="button" className="kx-agent-output-more" onClick={() => setAll(!all)}>{all ? "Show less" : `Show all ${lines.length} lines`}</button>
      )}
    </div>
  );
});

/** Revert, for a change whose file Key kept a copy of. The first press asks; the second puts
 *  the file back as it was before this change (a file the agent created is removed). */
function RevertButton({ snapshot, onRevert }: { snapshot: Snapshot; onRevert: (snapshot: string) => void }) {
  const [asking, setAsking] = useState(false);
  if (snapshot.reverted) return <span className="kx-agent-diff-dir">Reverted</span>;
  const what = snapshot.existed ? "Put this file back as it was before this change" : "Remove this file the agent created";
  return asking ? (
    <button type="button" className="kx-agent-button is-small" title={what} autoFocus onBlur={() => setAsking(false)}
      onClick={() => { setAsking(false); onRevert(snapshot.snapshot); }}>{snapshot.existed ? "Revert file?" : "Remove file?"}</button>
  ) : (
    <button type="button" className="kx-agent-icon is-small" aria-label="Revert file" title={what} onClick={() => setAsking(true)}>
      <Icon name="retry" size={14} />
    </button>
  );
}

function DiffFile({ diff, snapshot, onRevert }: { diff: Diff; snapshot?: Snapshot | null; onRevert?: (snapshot: string) => void }) {
  const [open, setOpen] = useState(true);
  const { added, removed } = useMemo(() => parsePatch(diff.patch), [diff.patch]);
  const name = diff.path.split("/").pop() ?? diff.path;
  const dir = diff.path.split("/").slice(0, -1).join("/");
  return (
    <section className="kx-agent-diff" aria-label={diff.path}>
      <header>
        <button type="button" className="kx-agent-diff-toggle" aria-expanded={open} onClick={() => setOpen(!open)} title={diff.path}>
          <Icon name="chevronRight" size={12} className="kx-agent-tool-chevron" />
          <Icon name="file" size={14} />
          <span className="kx-agent-diff-name">{name}</span>
          {dir && <span className="kx-agent-diff-dir">{dir}</span>}
        </button>
        <span className="kx-agent-diff-stat"><span className="is-add">+{added}</span><span className="is-del">−{removed}</span></span>
        <CopyButton text={diff.patch} label="Copy patch" />
        {snapshot && onRevert && <RevertButton snapshot={snapshot} onRevert={onRevert} />}
      </header>
      {open && <DiffBody diff={diff} />}
    </section>
  );
}

export function DiffView({ diffs, snapshotOf, onRevert }: { diffs: Diff[]; snapshotOf?: (diff: Diff) => Snapshot | null; onRevert?: (snapshot: string) => void }) {
  if (!diffs.length) return <Empty icon="file" title="No changes yet" text="Files the agent edits in this thread appear here as diffs." />;
  const total = diffs.reduce((sum, d) => { const p = parsePatch(d.patch); return { added: sum.added + p.added, removed: sum.removed + p.removed }; }, { added: 0, removed: 0 });
  return (
    <div className="kx-agent-diffs">
      <div className="kx-agent-pane-summary">
        <span>{diffs.length === 1 ? "1 file changed" : `${diffs.length} files changed`}</span>
        <span className="kx-agent-diff-stat"><span className="is-add">+{total.added}</span><span className="is-del">−{total.removed}</span></span>
      </div>
      {diffs.map((diff) => <DiffFile key={`${diff.itemId}:${diff.path}`} diff={diff} snapshot={snapshotOf?.(diff)} onRevert={onRevert} />)}
    </div>
  );
}

export function Empty({ icon, title, text, action }: { icon: Parameters<typeof AgentIcon>[0]["name"]; title: string; text: string; action?: ReactNode }) {
  return (
    <div className="kx-agent-empty is-quiet">
      <span className="kx-agent-empty-tile"><AgentIcon name={icon} size={20} /></span>
      <h3>{title}</h3>
      <p>{text}</p>
      {action}
    </div>
  );
}

// ANSI SGR colours: 30–37 / 90–97 foreground, 1 bold, 2 dim, 3 italic, 4 underline, 0 reset.
const COLOURS = ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white"];
/** Command output with its ANSI colours as classes (agent.css maps them to theme tokens). */
export function ansi(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  const parts = text.split(/\x1b\[([\d;]*)m/);
  let classes: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    if (i % 2) {
      const codes = parts[i] ? parts[i].split(";").map(Number) : [0];
      for (const code of codes) {
        if (code === 0) classes = [];
        else if (code === 1) classes.push("is-bold");
        else if (code === 2) classes.push("is-dim");
        else if (code === 3) classes.push("is-italic");
        else if (code === 4) classes.push("is-underline");
        else if (code === 39) classes = classes.filter((c) => !c.startsWith("fg-"));
        else if ((code >= 30 && code <= 37) || (code >= 90 && code <= 97)) classes = [...classes.filter((c) => !c.startsWith("fg-")), `fg-${COLOURS[code % 10]}`];
      }
      continue;
    }
    // Other escape sequences (cursor moves, OSC titles) are dropped.
    const plain = parts[i].replace(/\x1b\][^\x07]*\x07|\x1b\[[\d;?]*[A-Za-z]|\r(?!\n)/g, "");
    if (plain) out.push(classes.length ? <span key={i} className={classes.join(" ")}>{plain}</span> : plain);
  }
  return out;
}

const Run = memo(function Run({ run }: { run: ToolItem }) {
  const time = run.endedAt ? duration(run.endedAt - run.at) : null;
  return (
    <div className={`kx-agent-run is-${run.status}`}>
      <div className="kx-agent-run-command">
        <span className="kx-agent-prompt" aria-hidden="true">$</span>
        <span className="kx-agent-run-text">{run.title}</span>
        <span className="kx-agent-run-meta">
          {run.status === "running" ? <Waiting size={12} className="kx-agent-spinner" role="img" aria-label="Running" /> : run.status === "failed" ? <span className="is-failed">Failed</span> : run.status === "declined" ? <span>Declined</span> : null}
          {time && <span>{time}</span>}
        </span>
      </div>
      {run.output && <pre>{ansi(run.output)}</pre>}
    </div>
  );
});

export function TerminalView({ model }: { model: Conversation }) {
  const runs = commandRuns(model);
  const scroller = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const size = runs.reduce((n, r) => n + r.output.length, runs.length);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [size]);
  if (!runs.length) return <Empty icon="terminal" title="No commands yet" text="Commands the agent runs, and what they print, appear here." />;
  return (
    <div ref={scroller} className="kx-agent-terminal" role="log" aria-label="Commands" tabIndex={0}
      onScroll={(e) => { const el = e.currentTarget; pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24; }}>
      {runs.map((run) => <Run key={run.id} run={run} />)}
    </div>
  );
}
