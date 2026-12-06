// The agent window as a research desk: a thread list sorted by state (Needs you, Running,
// then by date), the conversation, and a work pane that follows what the thread does:
// Sources when it answers, the Draft with tracked changes when it writes a note or document
// (the thread list collapses to a rail), an Evidence table when it extracts or screens, and
// Files / Terminal only for threads that touched files. ⌘\ hides the pane and sets the
// conversation like a paper: sources in the right margin, the steps as a timeline on the left.
// docs/design/agent-options/README.md, "The agent window".
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentType, type CSSProperties, type ReactNode } from "react";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { databaseCommands, type DatabaseOp } from "../../../apps/key-office/apps/key/src/renderer/database-client";
import { describe } from "./labels";
import { commandRuns, PROVIDER_LABEL, relativeTime, snapshotFor, toolKey, type Conversation, type Diff, type ToolItem } from "./model";
import { modelLabel } from "./models";
import { CiteContext, keyLink, type Citations } from "./markdown";
import { DiffView, Empty, parsePatch, TerminalView } from "./Panes";
import { StatusDot, ThreadList, ThreadRail } from "./Threads";
import { AllowedButton } from "./Approval";
import { Sash, SetupSheet, Thread, useCommands, type SurfaceProps } from "./AgentViews";
import type { AgentState, DeskState } from "./useAgent";
import type { ProviderId } from "./model";

// ---------------------------------------------------------------------------------------------
// What the thread did, read from its conversation. Pure.

export type SourceState = "cited" | "read" | "searched";
export type DeskSource = {
  /** `key://source/<id>` without a page. */
  href: string; kind: string; id: string; title: string;
  /** The item's type for the kind badge (article, pdf, book…), when Key said. */
  type: string | null;
  state: SourceState;
  /** Its footnote number: the order it was first cited in. */
  num: number | null;
  pages: number[];
  queries: string[];
};
export type EvidenceTable = {
  at: number; turn: number; header: string[]; rows: string[][];
  /** Each row's source (`key://source/<id>`): its first Key link, else the source whose title it names. */
  sources: (string | null)[];
  /** Whether the agent linked the rows itself, or Key matched them to sources by title. */
  linked: boolean;
};
export type NoteEdit = { id: string; title: string; href: string | null; at: number; turn: number };
export type Mode = "sources" | "draft" | "evidence" | "files";
export type DeskWork = {
  sources: DeskSource[]; drafts: Diff[]; noteEdits: NoteEdit[]; files: Diff[]; commands: ToolItem[];
  table: EvidenceTable | null; steps: ToolItem[]; mode: Mode;
};

const PROSE = /\.(md|markdown|mdx|txt|tex|rst|qmd|rmd|org|adoc)$/i;
const CITE = /\[((?:[^\][]|\[[^\]]*\])*)\]\((key:\/\/[a-z]+\/[^)\s]+)\)|(key:\/\/[a-z]+\/[^\s)\]>"'`]+)/g;
const OBJECT = /\{[^{}]*\}/g;
const field = (text: string, key: string) => {
  const m = new RegExp(`"${key}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"`).exec(text);
  return m ? m[1].replace(/\\"/g, "\"").replace(/\\\\/g, "\\") : null;
};
const ITEM_KINDS = new Set(["source", "note", "canvas", "record", "person", "venue", "topic", "tag", "file", "database"]);

/** The items a Key call's (possibly clipped) JSON output names: flat objects with an id. */
function itemsIn(output: string | null): { id: string; title: string | null; kind: string | null; type: string | null }[] {
  if (!output) return [];
  const found: { id: string; title: string | null; kind: string | null; type: string | null }[] = [];
  for (const match of output.match(OBJECT) ?? []) {
    const id = field(match, "id");
    if (!id) continue;
    const kind = field(match, "kind");
    found.push({ id, title: field(match, "title") ?? field(match, "name"), kind: kind && ITEM_KINDS.has(kind) ? kind : null, type: field(match, "itemType") ?? field(match, "sourceType") ?? field(match, "type") });
  }
  return found;
}

/** The last Markdown table in a message, and whether its rows carry Key links. */
function tableIn(text: string): { header: string[]; rows: string[][]; linked: boolean } | null {
  const lines = text.split("\n");
  let best: { header: string[]; rows: string[][]; linked: boolean } | null = null;
  const split = (line: string) => line.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => c.trim());
  for (let i = 0; i < lines.length - 1; i++) {
    if (!lines[i].trim().startsWith("|") || !/^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) continue;
    const header = split(lines[i]);
    const rows: string[][] = [];
    let j = i + 2;
    for (; j < lines.length && lines[j].trim().startsWith("|"); j++) rows.push(split(lines[j]));
    if (rows.length) best = { header, rows, linked: rows.some((r) => r.join(" ").includes("key://")) };
    i = j;
  }
  return best;
}

const words = (text: string) => text.toLowerCase().replace(/\[((?:[^\][]|\[[^\]]*\])*)\]\([^)]*\)/g, "$1").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** The source a row of an unlinked table names, by title: a cell that holds the title (or most
 *  of its words), or a title that holds the cell. Null when nothing matches well enough. */
export function matchRow(row: string[], sources: Pick<DeskSource, "href" | "kind" | "id" | "title">[]): string | null {
  let best: { href: string; score: number } | null = null;
  const cells = row.map(words).filter((c) => c.length >= 6);
  for (const s of sources) {
    if (s.kind !== "source" || s.title === s.id) continue;
    const title = words(s.title);
    if (title.length < 6) continue;
    const tokens = [...new Set(title.split(" ").filter((t) => t.length >= 4))];
    for (const cell of cells) {
      let score = 0;
      if (cell.includes(title)) score = 1;
      else if (title.includes(cell) && cell.length >= 12) score = 0.9;
      else if (tokens.length >= 2) {
        const have = new Set(cell.split(" "));
        const share = tokens.filter((t) => have.has(t)).length / tokens.length;
        if (share >= 0.6) score = share * 0.8;
      }
      if (score && (!best || score > best.score)) best = { href: s.href, score };
    }
  }
  return best?.href ?? null;
}

export function deskWork(c: Conversation): DeskWork {
  const byHref = new Map<string, DeskSource>();
  const rank: Record<SourceState, number> = { searched: 0, read: 1, cited: 2 };
  const touch = (href: string, kind: string, id: string, patch: Partial<DeskSource> & { state: SourceState }) => {
    const old = byHref.get(href);
    if (!old) { byHref.set(href, { href, kind, id, title: patch.title ?? id, type: patch.type ?? null, state: patch.state, num: patch.num ?? null, pages: patch.pages ?? [], queries: patch.queries ?? [] }); return; }
    if (rank[patch.state] > rank[old.state]) old.state = patch.state;
    // Titles from Key beat a citation's short label; a citation's label beats a bare id.
    if (patch.title && (old.title === old.id || patch.state !== "cited")) old.title = patch.title;
    if (patch.type && !old.type) old.type = patch.type;
    if (patch.num && !old.num) old.num = patch.num;
    for (const p of patch.pages ?? []) if (!old.pages.includes(p)) old.pages.push(p);
    for (const q of patch.queries ?? []) if (!old.queries.includes(q)) old.queries.push(q);
  };
  const noteEdits: NoteEdit[] = [];
  let next = 1;
  let table: EvidenceTable | null = null;
  for (const item of c.items) {
    if (item.kind === "tool" && item.call && item.call.ok) {
      const call = item.call;
      const key = toolKey(call.name);
      const kind = key.startsWith("note") ? "note" : "source";
      const id = typeof call.input.id === "string" ? call.input.id : typeof call.input.sourceId === "string" ? call.input.sourceId : typeof call.input.noteId === "string" ? call.input.noteId : null;
      if (kind === "note" && /(update|edit|write|set|replace|insert|create|append)/.test(key)) {
        noteEdits.push({ id: item.id, title: call.itemTitle ?? (typeof call.input.title === "string" ? call.input.title : "A note"), href: id ? `key://note/${encodeURIComponent(id)}` : null, at: item.at, turn: item.turn });
      } else if (id && /(get|read|text|open|fulltext|pages?|passage|highlights?)$/.test(key)) {
        touch(`key://${kind}/${encodeURIComponent(id)}`, kind, id, { state: "read", title: call.itemTitle ?? undefined });
      } else if (/(search|find|list|selection|similar|related|cites|citedby)/.test(key)) {
        const q = ["query", "text", "q", "search"].map((k) => call.input[k]).find((v): v is string => typeof v === "string" && v.trim().length > 0);
        for (const found of itemsIn(call.output).slice(0, 60)) {
          const k = found.kind ?? kind;
          if (k !== "source" && k !== "note") continue;
          touch(`key://${k}/${encodeURIComponent(found.id)}`, k, found.id, { state: "searched", title: found.title ?? undefined, type: found.type, queries: q ? [q] : [] });
        }
      }
    }
    if (item.kind === "assistant") {
      for (const m of item.text.matchAll(CITE)) {
        const link = keyLink(m[2] ?? m[3]);
        if (!link || (link.kind !== "source" && link.kind !== "note")) continue;
        const had = byHref.get(link.base)?.num ?? null;
        touch(link.base, link.kind, link.id, { state: "cited", title: m[1]?.replace(/[*_`]/g, "") || undefined, num: had ?? next, pages: link.page ? [link.page] : [] });
        if (had === null) next++;
      }
      const found = item.streaming ? null : tableIn(item.text);
      if (found?.linked) {
        const sources = found.rows.map((row) => { const m = /key:\/\/source\/[^)\s#]+/.exec(row.join(" ")); return m ? keyLink(m[0])?.base ?? null : null; });
        table = { ...found, sources, at: item.at, turn: item.turn };
      } else if (found) {
        // A screening or extraction table without links: rows matched to what the thread searched and read.
        const known = [...byHref.values()];
        const sources = known.length ? found.rows.map((row) => matchRow(row, known)) : [];
        if (sources.some(Boolean)) table = { ...found, sources, at: item.at, turn: item.turn };
      }
    }
  }
  const order: Record<SourceState, number> = { cited: 0, read: 1, searched: 2 };
  const sources = [...byHref.values()].sort((a, b) => order[a.state] - order[b.state] || (a.num ?? 0) - (b.num ?? 0));
  const drafts = c.diffs.filter((d) => PROSE.test(d.path));
  // Files keeps every diff, prose too, for line-level review and revert; Draft is the reading view.
  const files = c.diffs;
  const code = c.diffs.filter((d) => !PROSE.test(d.path));
  const commands = commandRuns(c);
  const steps = c.items.filter((i): i is ToolItem => i.kind === "tool");
  // The pane follows the latest turn: writing, then extracting, then files, else sources.
  const lastTurn = c.items.reduce((max, i) => Math.max(max, i.turn), 0);
  const latest = (t: number) => t >= lastTurn;
  const mode: Mode =
    (drafts.some((d) => latest(d.turn)) || noteEdits.some((n) => latest(n.turn))) ? "draft"
      : table && latest(table.turn) ? "evidence"
        : (code.some((d) => latest(d.turn)) || commands.some((r) => latest(r.turn))) && !sources.some((s) => s.state !== "searched") ? "files"
          : "sources";
  return { sources, drafts, noteEdits, files, commands, table, steps, mode };
}

// ---------------------------------------------------------------------------------------------
// Shared parts

/** A kind badge, as library rows draw it: a tinted tile with the kind's glyph. */
function KindBadge({ kind, type }: { kind: string; type: string | null }) {
  const t = (type ?? "").toLowerCase();
  const tone = kind === "note" ? "note" : /pdf/.test(t) ? "pdf" : /web|page|blog|post/.test(t) ? "web" : /chapter/.test(t) ? "chapter" : /book/.test(t) ? "book"
    : /thesis|dissertation/.test(t) ? "thesis" : /preprint/.test(t) ? "preprint" : /data/.test(t) ? "dataset" : /video/.test(t) ? "video" : /report/.test(t) ? "report" : "article";
  return <span className="kx-desk-kind" data-tone={tone} aria-hidden="true"><Icon name={kind === "note" ? "note" : "doc"} size={11} /></span>;
}

const STATE_LABEL: Record<SourceState, string> = { cited: "Cited", read: "Read, set aside", searched: "Found in a search" };

function SourceRow({ source, hovered, onHover, onOpen }: { source: DeskSource; hovered: boolean; onHover: (href: string | null) => void; onOpen: (href: string) => void }) {
  const page = source.pages[0];
  const meta = [
    source.state === "cited" && source.pages.length ? source.pages.map((p) => `p. ${p}`).join(", ") : null,
    source.state === "searched" && source.queries.length ? `for “${source.queries[0]}”` : null,
  ].filter(Boolean).join(" · ");
  return (
    <button type="button" className={`kx-desk-source${hovered ? " is-hovered" : ""}`} data-state={source.state}
      title={page ? `Open in Key at page ${page}` : "Open in Key"}
      onPointerEnter={() => onHover(source.href)} onPointerLeave={() => onHover(null)} onFocus={() => onHover(source.href)} onBlur={() => onHover(null)}
      onClick={() => onOpen(page ? `${source.href}#page:${page}` : source.href)}>
      <KindBadge kind={source.kind} type={source.type} />
      <span className="kx-desk-source-text">
        <span className="kx-desk-source-title">{source.title}</span>
        {meta && <span className="kx-desk-source-meta">{meta}</span>}
      </span>
      {source.num !== null && <span className="kx-desk-num">{source.num}</span>}
    </button>
  );
}

// ---------------------------------------------------------------------------------------------
// Work pane views

function SourcesView({ work, hovered, onHover, onOpen }: { work: DeskWork; hovered: string | null; onHover: (href: string | null) => void; onOpen: (href: string) => void }) {
  const [showFound, setShowFound] = useState(false);
  const groups: { state: SourceState; title: string; items: DeskSource[] }[] = [
    { state: "cited", title: "Cited", items: work.sources.filter((s) => s.state === "cited") },
    { state: "read", title: "Read and set aside", items: work.sources.filter((s) => s.state === "read") },
    { state: "searched", title: "Found in searches", items: work.sources.filter((s) => s.state === "searched") },
  ];
  if (!work.sources.length) return <Empty icon="search" title="No sources yet" text="What the agent searches, reads and cites in this thread appears here." />;
  return (
    <div className="kx-desk-sources">
      {groups.filter((g) => g.items.length).map((group) => {
        const folded = group.state === "searched" && !showFound && group.items.length > 6;
        const shown = folded ? group.items.slice(0, 6) : group.items;
        return (
          <section key={group.state} aria-label={group.title}>
            <h3 className="kx-desk-section">{group.title}<span className="kx-agent-count">{group.items.length}</span></h3>
            {shown.map((s) => <SourceRow key={s.href} source={s} hovered={hovered === s.href} onHover={onHover} onOpen={onOpen} />)}
            {group.state === "searched" && group.items.length > 6 && (
              <button type="button" className="kx-agent-link kx-desk-more" onClick={() => setShowFound(!showFound)}>{showFound ? "Show fewer" : `Show all ${group.items.length}`}</button>
            )}
          </section>
        );
      })}
    </div>
  );
}

type Block = { kind: "text"; text: string } | { kind: "change"; index: number; before: ReactNode[]; after: ReactNode[]; beforeText: string; afterText: string };

/** A prose diff as paragraphs with tracked changes: unchanged lines, then each removed/added run. */
function proseBlocks(patch: string): Block[] {
  const { lines } = parsePatch(patch);
  const out: Block[] = [];
  let index = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.kind === "hunk") { out.push({ kind: "text", text: "⋯" }); continue; }
    if (line.kind === "ctx") {
      const last = out.at(-1);
      if (last?.kind === "text" && last.text !== "⋯" && line.text.trim()) last.text += `\n${line.text}`;
      else if (line.text.trim()) out.push({ kind: "text", text: line.text });
      continue;
    }
    const change: Extract<Block, { kind: "change" }> = { kind: "change", index: index++, before: [], after: [], beforeText: "", afterText: "" };
    while (lines[i]?.kind === "del") { change.before.push(<Fragment key={`d${i}`}>{lines[i].words ?? lines[i].text}{" "}</Fragment>); change.beforeText += `${lines[i].text}\n`; i++; }
    while (lines[i]?.kind === "add") { change.after.push(<Fragment key={`a${i}`}>{lines[i].words ?? lines[i].text}{" "}</Fragment>); change.afterText += `${lines[i].text}\n`; i++; }
    i--;
    out.push(change);
  }
  return out;
}

// ── Desk state: Accept, Checked and cell corrections, saved with the thread ────────────────
// Main keeps each thread's desk state (agent.desk / agent.setDesk, a `desk` entry in its
// transcript). localStorage (`key.agent.desk.*`) is a cache: it shows at once, holds a thread
// not yet created, and what an older Key kept only there moves to the thread on first open.
const readList = (key: string): string[] => { try { const v: unknown = JSON.parse(localStorage.getItem(key) ?? "[]"); return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []; } catch { return []; } };
const writeJson = (key: string, value: unknown) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode */ } };
const deskKeys = (thread: string) => ({ accepted: `key.agent.desk.accepted.${thread}`, checked: `key.agent.desk.checked.${thread}`, edits: `key.agent.desk.edits.${thread}` });
const localDesk = (thread: string): DeskState => {
  const keys = deskKeys(thread);
  return { accepted: readList(keys.accepted), checked: readList(keys.checked), edits: readMap(keys.edits) };
};
const emptyDesk = (d: DeskState) => !d.accepted.length && !d.checked.length && !Object.keys(d.edits).length;
const desks = new Map<string, DeskState>();
const deskListeners = new Set<() => void>();
const loadedDesks = new Set<string>();
function cacheDesk(thread: string, state: DeskState) {
  desks.set(thread, state);
  const keys = deskKeys(thread);
  writeJson(keys.accepted, state.accepted);
  writeJson(keys.checked, state.checked);
  writeJson(keys.edits, state.edits);
  deskListeners.forEach((l) => l());
}
/** The selected thread's desk state, and a setter that saves it with the thread. */
export function useDeskState(agent: Pick<AgentState, "selected" | "desk" | "saveDesk">): [DeskState, (patch: Partial<DeskState>) => void] {
  const thread = agent.selected ?? "new";
  const [, tick] = useState(0);
  useEffect(() => { const l = () => tick((n) => n + 1); deskListeners.add(l); return () => void deskListeners.delete(l); }, []);
  const api = useRef(agent);
  api.current = agent;
  useEffect(() => {
    if (!agent.selected || loadedDesks.has(thread)) return;
    loadedDesks.add(thread);
    void api.current.desk(thread).then((saved) => {
      if (!saved) return;
      const local = desks.get(thread) ?? localDesk(thread);
      // What was kept only in this window before: it moves to the thread.
      if (emptyDesk(saved) && !emptyDesk(local)) return void api.current.saveDesk(thread, local);
      cacheDesk(thread, { accepted: saved.accepted ?? [], checked: saved.checked ?? [], edits: saved.edits ?? {} });
    }, () => loadedDesks.delete(thread));
  }, [thread, agent.selected]);
  const state = desks.get(thread) ?? localDesk(thread);
  const update = useCallback((patch: Partial<DeskState>) => {
    cacheDesk(thread, { ...(desks.get(thread) ?? localDesk(thread)), ...patch });
    if (api.current.selected === thread) void api.current.saveDesk(thread, patch);
  }, [thread]);
  return [state, update];
}

function DraftEdit({ diff, agent, accepted, onAccept }: { diff: Diff; agent: AgentState; accepted: Set<string>; onAccept: (ids: string[]) => void }) {
  const blocks = useMemo(() => proseBlocks(diff.patch), [diff.patch]);
  const snapshot = snapshotFor(agent.conversation, diff);
  const [asking, setAsking] = useState(false);
  const changes = blocks.filter((b) => b.kind === "change").length;
  const idOf = (i: number) => `${diff.itemId}:${diff.path}:${i}`;
  const name = diff.path.split("/").pop() ?? diff.path;
  const reject = () => {
    if (!snapshot || snapshot.reverted) return;
    if (changes > 1 && !asking) { setAsking(true); return; }
    setAsking(false);
    void agent.revertFile(snapshot.snapshot);
  };
  return (
    <article className="kx-desk-draft-doc" aria-label={`Changes to ${name}`}>
      <header className="kx-desk-draft-file"><Icon name="doc" size={14} /><span>{name}</span>{snapshot?.reverted && <span className="kx-desk-flag">Rejected</span>}</header>
      {blocks.map((block, i) => block.kind === "text" ? (
        <div key={i} className="kx-desk-draft-row"><p className={block.text === "⋯" ? "kx-desk-draft-gap" : "kx-desk-draft-text"}>{block.text}</p><span /></div>
      ) : (() => {
        const done = accepted.has(idOf(block.index)) || snapshot?.reverted;
        return (
          <div key={i} className="kx-desk-draft-row">
            <p className="kx-desk-draft-text">
              {done ? (snapshot?.reverted ? block.beforeText : block.afterText) : <>
                {block.before.length > 0 && <del className="kx-desk-del">{block.before}</del>}
                {block.after.length > 0 && <ins className="kx-desk-ins">{block.after}</ins>}
              </>}
            </p>
            {!done ? (
              <aside className="kx-desk-margin-card" aria-label="Change">
                <span className="kx-desk-margin-card-title">{block.before.length && block.after.length ? "Replaced" : block.after.length ? "Inserted" : "Deleted"}</span>
                {asking ? (
                  <span className="kx-desk-margin-card-note">Rejecting puts back the whole edit ({changes} changes).</span>
                ) : null}
                <span className="kx-desk-margin-card-actions">
                  {snapshot && !snapshot.reverted && <button type="button" className="kx-agent-button is-small" onBlur={() => setAsking(false)} onClick={reject}>{asking ? "Reject all" : "Reject"}</button>}
                  <button type="button" className="kx-agent-button is-small" onClick={() => onAccept([idOf(block.index)])}>Accept</button>
                </span>
              </aside>
            ) : <span />}
          </div>
        );
      })())}
    </article>
  );
}

function DraftView({ work, agent }: { work: DeskWork; agent: AgentState }) {
  const [desk, updateDesk] = useDeskState(agent);
  const accepted = useMemo(() => new Set(desk.accepted), [desk.accepted]);
  const accept = (ids: string[]) => updateDesk({ accepted: [...new Set([...desk.accepted, ...ids])] });
  const all = work.drafts.flatMap((d) => proseBlocks(d.patch).filter((b) => b.kind === "change").map((b) => `${d.itemId}:${d.path}:${(b as { index: number }).index}`));
  const open = all.filter((id) => !accepted.has(id)).length;
  if (!work.drafts.length && !work.noteEdits.length) return <Empty icon="pen" title="Nothing drafted yet" text="When the agent writes a note or document, its edits appear here as tracked changes." />;
  return (
    <div className="kx-desk-draft">
      <div className="kx-agent-pane-summary">
        <span>{open ? `${open} ${open === 1 ? "change" : "changes"} to review` : "All changes reviewed"}</span>
        {open > 0 && <button type="button" className="kx-agent-button is-small is-primary" onClick={() => accept(all)}>Accept all</button>}
      </div>
      {work.noteEdits.length > 0 && (
        <section aria-label="Notes it edited">
          <h3 className="kx-desk-section">Notes it edited</h3>
          {work.noteEdits.map((n) => (
            <button key={n.id} type="button" className="kx-desk-source" disabled={!n.href} onClick={() => n.href && void agent.openLink(n.href)}>
              <KindBadge kind="note" type={null} />
              <span className="kx-desk-source-text"><span className="kx-desk-source-title">{n.title}</span><span className="kx-desk-source-meta">{relativeTime(n.at)}</span></span>
            </button>
          ))}
        </section>
      )}
      {work.drafts.map((d) => <DraftEdit key={`${d.itemId}:${d.path}`} diff={d} agent={agent} accepted={accepted} onAccept={accept} />)}
    </div>
  );
}

const UNSURE = /\?|unclear|unknown|not reported|n\/?a\b|uncertain|not stated|tbd|^\s*[—–-]?\s*$/i;
const LINK = /\[((?:[^\][]|\[[^\]]*\])*)\]\(([^)\s]+)\)|\b(pp?\.\s*\d+(?:\s*[–-]\s*\d+)?)/g;

/** A table cell: Key links as citation chips, page numbers linked to the row's source. */
function Cell({ text, source, onOpen }: { text: string; source: string | null; onOpen: (href: string) => void }) {
  const out: ReactNode[] = [];
  let at = 0;
  for (const m of text.matchAll(LINK)) {
    if (m.index! > at) out.push(text.slice(at, m.index));
    if (m[2]) {
      const href = m[2];
      out.push(href.startsWith("key://") || /^https?:/.test(href)
        ? <a key={m.index} href={href} className={href.startsWith("key://") ? "kx-agent-cite" : undefined} onClick={(e) => { e.preventDefault(); onOpen(href); }}><span className="kx-agent-cite-text">{m[1].replace(/[*_`]/g, "")}</span></a>
        : m[1]);
    } else if (source) {
      const page = /\d+/.exec(m[3])![0];
      out.push(<a key={m.index} href={`${source}#page:${page}`} className="kx-desk-page" title={`Open at page ${page}`} onClick={(e) => { e.preventDefault(); onOpen(`${source}#page:${page}`); }}>{m[3]}</a>);
    } else out.push(m[3]);
    at = m.index! + m[0].length;
  }
  if (at < text.length) out.push(text.slice(at).replace(/\*\*|__|`/g, ""));
  return <>{out}</>;
}

const plain = (cell: string) => cell.replace(/\[((?:[^\][]|\[[^\]]*\])*)\]\([^)]*\)/g, "$1").replace(/\*\*|__|`/g, "").trim();

/** Corrections the person made to the evidence table, by cell: `turn:at:row:column` → text. */
export type CellEdits = Record<string, string>;
export const cellKey = (table: Pick<EvidenceTable, "turn" | "at">, row: number, column: number) => `${table.turn}:${table.at}:${row}:${column}`;
/** The table's rows with the person's corrections in place of what the agent wrote. */
export function correctedRows(table: EvidenceTable, edits: CellEdits): string[][] {
  return table.rows.map((row, r) => table.header.map((_, c) => edits[cellKey(table, r, c)] ?? row[c] ?? ""));
}
/** What a correction drops from the agent's cell that should stay: its Key links and page
 *  references, so a corrected cell still opens the page the agent read it from. */
export function keptLinks(original: string, edited: string): { href: string | null; label: string }[] {
  const kept: { href: string | null; label: string }[] = [];
  for (const m of original.matchAll(LINK)) {
    if (m[2]?.startsWith("key://")) {
      if (edited.includes(m[2])) continue;
      const link = keyLink(m[2]);
      kept.push({ href: m[2], label: link?.page ? `p. ${link.page}` : plain(m[1]) || "Source" });
    } else if (m[3]) {
      const page = /\d+/.exec(m[3])![0];
      if (new RegExp(`pp?\\.\\s*${page}\\b`).test(edited)) continue;
      kept.push({ href: null, label: m[3] });
    }
  }
  return kept;
}

const readMap = (key: string): CellEdits => {
  try { const v: unknown = JSON.parse(localStorage.getItem(key) ?? "{}"); return v && typeof v === "object" && !Array.isArray(v) ? v as CellEdits : {}; } catch { return {}; }
};

function EvidenceCell({ text, original, corrected, unsure, source, column, onOpen, onCommit }: {
  text: string; original: string; corrected: boolean; unsure: boolean; source: string | null; column: string;
  onOpen: (href: string) => void; onCommit: (value: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  // Enter and Escape end the edit before the input unmounts; its blur must not commit again.
  const ended = useRef(false);
  const begin = () => { ended.current = false; setEditing(true); };
  const commit = (value: string) => { if (ended.current) return; ended.current = true; setEditing(false); onCommit(value.trim()); };
  if (editing) {
    return (
      <td className="is-editing">
        <input className="kx-desk-cell-input" defaultValue={plain(text)} autoFocus aria-label={`Correct ${column}`}
          onFocus={(e) => e.currentTarget.select()}
          onKeyDown={(e) => {
            if (e.key === "Enter") { e.preventDefault(); commit(e.currentTarget.value); }
            else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); ended.current = true; setEditing(false); }
          }}
          onBlur={(e) => commit(e.currentTarget.value)} />
      </td>
    );
  }
  const kept = corrected ? keptLinks(original, text) : [];
  return (
    <td className={[unsure ? "is-unsure" : "", corrected ? "is-corrected" : ""].filter(Boolean).join(" ") || undefined}
      title={corrected ? `You corrected this. The agent wrote: ${plain(original) || "nothing"}` : undefined}
      onDoubleClick={(e) => { if (!(e.target as HTMLElement).closest("a, button")) begin(); }}>
      <span className="kx-desk-cell">
        <span className="kx-desk-cell-text">
          <Cell text={text} source={source} onOpen={onOpen} />
          {kept.map((k, i) => {
            const href = k.href ?? (source ? `${source}#page:${/\d+/.exec(k.label)?.[0] ?? ""}` : null);
            return href
              ? <a key={i} href={href} className="kx-desk-page kx-desk-kept" title="Where the agent read it" onClick={(e) => { e.preventDefault(); onOpen(href); }}>{k.label}</a>
              : <span key={i} className="kx-desk-kept">{k.label}</span>;
          })}
        </span>
        <span className="kx-desk-cell-tools">
          {corrected && <button type="button" className="kx-desk-cell-tool" aria-label={`Put back what the agent wrote in ${column}`} title="Put back what the agent wrote" onClick={() => onCommit(plain(original))}><Icon name="undo" size={11} /></button>}
          <button type="button" className="kx-desk-cell-tool" aria-label={`Correct ${column}`} title="Correct this cell" onClick={begin}><Icon name="pen" size={11} /></button>
        </span>
      </span>
    </td>
  );
}

function EvidenceView({ work, agent, workspaceId }: { work: DeskWork; agent: AgentState; workspaceId: string }) {
  const table = work.table;
  const [desk, updateDesk] = useDeskState(agent);
  const checked = useMemo(() => new Set(desk.checked), [desk.checked]);
  const edits = desk.edits;
  const [saving, setSaving] = useState<"idle" | "saving" | "saved" | "failed">("idle");
  const [savedHref, setSavedHref] = useState<string | null>(null);
  useEffect(() => { setSaving("idle"); setSavedHref(null); }, [table?.at]);
  if (!table) return <Empty icon="extraction" title="No table yet" text="When the agent extracts or screens studies, it fills a table here that you can check and save as a database." />;
  const rows = correctedRows(table, edits);
  const isCorrected = (r: number, c: number) => cellKey(table, r, c) in edits;
  const corrections = table.rows.reduce((n, row, r) => n + row.filter((_, c) => isCorrected(r, c)).length, 0);
  const sourceOf = (r: number) => table.sources[r] ?? null;
  const rowKey = (r: number) => `${table.at}:${table.rows[r][0]}`;
  const unsureCell = (r: number, c: number) => c > 0 && !isCorrected(r, c) && UNSURE.test(rows[r][c] ?? "");
  const unsure = (r: number) => rows[r].some((_, c) => unsureCell(r, c)) && !checked.has(rowKey(r));
  const toCheck = rows.filter((_, r) => unsure(r)).length;
  const correct = (r: number, c: number, value: string) => {
    const id = cellKey(table, r, c);
    const back = value === plain(table.rows[r][c] ?? "");
    if (back ? !(id in edits) : edits[id] === value) return;
    const next = { ...edits };
    if (back) delete next[id];
    else next[id] = value;
    updateDesk({ edits: next });
    // A saved database holds the old values; offer to save again.
    setSaving("idle");
  };
  const save = async () => {
    setSaving("saving");
    try {
      const db = databaseCommands(workspaceId);
      const title = (agent.title || "Evidence").slice(0, 80);
      const created = await db.create(title);
      const opened = await db.open(created.id);
      const columns = table.header.slice(1).map((name, i) => ({ id: `evidence${i + 1}`, name: plain(name) || `Column ${i + 1}`, type: "text", config: null }));
      const ops: DatabaseOp[] = columns.map((column) => ({ type: "addColumn", column }));
      let rank: string | null = null;
      for (const [r, row] of rows.entries()) {
        rank = await db.rankBetween(rank, null);
        const source = sourceOf(r);
        const link = source ? keyLink(source) : null;
        const cells: Record<string, unknown> = { [opened.schema.titleColumn]: plain(row[0] ?? "") };
        columns.forEach((column, i) => { cells[column.id] = plain(row[i + 1] ?? ""); });
        ops.push({ type: "addRow", rank, subject: link ? { kind: link.kind, id: link.id } : null, cells });
      }
      await db.apply(created.id, opened.revision, ops);
      setSavedHref(`key://${created.kind || "database"}/${encodeURIComponent(created.id)}`);
      setSaving("saved");
    } catch {
      setSaving("failed");
    }
  };
  return (
    <div className="kx-desk-evidence">
      <div className="kx-agent-pane-summary">
        <span>
          {table.rows.length} {table.rows.length === 1 ? "row" : "rows"}
          {toCheck ? <> · <span className="kx-desk-amber">{toCheck} to check</span></> : null}
          {corrections ? <> · {corrections} corrected</> : null}
        </span>
        {saving === "saved" && savedHref
          ? <button type="button" className="kx-agent-button is-small" onClick={() => void agent.openLink(savedHref)}><Icon name="database" size={12} />Open database</button>
          : <button type="button" className="kx-agent-button is-small is-primary" disabled={saving === "saving" || !workspaceId} onClick={() => void save()}>
            <Icon name="database" size={12} />{saving === "saving" ? "Saving…" : "Save as database"}
          </button>}
      </div>
      {!table.linked && <p className="kx-desk-hint">Rows matched to sources by title. Double-click a cell to correct it.</p>}
      {saving === "failed" && <p className="kx-desk-error" role="alert">Couldn’t save the table as a database. Try again.</p>}
      <div className="kx-desk-table-wrap">
        <table className="kx-desk-table">
          <thead><tr>{table.header.map((h, i) => <th key={i}><Cell text={h} source={null} onOpen={() => undefined} /></th>)}<th aria-label="Check" /></tr></thead>
          <tbody>
            {rows.map((row, r) => {
              const source = sourceOf(r);
              const flag = unsure(r);
              return (
                <tr key={r} className={flag ? "is-unsure" : undefined}>
                  {table.header.map((h, c) => (
                    <EvidenceCell key={c} text={row[c] ?? ""} original={table.rows[r][c] ?? ""} corrected={isCorrected(r, c)} unsure={flag && unsureCell(r, c)}
                      source={source} column={plain(h) || `column ${c + 1}`} onOpen={(href) => void agent.openLink(href)} onCommit={(value) => correct(r, c, value)} />
                  ))}
                  <td className="kx-desk-check">
                    {flag && <button type="button" className="kx-agent-button is-small" title="Mark this row as checked"
                      onClick={() => updateDesk({ checked: [...new Set([...desk.checked, rowKey(r)])] })}>Checked</button>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function FilesView({ work, agent }: { work: DeskWork; agent: AgentState }) {
  const [tab, setTab] = useState<"files" | "terminal">(work.files.length ? "files" : "terminal");
  const c = agent.conversation;
  return (
    <div className="kx-agent-pane">
      <div className="kx-desk-subtabs">
        <div className="kx-agent-segmented" role="tablist" aria-label="Files and terminal">
          <button type="button" role="tab" aria-selected={tab === "files"} className={tab === "files" ? "is-on" : ""} onClick={() => setTab("files")}>Files{work.files.length ? <span className="kx-agent-count">{work.files.length}</span> : null}</button>
          <button type="button" role="tab" aria-selected={tab === "terminal"} className={tab === "terminal" ? "is-on" : ""} onClick={() => setTab("terminal")}>Terminal</button>
        </div>
      </div>
      {tab === "files"
        ? <div className="kx-agent-scroll"><DiffView diffs={work.files} snapshotOf={(diff) => snapshotFor(c, diff)} onRevert={(snapshot) => void agent.revertFile(snapshot)} /></div>
        : <TerminalView model={c} />}
    </div>
  );
}

// Changes and Activity come from ui/Changes.tsx and ui/Activity.tsx when they exist; without
// them, their tabs are left out.
type PaneProps = { agent: AgentState; workspaceId?: string; threadId?: string };
const optional = import.meta.glob<Record<string, unknown>>(["./Changes.tsx", "./Activity.tsx"], { eager: true });
const ChangesPane = optional["./Changes.tsx"]?.Changes as ComponentType<PaneProps> | undefined;
const ActivityPane = optional["./Activity.tsx"]?.ActivityLog as ComponentType<PaneProps> | undefined;

type Tab = Mode | "changes" | "activity";
const TAB_LABEL: Record<Tab, string> = { sources: "Sources", draft: "Draft", evidence: "Evidence", files: "Files", changes: "Changes", activity: "Activity" };

// ---------------------------------------------------------------------------------------------
// The sidenote reading view (pane hidden)

/** Sidenote positions: each note at its citation's top, pushed down below the note before it.
 *  Notes whose citation isn't on screen (or not rendered yet) follow the placed ones. */
export function placeNotes(anchors: { href: string; top: number | null }[], heights: Record<string, number>, gap = 8): Record<string, number> {
  const placed: Record<string, number> = {};
  let bottom = -Infinity;
  const order = [...anchors].sort((x, y) => (x.top ?? Infinity) - (y.top ?? Infinity));
  for (const { href, top } of order) {
    const at = Math.max(top ?? (bottom === -Infinity ? 0 : bottom), bottom === -Infinity ? -Infinity : bottom + gap);
    placed[href] = Math.max(0, Math.round(at));
    bottom = placed[href] + (heights[href] ?? 0);
  }
  return placed;
}

// Below this width the margin stacks its notes as a list instead of setting them beside the text.
const SIDENOTES_ALIGN_FROM = 760;
const BLOCK = "p, li, tr, blockquote, h1, h2, h3, h4, h5, h6, pre";

function Sidenotes({ work, conversation, hovered, onHover, onOpen }: { work: DeskWork; conversation: ReactNode; hovered: string | null; onHover: (href: string | null) => void; onOpen: (href: string) => void }) {
  const cited = work.sources.filter((s) => s.state === "cited");
  const steps = work.steps.slice(-40);
  const root = useRef<HTMLDivElement>(null);
  const reading = useRef<HTMLDivElement>(null);
  const margin = useRef<HTMLElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const notes = useRef(new Map<string, HTMLElement>());
  const [narrow, setNarrow] = useState(false);
  const [tops, setTops] = useState<Record<string, number> | null>(null);
  const hrefs = cited.map((s) => s.href).join(" ");

  useLayoutEffect(() => {
    const rootEl = root.current, readingEl = reading.current, marginEl = margin.current;
    if (!rootEl || !readingEl || !marginEl) return;
    let frame = 0;
    const scrollerOf = () => readingEl.querySelector<HTMLElement>(".kx-agent-scroll");
    // Follow the conversation's scroll without a render: move the notes' layer with it.
    let following = false;
    const follow = () => {
      const scroller = scrollerOf();
      if (layer.current) layer.current.style.transform = following && scroller ? `translateY(${-scroller.scrollTop}px)` : "";
    };
    const measure = () => {
      frame = 0;
      const isNarrow = rootEl.clientWidth > 0 && rootEl.clientWidth < SIDENOTES_ALIGN_FROM;
      setNarrow(isNarrow);
      const scroller = scrollerOf();
      following = !isNarrow && !!scroller;
      if (!following || !scroller) { setTops(null); follow(); return; }
      const box = scroller.getBoundingClientRect();
      const offset = box.top - marginEl.getBoundingClientRect().top;
      const first = new Map<string, number>();
      for (const chip of readingEl.querySelectorAll<HTMLAnchorElement>("a.kx-agent-cite")) {
        const base = keyLink(chip.getAttribute("href") ?? "")?.base;
        if (!base || first.has(base)) continue;
        const block = chip.closest<HTMLElement>(BLOCK) ?? chip;
        first.set(base, block.getBoundingClientRect().top - box.top + scroller.scrollTop + offset);
      }
      const heights: Record<string, number> = {};
      for (const [href, el] of notes.current) heights[href] = el.offsetHeight;
      const next = placeNotes(hrefs.split(" ").filter(Boolean).map((href) => ({ href, top: first.get(href) ?? null })), heights);
      setTops((old) => JSON.stringify(old) === JSON.stringify(next) ? old : next);
      follow();
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(measure); };
    measure();
    const resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
    resize?.observe(rootEl);
    resize?.observe(readingEl);
    const items = readingEl.querySelector(".kx-agent-items");
    if (items) resize?.observe(items);
    // Streaming text, new rows from the virtual list and late images all move the citations.
    const mutations = typeof MutationObserver === "undefined" ? null : new MutationObserver(schedule);
    mutations?.observe(readingEl, { childList: true, subtree: true, characterData: true });
    readingEl.addEventListener("scroll", follow, true);
    window.addEventListener("resize", schedule);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      resize?.disconnect();
      mutations?.disconnect();
      readingEl.removeEventListener("scroll", follow, true);
      window.removeEventListener("resize", schedule);
    };
  }, [hrefs]);

  const aligned = !narrow && tops !== null;
  return (
    <div ref={root} className={`kx-desk-sidenotes${narrow ? " is-stacked" : ""}`}>
      <ol className="kx-desk-timeline" aria-label="Steps">
        {steps.map((step) => {
          const label = describe(step);
          return (
            <li key={step.id} className={`is-${step.status}`} title={label.full}>
              <span className="kx-desk-timeline-dot" aria-hidden="true" />
              <span className="kx-desk-timeline-text">{label.text}</span>
            </li>
          );
        })}
      </ol>
      <div ref={reading} className="kx-desk-reading">{conversation}</div>
      <aside ref={margin} className={`kx-desk-margin${aligned ? " is-aligned" : ""}`} aria-label="Sources cited">
        <div ref={layer} className="kx-desk-margin-layer">
          {cited.map((s) => (
            <div key={s.href} className="kx-desk-sidenote" style={aligned ? { top: tops[s.href] ?? 0 } : undefined}
              ref={(el) => { if (el) notes.current.set(s.href, el); else notes.current.delete(s.href); }}>
              <SourceRow source={s} hovered={hovered === s.href} onHover={onHover} onOpen={onOpen} />
            </div>
          ))}
        </div>
      </aside>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// The desk

const read = (key: string, fallback: number) => { try { return Number(localStorage.getItem(key)) || fallback; } catch { return fallback; } };
const write = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* private mode */ } };
const THREADS = { min: 220, max: 380, reset: 264 };
const PANE = { min: 300, max: 900, reset: 400 };
const RAIL = 48;
const MAIN_MIN = 420;
const DRAFT_MAIN_MIN = 360;
const OVERLAY_BELOW = 1100;
const SIDENOTES_FROM = 1150;

export function AgentDesk({ agent, search }: SurfaceProps) {
  const root = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(1280);
  const [threadsWidth, setThreadsWidth] = useState(() => read("key.agent.window.threads", THREADS.reset));
  const [paneWidth, setPaneWidth] = useState(() => read("key.agent.window.side", PANE.reset));
  const [threadsOpen, setThreadsOpen] = useState(true);
  const [paneOpen, setPaneOpen] = useState(() => { try { return localStorage.getItem("key.agent.window.sideOpen") !== "false"; } catch { return true; } });
  const [picked, setPicked] = useState<{ thread: string | null; turn: number; tab: Tab } | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const [setup, setSetup] = useState<ProviderId | null>(null);
  const commands = useCommands(agent);
  const c = agent.conversation;
  const work = useMemo(() => deskWork(c), [c]);
  const workspaceId = agent.context.workspaceId || agent.threads.find((t) => t.id === agent.selected)?.workspaceId || "";

  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    setWidth(el.clientWidth || 1280);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // The tabs this thread has, and the one shown: the user's pick for this turn, else the mode.
  const tabs: Tab[] = [
    "sources",
    ...(work.drafts.length || work.noteEdits.length ? ["draft" as const] : []),
    ...(work.table ? ["evidence" as const] : []),
    ...(work.files.length || work.commands.length ? ["files" as const] : []),
    ...(ChangesPane ? ["changes" as const] : []),
    ...(ActivityPane ? ["activity" as const] : []),
  ];
  const pick = picked && picked.thread === agent.selected && picked.turn === c.turn && tabs.includes(picked.tab) ? picked.tab : null;
  const tab: Tab = pick ?? (tabs.includes(work.mode) ? work.mode : "sources");
  const drafting = tab === "draft";

  // Writing collapses the thread list to a rail; narrow windows lose it altogether.
  const fullThreads = threadsOpen && !drafting && width >= 900;
  const threadsCol = fullThreads ? threadsWidth : width >= 720 ? RAIL : 0;
  const mainMin = drafting ? DRAFT_MAIN_MIN : MAIN_MIN;
  const room = width - threadsCol - mainMin;
  const overlay = width < OVERLAY_BELOW || room < PANE.min;
  const wanted = drafting ? Math.max(paneWidth, Math.round((width - threadsCol) * 0.58)) : paneWidth;
  const pane = overlay ? Math.min(wanted, Math.max(PANE.min, width - threadsCol - 48)) : Math.min(wanted, room);
  const showPane = paneOpen;
  const toggle = useCallback(() => setPaneOpen((open) => { write("key.agent.window.sideOpen", String(!open)); return !open; }), []);

  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (!e.metaKey || e.altKey || e.ctrlKey) return;
      if (e.key === "n" && !e.shiftKey) { e.preventDefault(); void agent.open(null); requestAnimationFrame(() => root.current?.querySelector<HTMLTextAreaElement>(".kx-agent-composer textarea")?.focus()); }
      else if (e.key === "\\" && !e.shiftKey) { e.preventDefault(); toggle(); }
      else if (e.key.toLowerCase() === "f" && e.shiftKey) { e.preventDefault(); setThreadsOpen(true); requestAnimationFrame(() => root.current?.querySelector<HTMLInputElement>(".kx-agent-search input")?.focus()); }
    };
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  }, [agent, toggle]);

  const sourcesByHref = useMemo(() => new Map(work.sources.map((s) => [s.href, s])), [work.sources]);
  const cites: Citations = useMemo(() => ({
    numberOf: (href) => sourcesByHref.get(href)?.num ?? null,
    kindOf: (href) => { const s = sourcesByHref.get(href); return s ? (s.kind === "note" ? "note" : s.type ?? s.kind) : null; },
    titleOf: (href) => sourcesByHref.get(href)?.title ?? null,
    hovered,
    onHover: setHovered,
  }), [sourcesByHref, hovered]);
  const open = useCallback((href: string) => void agent.openLink(href), [agent]);

  const current = agent.threads.find((t) => t.id === agent.selected);
  const sidenotes = !showPane && width >= SIDENOTES_FROM && agent.selected !== null;
  const columns = `${threadsCol ? `${threadsCol}px ` : ""}minmax(${mainMin}px, 1fr)${showPane && !overlay ? ` ${pane}px` : ""}`;

  let body: ReactNode = null;
  if (tab === "sources") body = <div className="kx-agent-scroll"><SourcesView work={work} hovered={hovered} onHover={setHovered} onOpen={open} /></div>;
  else if (tab === "draft") body = <div className="kx-agent-scroll"><DraftView work={work} agent={agent} /></div>;
  else if (tab === "evidence") body = <div className="kx-agent-scroll"><EvidenceView work={work} agent={agent} workspaceId={workspaceId} /></div>;
  else if (tab === "files") body = <FilesView key={agent.selected ?? "new"} work={work} agent={agent} />;
  else if (tab === "changes" && ChangesPane) body = <div className="kx-agent-scroll"><ChangesPane agent={agent} workspaceId={workspaceId} threadId={agent.selected ?? undefined} /></div>;
  else if (tab === "activity" && ActivityPane) body = <div className="kx-agent-scroll"><ActivityPane agent={agent} workspaceId={workspaceId} threadId={agent.selected ?? undefined} /></div>;

  return (
    <div ref={root} className={`kx-agent kx-agent-window kx-desk key-ui-root${fullThreads ? "" : " is-threads-hidden"}${threadsCol === RAIL ? " has-rail" : ""}${drafting ? " is-drafting" : ""}`}
      style={{ gridTemplateColumns: columns } as CSSProperties}
      onKeyDown={(e) => { if (e.key === "Escape" && c.running && !e.defaultPrevented) { e.preventDefault(); void agent.interrupt(); } }}>
      {fullThreads ? (
        <nav className="kx-agent-threads" aria-label="Threads">
          <header className="kx-agent-header">
            <span className="kx-agent-spring" />
            <button type="button" className="kx-agent-icon" aria-label="Collapse threads" title="Collapse threads" onClick={() => setThreadsOpen(false)}><Icon name="sidebar" size={16} /></button>
            <button type="button" className="kx-agent-icon" aria-label="New thread" title="New thread (⌘N)" onClick={() => void agent.open(null)}><Icon name="plus" size={16} /></button>
          </header>
          <ThreadList agent={agent} byState />
          <Sash label="Resize threads" side="left" value={threadsWidth} min={THREADS.min} max={THREADS.max} reset={THREADS.reset}
            onChange={(w) => { setThreadsWidth(w); write("key.agent.window.threads", String(w)); }} />
        </nav>
      ) : threadsCol === RAIL ? (
        <nav className="kx-agent-threads kx-desk-rail-wrap" aria-label="Threads">
          <ThreadRail agent={agent} onExpand={() => { setThreadsOpen(true); if (drafting) setPicked({ thread: agent.selected, turn: c.turn, tab: "sources" }); }} />
        </nav>
      ) : null}
      <main className="kx-agent-main">
        <header className="kx-agent-header">
          {!threadsCol && <button type="button" className="kx-agent-icon" aria-label="Show threads" title="Show threads" onClick={() => setThreadsOpen(true)}><Icon name="sidebar" size={16} /></button>}
          <div className="kx-agent-title">
            <span className="kx-agent-header-title">{agent.selected ? agent.title : "New thread"}</span>
            {agent.selected && c.provider && <span className="kx-agent-header-meta">{PROVIDER_LABEL[c.provider]} · {modelLabel(c.provider, c.model, agent.lists[c.provider])}</span>}
          </div>
          {current?.status && current.status !== "idle" && <span className={`kx-agent-state is-${current.status}`}><StatusDot status={current.status} />{current.status === "running" ? "Running" : current.status === "waiting" ? "Needs you" : "Stopped"}</span>}
          <span className="kx-agent-spring" />
          {agent.selected && <AllowedButton agent={agent} />}
          <button type="button" className={`kx-agent-icon${showPane ? " is-on" : ""}`} aria-pressed={showPane} aria-label={showPane ? "Hide the work pane" : "Show the work pane"}
            title={showPane ? "Hide the work pane for the reading view (⌘\\)" : "Show the work pane (⌘\\)"} onClick={toggle}>
            <Icon name="panelRight" size={16} filled={showPane} />
          </button>
        </header>
        <CiteContext.Provider value={cites}>
          <Thread agent={agent} search={search} onSetup={(p) => setSetup(p.id)} commands={commands}
            around={sidenotes ? (conversation) => <Sidenotes work={work} conversation={conversation} hovered={hovered} onHover={setHovered} onOpen={open} /> : undefined} />
        </CiteContext.Provider>
      </main>
      {showPane && (
        <aside className={`kx-agent-side kx-desk-pane${overlay ? " is-overlay" : ""}`} aria-label="Work pane" style={overlay ? { width: pane } : undefined}>
          {!overlay && (
            <Sash label="Resize the work pane" side="right" value={pane} min={PANE.min} max={PANE.max} reset={PANE.reset}
              onChange={(w) => { setPaneWidth(w); write("key.agent.window.side", String(w)); }} />
          )}
          <header className="kx-agent-header">
            <div className="kx-agent-segmented" role="tablist" aria-label="Work pane">
              {tabs.map((t) => (
                <button key={t} type="button" role="tab" aria-selected={tab === t} className={tab === t ? "is-on" : ""}
                  onClick={() => setPicked({ thread: agent.selected, turn: c.turn, tab: t })}>
                  {TAB_LABEL[t]}
                  {t === "sources" && work.sources.some((s) => s.state === "cited") ? <span className="kx-agent-count">{work.sources.filter((s) => s.state === "cited").length}</span> : null}
                  {t === "evidence" && work.table ? <span className="kx-agent-count">{work.table.rows.length}</span> : null}
                </button>
              ))}
            </div>
            <span className="kx-agent-spring" />
            {overlay && <button type="button" className="kx-agent-icon" aria-label="Hide the work pane" title="Hide (⌘\\)" onClick={toggle}><Icon name="close" size={14} /></button>}
          </header>
          <div className="kx-agent-pane" role="tabpanel" aria-label={TAB_LABEL[tab]}>
            <CiteContext.Provider value={cites}>{body}</CiteContext.Provider>
          </div>
        </aside>
      )}
      {setup && <SetupSheet agent={agent} provider={setup} onClose={() => setSetup(null)} />}
    </div>
  );
}
