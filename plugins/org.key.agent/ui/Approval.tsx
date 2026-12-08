// Asking, in Key's terms (docs/design/agent-options/permissions.html §1): the card names the
// effect, lists the real items it touches with checkboxes, and has one primary button that
// names the action ("Apply tags to 3 sources"). How long the answer lasts is a menu: Just this
// time, For this thread, Always in this workspace (written to Settings). Weight follows risk:
// reversible library changes get a quiet card, note and document edits show as tracked
// changes, commands a plain line with the command under it, permanent actions a red card with
// no wider scope. Queued questions stack, with Review all. Return runs the primary action and
// Esc declines.
//
// Granted (§2): AllowedButton is the thread header's "N allowed" with its popover: what the
// thread may do without asking (who allowed it and when), what always asks, Revoke on each.
import { useEffect, useRef, useState } from "react";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { libraryAction } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
import { AgentIcon } from "./AgentIcon";
import { DiffBody } from "./Panes";
import { Popover } from "./Popover";
import { pendingApprovals, relativeTime, type ApprovalItem, type Diff } from "./model";
import { ruleWords } from "./labels";
import type { AgentDecision, AgentState, PermissionKind } from "./useAgent";
import "./agent-perms.css";

/** The card's answer. `decision` is the protocol's; `scope` is unused by this card and kept so
 *  older callers that pass it on still type-check. `keep`: the items left ticked. */
export type ApprovalAnswer = { decision: AgentDecision; scope?: "once" | "thread" | "workspace"; note?: string; keep?: string[] };
type Scope = "allowOnce" | "allowThread" | "allowWorkspace";

const base = (path: string) => path.split("/").pop() || path;
const SCOPE_LABEL: Record<Scope, string> = { allowOnce: "Just this time", allowThread: "For this thread", allowWorkspace: "Always in this workspace" };
export const KIND_LABEL: Record<PermissionKind, { title: string; detail: string }> = {
  library: { title: "Library changes", detail: "Tag, file, rename and edit fields of sources. Undo puts them back." },
  notes: { title: "Note and document edits", detail: "Write into notes and documents, shown as tracked changes." },
  files: { title: "File edits", detail: "Edit files in the thread’s folder." },
  commands: { title: "Commands", detail: "Run programs on this Mac." },
  tools: { title: "Other tools", detail: "Anything else the agent’s tools do." },
  permanent: { title: "Permanent actions", detail: "Delete, empty the Trash, overwrite. Never allowed without asking." },
};

/** A tag change says which tags it adds and removes: "Add “x” to these sources?". */
function tagChange(item: ApprovalItem): { ask: string; verb: string } | null {
  if (item.action !== "library.source.tag" || !item.input) return null;
  const list = (value: unknown) => (Array.isArray(value) ? value.filter((v): v is string => typeof v === "string" && v.trim() !== "") : []);
  const quote = (names: string[]) => names.map((n) => `“${n}”`).join(", ");
  const add = list(item.input.add), remove = list(item.input.remove);
  if (add.length && remove.length) return { ask: `Add ${quote(add)} and remove ${quote(remove)} on these sources?`, verb: "Retag" };
  if (add.length) return { ask: `Add ${add.length === 1 ? "the tag" : "the tags"} ${quote(add)} to these sources?`, verb: "Tag" };
  if (remove.length) return { ask: `Remove ${remove.length === 1 ? "the tag" : "the tags"} ${quote(remove)} from these sources?`, verb: "Untag" };
  return null;
}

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
  const tags = tagChange(item);
  if (tags) return { ask: tags.ask, target: null, mono: false, thread: `Allow “${item.title}” in this thread` };
  const text = documentTextChange(item);
  if (text) return { ask: text.del === null ? "Add text to the document?" : "Change text in the document?", target: null, mono: false, thread: `Allow “${item.title}” in this thread` };
  if (item.action === "office.citation.cite") return { ask: "Add a citation to the document?", target: null, mono: false, thread: "Allow citations in this thread" };
  const slideAsk = slideQuestion(item);
  if (slideAsk) return { ask: slideAsk.ask, target: null, mono: false, thread: item.destructive ? null : `Allow “${item.title}” in this thread` };
  if (item.action) return { ask: `${item.title}?`, target: null, mono: false, thread: item.destructive ? null : `Allow “${item.title}” in this thread` };
  const words = ruleWords(item.title);
  return { ask: words.endsWith("?") ? words : `${words}?`, target: words === item.title ? null : item.title, mono: words !== item.title, thread: `Allow “${words}” in this thread` };
}

/** A presentation edit in plain words: which box or slide, and where it goes. */
function slideQuestion(item: Pick<ApprovalItem, "action" | "input">): { ask: string; label: string } | null {
  const input = item.input ?? {};
  switch (item.action) {
    case "office.text.set": return { ask: "Replace the text in this box?", label: "Replace text" };
    case "office.slide.move": return typeof input.to === "number" ? { ask: `Move this slide to position ${input.to + 1}?`, label: "Move slide" } : { ask: "Move this slide?", label: "Move slide" };
    case "office.slide.notes": return { ask: "Set this slide’s speaker notes?", label: "Set notes" };
    default: return null;
  }
}

/** The primary button: the action itself, with the number of items it will touch. */
export function actionLabel(item: ApprovalItem, count: number | null): string {
  if (item.tool === "fileChange") { const q = question(item); return q.target ? `Edit ${base(q.target)}` : "Make the edits"; }
  if (item.tool === "command") return "Run command";
  const tags = tagChange(item);
  if (tags && count !== null) return `${tags.verb} ${count} ${count === 1 ? "source" : "sources"}`;
  const text = documentTextChange(item);
  if (text) return text.del === null ? "Add text" : "Change text";
  if (item.action === "office.citation.cite") return "Cite";
  const slide = slideQuestion(item);
  if (slide) return slide.label;
  const title = (item.action ? item.title : ruleWords(item.title)).replace(/\?$/, "");
  if (count === null) return title;
  const plural = /\b(sources|items|notes|documents|collections|tags|files)\b/i;
  if (plural.test(title)) return title.replace(plural, (word) => `${count} ${count === 1 ? word.replace(/s$/i, "") : word}`);
  return `${title} (${count})`;
}

function Arguments({ input }: { input: Record<string, unknown> }) {
  const entries = Object.entries(input).filter(([key]) => key !== "workspaceId" && key !== "windowId");
  if (!entries.length) return null;
  return (
    <dl className="kx-agent-args is-card">
      {entries.map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{typeof value === "string" ? value : JSON.stringify(value)}</dd></div>)}
    </dl>
  );
}

const TEXT_KEYS = ["text", "content", "markdown", "body", "insert", "replacement", "replace", "with", "new"];
const OLD_KEYS = ["find", "old", "search", "target", "original"];
/** A note or document edit as a tracked change in the reading face. */
function TrackedChange({ input }: { input: Record<string, unknown> }) {
  const pick = (keys: string[]) => keys.map((k) => input[k]).find((v): v is string => typeof v === "string" && v.trim().length > 0) ?? null;
  const added = pick(TEXT_KEYS);
  const removed = pick(OLD_KEYS);
  if (!added && !removed) return null;
  return (
    <div className="kx-agent-tracked" aria-label="Proposed change">
      {removed && <del>{removed.slice(0, 1200)}</del>}
      {removed && added && " "}
      {added && <ins>{added.slice(0, 2400)}</ins>}
    </div>
  );
}

/** The lines two texts share, kept, and the ones each has alone: a small line diff. */
export function lineDiff(before: string, after: string): { kind: "same" | "del" | "ins"; text: string }[] {
  const a = before.split("\n"), b = after.split("\n");
  // Longest common subsequence over lines (notes are short); past ~1500 lines, show it all as new.
  if (a.length * b.length > 2_500_000) return [...a.map((text) => ({ kind: "del" as const, text })), ...b.map((text) => ({ kind: "ins" as const, text }))];
  const n = a.length, m = b.length;
  const lcs: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
  const out: { kind: "same" | "del" | "ins"; text: string }[] = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { out.push({ kind: "same", text: a[i] }); i++; j++; }
    else if (lcs[i + 1][j] >= lcs[i][j + 1]) out.push({ kind: "del", text: a[i++] });
    else out.push({ kind: "ins", text: b[j++] });
  }
  while (i < n) out.push({ kind: "del", text: a[i++] });
  while (j < m) out.push({ kind: "ins", text: b[j++] });
  return out;
}

/** An edit of a saved note: what changes against the note as it is now, with a line of context. */
function NoteChange({ input }: { input: Record<string, unknown> }) {
  const [before, setBefore] = useState<string | null | undefined>(undefined);
  const id = typeof input.id === "string" ? input.id : null;
  const workspaceId = typeof input.workspaceId === "string" ? input.workspaceId : null;
  useEffect(() => {
    if (!id || !workspaceId) { setBefore(null); return; }
    let live = true;
    void libraryAction("note.get" as never, { workspaceId, id } as never).then(
      (note) => { if (live) setBefore(typeof (note as { body?: unknown } | null)?.body === "string" ? (note as { body: string }).body : null); },
      () => { if (live) setBefore(null); },
    );
    return () => { live = false; };
  }, [id, workspaceId]);
  const after = typeof input.body === "string" ? input.body : null;
  if (before === undefined) return null;
  if (before === null || after === null) return <TrackedChange input={input} />;
  const lines = lineDiff(before, after);
  const near = (k: number) => lines.slice(Math.max(0, k - 1), k + 2).some((l) => l.kind !== "same");
  const shown = lines.filter((line, k) => line.kind !== "same" || near(k));
  if (!shown.some((l) => l.kind !== "same")) return <p className="kx-agent-approval-detail">No change to the note’s text.</p>;
  return (
    <div className="kx-agent-tracked is-lines" aria-label="Proposed change">
      {shown.slice(0, 80).map((line, k) => line.kind === "del" ? <del key={k}>{line.text || " "}</del> : line.kind === "ins" ? <ins key={k}>{line.text || " "}</ins> : <span key={k}>{line.text || " "}</span>)}
    </div>
  );
}

/** A text edit in an open document, as the words it takes out and puts in. */
export function documentTextChange(item: Pick<ApprovalItem, "action" | "input">): { del: string | null; ins: string } | null {
  const input = item.input;
  if (!input) return null;
  const str = (v: unknown) => (typeof v === "string" ? v : null);
  if (item.action === "office.text.replaceAll" && str(input.text) !== null && str(input.with) !== null) return { del: str(input.text), ins: str(input.with)! };
  if (item.action === "office.text.insert" && str(input.text) !== null) return { del: null, ins: str(input.text)! };
  return null;
}

/** Document edits through Office's text actions are one undo step in the editor. */
const undoableInDocument = (item: Pick<ApprovalItem, "action">) => item.action === "office.text.replaceAll" || item.action === "office.text.insert";

function Preview({ item, diffs }: { item: ApprovalItem; diffs: Diff[] }) {
  const diff = diffs.filter((d) => d.itemId === item.toolId || d.itemId === item.id);
  if (diff.length) return <div className="kx-agent-approval-preview">{diff.map((d) => <DiffBody key={d.path} diff={d} limit={40} />)}</div>;
  if (item.action === "office.citation.cite" && item.input) {
    const replace = item.input.replace as { text?: unknown } | undefined;
    const at = typeof replace?.text === "string" ? replace.text : null;
    return (
      <div className="kx-agent-approval-cite">
        <p>{at ? <>“{at}” becomes a Key citation of:</> : "A Key citation at the cursor, of:"}</p>
        <ul>{(item.works?.length ? item.works : [`${Array.isArray(item.input.items) ? item.input.items.length : 1} work(s)`]).map((w, i) => <li key={i}>{w}</li>)}</ul>
      </div>
    );
  }
  const text = documentTextChange(item);
  if (text) {
    return (
      <div className="kx-agent-tracked" aria-label="Proposed change">
        {text.del !== null && <del>{text.del.slice(0, 2000)}</del>}
        {text.del !== null && " "}
        <ins>{text.ins.slice(0, 4000)}</ins>
      </div>
    );
  }
  if (item.permission === "notes" && item.input) {
    if (typeof item.input.id === "string" && typeof item.input.body === "string") return <NoteChange input={item.input} />;
    const tracked = <TrackedChange input={item.input} />;
    if (tracked) return tracked;
  }
  if (item.input && Object.keys(item.input).length && !item.items?.length) return <Arguments input={item.input} />;
  return null;
}

/** The items the call touches, by title, each with a checkbox. */
function Items({ item, keep, setKeep }: { item: ApprovalItem; keep: Set<string>; setKeep: (next: Set<string>) => void }) {
  const items = item.items ?? [];
  if (!items.length) return null;
  return (
    <ul className="kx-agent-approval-items" aria-label="Items this changes">
      {items.map((it) => (
        <li key={it.id}>
          <label>
            <input type="checkbox" checked={keep.has(it.id)} onChange={(e) => {
              const next = new Set(keep);
              if (e.target.checked) next.add(it.id); else next.delete(it.id);
              setKeep(next);
            }} />
            <span className="kx-agent-approval-item" title={it.title}>{it.title}</span>
          </label>
        </li>
      ))}
    </ul>
  );
}

function ScopeMenu({ scope, onScope, item }: { scope: Scope; onScope: (scope: Scope) => void; item: ApprovalItem }) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const q = question(item);
  const scopes: Scope[] = q.thread ? ["allowOnce", "allowThread", "allowWorkspace"] : ["allowOnce"];
  if (scopes.length === 1) return null;
  return (
    <>
      <button ref={anchor} type="button" className="kx-agent-button kx-agent-scope" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        {SCOPE_LABEL[scope]}<Icon name="chevronDown" size={10} />
      </button>
      {open && (
        <Popover anchor={anchor} onClose={() => setOpen(false)} label="How long to allow" width={240}>
          <div role="menu" className="kx-agent-menu">
            {scopes.map((s) => (
              <button key={s} type="button" role="menuitemradio" aria-checked={s === scope} className="kx-agent-menu-item"
                onClick={() => { onScope(s); setOpen(false); anchor.current?.focus(); }}>
                <span className="kx-agent-menu-check">{s === scope && <Icon name="check" size={12} />}</span>
                <span className="kx-agent-menu-text">
                  <span>{SCOPE_LABEL[s]}</span>
                  {s === "allowWorkspace" && <span className="kx-agent-menu-hint">Saved in Settings</span>}
                </span>
              </button>
            ))}
          </div>
        </Popover>
      )}
    </>
  );
}

export function ApprovalCard({ item, diffs, index, count, onAnswer, autoFocus = true }: {
  item: ApprovalItem; diffs: Diff[]; index: number; count: number; onAnswer: (answer: ApprovalAnswer) => void; autoFocus?: boolean;
}) {
  const primary = useRef<HTMLButtonElement>(null);
  const [noting, setNoting] = useState(false);
  const [note, setNote] = useState("");
  const [scope, setScope] = useState<Scope>("allowOnce");
  const [keep, setKeep] = useState<Set<string>>(() => new Set((item.items ?? []).map((i) => i.id)));
  const q = question(item);
  // A text change in an open document is undone there with ⌘Z: not weighted as destructive.
  const danger = item.destructive && !undoableInDocument(item);
  const listed = item.items?.length ?? 0;
  useEffect(() => {
    if (!autoFocus) return;
    // Take focus only from nothing in particular: never from a message being written.
    const active = document.activeElement as HTMLElement | null;
    const busy = active && (active.tagName === "TEXTAREA" || active.tagName === "INPUT") && (active as HTMLTextAreaElement).value;
    if (!busy) primary.current?.focus({ preventScroll: true });
  }, [item.id, autoFocus]);
  const decline = () => onAnswer({ decision: "deny", ...(note.trim() ? { note: note.trim() } : {}) });
  const allow = () => {
    if (listed && !keep.size) return decline();
    const narrowed = listed && keep.size < listed;
    onAnswer({ decision: item.destructive ? "allowOnce" : scope, ...(narrowed ? { keep: [...keep] } : {}) });
  };
  // The agent's own line: what it is trying to do.
  const why = item.action ? item.detail?.split("\n").filter((line) => line && !line.startsWith("{") && line !== item.action && !/^\s|^}/.test(line) && line !== "This can’t be undone.")[0] : item.detail;
  const weight = danger ? "is-destructive" : item.tool === "command" ? "is-command" : item.permission === "notes" || undoableInDocument(item) ? "is-edit" : item.permission === "library" ? "is-quiet" : "";
  return (
    <section
      className={`kx-agent-approval kx-agent-ask ${weight}`}
      role="alertdialog"
      aria-label={q.ask}
      aria-describedby={`${item.id}-target`}
      onKeyDown={(e) => {
        const tag = (e.target as HTMLElement).tagName;
        const inNote = tag === "TEXTAREA";
        if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); if (inNote && note === "") setNoting(false); else decline(); }
        else if (e.key === "Enter" && !e.shiftKey && !inNote && tag !== "BUTTON" && tag !== "INPUT") { e.preventDefault(); allow(); }
        else if (e.key === "Enter" && inNote && (e.metaKey || !e.shiftKey)) { e.preventDefault(); decline(); }
      }}
    >
      <header>
        <span className="kx-agent-approval-icon"><AgentIcon name={danger ? "warning" : item.tool === "command" ? "terminal" : item.tool === "fileChange" || item.permission === "notes" || undoableInDocument(item) ? "pen" : "key"} size={16} /></span>
        <span className="kx-agent-approval-ask">{q.ask}</span>
        {count > 1 && <span className="kx-agent-approval-count">{index + 1} of {count}</span>}
      </header>
      <div className="kx-agent-approval-body">
        {item.reason && <p className="kx-agent-approval-reason"><Icon name="info" size={12} />{item.reason}</p>}
        {why && <p className="kx-agent-approval-detail">{why}</p>}
        {q.target && <div id={`${item.id}-target`} className={`kx-agent-approval-target${q.mono ? " is-mono" : ""}`} title={q.target}>{q.target}</div>}
        <Items item={item} keep={keep} setKeep={setKeep} />
        {danger && <p className="kx-agent-approval-warning"><Icon name="warning" size={12} />This can’t be undone.</p>}
        {undoableInDocument(item) && <p className="kx-agent-approval-detail">Undo it in the document with ⌘Z.</p>}
        <Preview item={item} diffs={diffs} />
        {((item.cwd && item.tool !== "tool") || !noting) && (
          <div className="kx-agent-approval-meta">
            {item.cwd && item.tool !== "tool" && <span className="kx-agent-approval-cwd" title={item.cwd}>In {item.cwd.replace(/^\/Users\/[^/]+/, "~")}</span>}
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
        {!noting && !item.destructive && <ScopeMenu scope={scope} onScope={setScope} item={item} />}
        {!noting && (
          <button ref={primary} type="button" className={`kx-agent-button is-primary${danger ? " is-danger" : ""}`} title={`${SCOPE_LABEL[item.destructive ? "allowOnce" : scope]} (Return)`} disabled={listed > 0 && keep.size === 0} onClick={allow}>
            {actionLabel(item, listed ? keep.size : null)}
          </button>
        )}
      </footer>
    </section>
  );
}

/** Every waiting question in one sheet: allow or decline each, or all reversible ones. */
function ReviewAll({ agent, onClose }: { agent: AgentState; onClose: () => void }) {
  const pending = pendingApprovals(agent.conversation);
  useEffect(() => { if (!pending.length) onClose(); }, [pending.length, onClose]);
  return (
    <div className="kx-agent-review" role="dialog" aria-label="Review all requests" onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }}>
      <header>
        <span>{pending.length} waiting</span>
        <span className="kx-agent-spring" />
        <button type="button" className="kx-agent-button is-small" onClick={onClose}>Done</button>
      </header>
      <ul>
        {pending.map((item) => (
          <li key={item.id} className={item.destructive ? "is-destructive" : ""}>
            <span className="kx-agent-review-text">
              <span>{question(item).ask}</span>
              {item.items?.length ? <span className="kx-agent-review-meta">{item.items.map((i) => i.title).join(", ")}</span> : null}
            </span>
            <button type="button" className="kx-agent-button is-small" onClick={() => void agent.respond(item.id, "deny")}>Decline</button>
            <button type="button" className={`kx-agent-button is-small is-primary${item.destructive ? " is-danger" : ""}`} onClick={() => void agent.respond(item.id, "allowOnce")}>{actionLabel(item, item.items?.length ?? null)}</button>
          </li>
        ))}
      </ul>
      {pending.some((p) => !p.destructive) && (
        <footer>
          <button type="button" className="kx-agent-button is-small" onClick={() => { for (const p of pending) if (!p.destructive) void agent.respond(p.id, "allowOnce"); }}>Allow all that can be undone</button>
        </footer>
      )}
    </div>
  );
}

/** The questions waiting on the person: the first as a card, the rest stacked behind it. */
export function ApprovalStack({ agent }: { agent: AgentState }) {
  const pending = pendingApprovals(agent.conversation);
  const [reviewing, setReviewing] = useState(false);
  if (!pending.length) return null;
  const [first] = pending;
  return (
    <div className={`kx-agent-dock-approval${pending.length > 1 ? " is-stacked" : ""}`}>
      {reviewing ? <ReviewAll agent={agent} onClose={() => setReviewing(false)} /> : (
        <>
          <ApprovalCard key={first.id} item={first} diffs={agent.conversation.diffs} index={0} count={pending.length}
            onAnswer={(answer) => void agent.respond(first.id, answer.decision, { ...(answer.note ? { note: answer.note } : {}), ...(answer.keep ? { keep: answer.keep } : {}) })} />
          {pending.length > 1 && (
            <div className="kx-agent-stack-bar">
              <span>{pending.length - 1} more waiting</span>
              <button type="button" className="kx-agent-link" onClick={() => setReviewing(true)}>Review all</button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** The thread header's permissions button: a count when more than the defaults is allowed. */
export function AllowedButton({ agent }: { agent: AgentState }) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const view = agent.permissions;
  const workspaceId = agent.context.workspaceId;
  const threadGrants = (view?.grants ?? []).filter((g) => g.scope === "thread" && g.threadId === agent.selected);
  // Rules the thread has that the store doesn't list (older threads): shown all the same.
  const extraRules = agent.conversation.rules.filter((r) => !threadGrants.some((g) => g.rule === r.rule));
  const workspaceGrants = (view?.grants ?? []).filter((g) => g.scope === "workspace" && g.workspaceId === workspaceId);
  const policy = view?.policy;
  const allowedKinds = policy ? (Object.keys(policy) as PermissionKind[]).filter((k) => policy[k] === "allow") : [];
  const askingKinds = policy ? (Object.keys(policy) as PermissionKind[]).filter((k) => policy[k] === "ask") : ["permanent" as PermissionKind];
  const neverKinds = policy ? (Object.keys(policy) as PermissionKind[]).filter((k) => policy[k] === "never") : [];
  const count = threadGrants.length + extraRules.length + workspaceGrants.length + allowedKinds.length;
  const when = (at: number) => relativeTime(at) === "Now" ? "just now" : `${relativeTime(at)}${/\d$/.test(relativeTime(at)) ? "" : " ago"}`;
  return (
    <>
      <button ref={anchor} type="button" className={`kx-agent-allowed${count ? " has-count" : ""}`} aria-haspopup="dialog" aria-expanded={open}
        aria-label={count ? `${count} allowed without asking` : "Permissions"} title="What this thread may do" onClick={() => setOpen(!open)}>
        <AgentIcon name={count ? "unlock" : "lock"} size={14} />
        {count > 0 && <span>{count} allowed</span>}
      </button>
      {open && (
        <Popover anchor={anchor} onClose={() => setOpen(false)} label="What this thread may do" width={340} className="kx-agent-allowed-pop">
          <section>
            <h4>Allowed without asking</h4>
            {count === 0 && <p className="kx-agent-allowed-empty">Nothing beyond reading. Everything else asks first.</p>}
            <ul>
              {threadGrants.map((g) => (
                <li key={g.id}>
                  <span className="kx-agent-allowed-text"><span>{ruleWords(g.label)}</span><span className="kx-agent-allowed-meta">You · this thread · {when(g.grantedAt)}{g.uses ? ` · used ${g.uses}×` : ""}</span></span>
                  <button type="button" className="kx-agent-link" onClick={() => void agent.revokeGrant(g.id)}>Revoke</button>
                </li>
              ))}
              {extraRules.map((r) => (
                <li key={r.rule}>
                  <span className="kx-agent-allowed-text"><span>{ruleWords(r.label)}</span><span className="kx-agent-allowed-meta">You · this thread</span></span>
                  <button type="button" className="kx-agent-link" onClick={() => void agent.revokeRule(r.rule)}>Revoke</button>
                </li>
              ))}
              {workspaceGrants.map((g) => (
                <li key={g.id}>
                  <span className="kx-agent-allowed-text"><span>{ruleWords(g.label)}</span><span className="kx-agent-allowed-meta">You · Workspace · {when(g.grantedAt)}</span></span>
                  <button type="button" className="kx-agent-link" onClick={() => void agent.revokeGrant(g.id)}>Revoke</button>
                </li>
              ))}
              {allowedKinds.map((k) => (
                <li key={k}>
                  <span className="kx-agent-allowed-text"><span>{KIND_LABEL[k].title}</span><span className="kx-agent-allowed-meta">Settings · every thread in this workspace</span></span>
                  <button type="button" className="kx-agent-link" onClick={() => void agent.setPermission({ kind: k, level: "ask" })}>Revoke</button>
                </li>
              ))}
            </ul>
          </section>
          <section>
            <h4>Always asks</h4>
            <ul className="is-plain">
              {askingKinds.map((k) => <li key={k}><span className="kx-agent-allowed-text"><span>{KIND_LABEL[k].title}</span></span></li>)}
            </ul>
          </section>
          {neverKinds.length > 0 && (
            <section>
              <h4>Never</h4>
              <ul className="is-plain">{neverKinds.map((k) => <li key={k}><span className="kx-agent-allowed-text"><span>{KIND_LABEL[k].title}</span></span></li>)}</ul>
            </section>
          )}
          <p className="kx-agent-allowed-foot">Reading never asks. Change the defaults in Settings › Agents.</p>
        </Popover>
      )}
    </>
  );
}
