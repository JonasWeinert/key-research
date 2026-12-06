// The work pane's Activity tab (permissions.html §4): the thread's whole timeline with clock
// times, filters (Searches, Reads, Changes, Problems) and a running tally; the Search log,
// every query with where it ran and its hits, ready for a methods section; and Copy as
// methods, a plain paragraph of what was searched, read and changed. Export saves the timeline
// as a text file, where you choose or straight into one of the workspace's linked folders.
import { useMemo, useRef, useState } from "react";
import { libraryAction } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
import { shellUi } from "../../../apps/key-office/apps/key/src/renderer/actions-shell";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { Popover } from "./Popover";
import { describe, purpose, queryOfItem, type Purpose } from "./labels";
import { PROVIDER_LABEL, type ToolItem } from "./model";
import { TraceStep } from "./ToolRows";
import type { AgentState } from "./useAgent";
import "./agent-perms.css";

const FILTERS: { id: Purpose; label: string }[] = [
  { id: "looked", label: "Searches" }, { id: "read", label: "Reads" }, { id: "changed", label: "Changes" }, { id: "failed", label: "Problems" },
];
const clock = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" });

export type SearchLogRow = { at: number; query: string; where: string; hits: number | null; ok: boolean };

/** Where a search ran, in words. */
function whereOf(item: ToolItem): string {
  const name = (item.call?.name ?? item.title).toLowerCase();
  if (/web|fetch/.test(name)) return "The web";
  if (/openalex|scholarly|lookup/.test(name)) return "OpenAlex";
  if (/note/.test(name)) return "Notes";
  if (/library|source|find|search/.test(name) && item.call) return "Your library";
  if (item.tool === "command" || !item.call) return "Files";
  return item.call.title ?? item.call.name;
}

/** Every query the thread ran, oldest first. */
export function searchLog(items: ToolItem[]): SearchLogRow[] {
  const rows: SearchLogRow[] = [];
  for (const item of items) {
    const query = queryOfItem(item) ?? (purpose(item) === "looked" ? describe(item).code : null);
    if (!query) continue;
    rows.push({ at: item.call?.startedAt ?? item.at, query, where: whereOf(item), hits: item.call?.count ?? null, ok: item.status !== "failed" && item.call?.ok !== false });
  }
  return rows;
}

/** "On 5 December 2026 an AI agent (Claude Code, run in Key) searched …". */
export function methodsParagraph(items: ToolItem[], provider: string | null, now = Date.now()): string {
  const log = searchLog(items).filter((r) => r.ok);
  const first = items[0]?.call?.startedAt ?? items[0]?.at ?? now;
  const date = new Date(first).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
  const who = `an AI agent (${provider ?? "a coding agent"}, run in Key)`;
  const groups = new Map<string, SearchLogRow[]>();
  for (const row of log) groups.set(row.where, [...(groups.get(row.where) ?? []), row]);
  const list = (parts: string[]) => (parts.length <= 1 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`);
  const searched = [...groups].map(([where, rows]) => `${where === "Your library" ? "the library" : where === "Files" ? "the project files" : where === "The web" ? "the web" : where} for ${list(rows.map((r) => `“${r.query}”${r.hits !== null ? ` (${r.hits} ${r.hits === 1 ? "result" : "results"})` : ""}`))}`);
  const read = items.filter((i) => purpose(i) === "read").length;
  const changes = items.filter((i) => purpose(i) === "changed");
  const approved = changes.filter((i) => i.decision === "allow").length;
  const sentences = [
    searched.length ? `On ${date}, ${who} searched ${list(searched)}.` : `On ${date}, ${who} worked in the library.`,
    read ? `It read ${read} ${read === 1 ? "item" : "items"}.` : null,
    changes.length ? `It made ${changes.length} ${changes.length === 1 ? "change" : "changes"}${approved ? `, ${approved} of them approved one by one by the researcher` : ""}; every change is recorded and can be undone.` : null,
  ];
  return sentences.filter(Boolean).join(" ");
}

const PURPOSE_WORD: Record<Purpose, string> = { looked: "Searched", read: "Read", changed: "Changed", failed: "Couldn’t" };

/** The thread's timeline as plain text: a heading, every step with its clock time, the search
 *  log and the methods paragraph. */
export function timelineText(title: string, provider: string | null, tools: ToolItem[]): string {
  const first = tools[0]?.call?.startedAt ?? tools[0]?.at ?? Date.now();
  const day = new Date(first).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
  const lines = [title || "Agent thread", `${provider ?? "Agent"} in Key · ${day}`, "", "Timeline", ""];
  for (const item of tools) {
    const label = describe(item);
    const detail = label.code ? ` — ${label.code}` : "";
    lines.push(`${clock(item.call?.startedAt ?? item.at)}  ${PURPOSE_WORD[purpose(item)].padEnd(8)}  ${label.text}${detail}`);
  }
  const log = searchLog(tools);
  if (log.length) {
    lines.push("", "Search log", "");
    for (const row of log) lines.push(`${clock(row.at)}  ${row.where}: “${row.query}” — ${row.ok ? (row.hits ?? "–") : "failed"}`);
  }
  lines.push("", "Methods", "", methodsParagraph(tools, provider), "");
  return lines.join("\n");
}

/** A file name from the thread's title. */
const fileName = (title: string) => `${(title || "Agent thread").replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80)} — timeline`;

type Folder = { id: string; name: string; path: string; missing: boolean };

/** Export: the timeline as a .txt where you choose, or into a linked folder. */
function ExportMenu({ text, name, workspaceId }: { text: string; name: string; workspaceId: string | null }) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [folders, setFolders] = useState<Folder[] | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const show = (message: string) => { setNote(message); setTimeout(() => setNote(null), 2500); };
  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (next && workspaceId) {
      setFolders(null);
      libraryAction("library.folder.list", { workspaceId } as never)
        .then((list) => setFolders((list as unknown as Folder[]).filter((f) => !f.missing)), () => setFolders([]));
    }
  };
  const saveAs = () => {
    setOpen(false);
    void shellUi.shareSave<{ path?: string | null }>({ text, name, extension: "txt", filterName: "Text" })
      .then((r) => { if (r?.path) show("Saved"); }, (e: Error) => show(e.message));
  };
  const saveTo = (folder: Folder) => {
    if (!workspaceId) return;
    setOpen(false);
    libraryAction("library.file.create", { workspaceId, folderId: folder.id, name: `${name}.txt`, text } as never)
      .then((file) => show(`Saved to ${folder.name} as ${(file as unknown as { name?: string }).name ?? `${name}.txt`}`), (e: Error) => show(e.message));
  };
  return (
    <>
      {note && <span className="kx-agent-activity-note" role="status" title={note}>{note}</span>}
      <button ref={anchor} type="button" className="kx-agent-button is-small" aria-haspopup="menu" aria-expanded={open} disabled={!text} onClick={toggle}>
        Export <Icon name="chevronDown" size={12} />
      </button>
      {open && (
        <Popover anchor={anchor} onClose={() => setOpen(false)} label="Export the timeline" width={280} className="kx-agent-export-pop">
          <div role="menu" className="kx-agent-export">
            <button type="button" role="menuitem" onClick={saveAs}><Icon name="download" size={14} /><span>Save as text file…</span></button>
            <h4>Add to a linked folder</h4>
            {folders === null ? <p className="kx-agent-export-empty">Looking…</p>
              : folders.length ? folders.map((f) => (
                <button key={f.id} type="button" role="menuitem" title={f.path} onClick={() => saveTo(f)}><Icon name="folder" size={14} /><span>{f.name}</span></button>
              ))
              : <p className="kx-agent-export-empty">This workspace has no linked folders.</p>}
          </div>
        </Popover>
      )}
    </>
  );
}

export function ActivityLog({ agent, threadId }: { agent: AgentState; workspaceId?: string | null; threadId?: string | null }) {
  const [tab, setTab] = useState<"timeline" | "searches">("timeline");
  const [filters, setFilters] = useState<Set<Purpose>>(() => new Set());
  const [query, setQuery] = useState("");
  const [copied, setCopied] = useState(false);
  const tools = useMemo(() => agent.conversation.items.filter((i): i is ToolItem => i.kind === "tool"), [agent.conversation.items]);
  const counts = useMemo(() => Object.fromEntries(FILTERS.map((f) => [f.id, tools.filter((t) => purpose(t) === f.id).length])) as Record<Purpose, number>, [tools]);
  const needle = query.trim().toLowerCase();
  const shown = tools.filter((t) => (!filters.size || filters.has(purpose(t))) && (!needle || `${describe(t).text} ${describe(t).full} ${t.call ? JSON.stringify(t.call.input) : ""}`.toLowerCase().includes(needle)));
  const log = useMemo(() => searchLog(tools), [tools]);
  const provider = agent.conversation.provider ? PROVIDER_LABEL[agent.conversation.provider] : null;
  if (!(threadId ?? agent.selected)) return <div className="kx-agent-pane-empty">Choose a thread to see its activity.</div>;
  const copy = () => {
    const text = methodsParagraph(tools, provider);
    void navigator.clipboard?.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); });
  };
  return (
    <div className="kx-agent-activity">
      <header className="kx-agent-activity-head">
        <div className="kx-agent-segmented" role="group" aria-label="Show">
          <button type="button" aria-pressed={tab === "timeline"} onClick={() => setTab("timeline")}>Timeline</button>
          <button type="button" aria-pressed={tab === "searches"} onClick={() => setTab("searches")}>Search log</button>
        </div>
        <span className="kx-agent-spring" />
        <button type="button" className="kx-agent-button is-small" disabled={!tools.length} onClick={copy}>{copied ? "Copied" : "Copy as methods"}</button>
        <ExportMenu text={tools.length ? timelineText(agent.title, provider, tools) : ""} name={fileName(agent.title)} workspaceId={agent.context.workspaceId ?? null} />
      </header>
      {tab === "timeline" ? (
        <>
          <div className="kx-agent-activity-filters">
            {FILTERS.map((f) => (
              <button key={f.id} type="button" className="kx-agent-chip-toggle" aria-pressed={filters.has(f.id)} onClick={() => {
                const next = new Set(filters);
                if (next.has(f.id)) next.delete(f.id); else next.add(f.id);
                setFilters(next);
              }}>{f.label} <span>{counts[f.id]}</span></button>
            ))}
            <span className="kx-agent-spring" />
            <input className="kx-agent-activity-search" type="search" placeholder="Search the log" aria-label="Search the log" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
          {shown.length ? (
            <ol className="kx-agent-activity-list">
              {shown.map((item) => (
                <li key={item.id}>
                  <time dateTime={new Date(item.call?.startedAt ?? item.at).toISOString()}>{clock(item.call?.startedAt ?? item.at)}</time>
                  <ul className="kx-agent-trace-group"><TraceStep item={item} /></ul>
                </li>
              ))}
            </ol>
          ) : <div className="kx-agent-pane-empty">{tools.length ? "Nothing matches." : "The agent hasn’t done anything in this thread yet."}</div>}
        </>
      ) : log.length ? (
        <div className="kx-agent-activity-list">
          <table className="kx-agent-searchlog">
            <thead><tr><th>Time</th><th>Query</th><th>Where</th><th>Hits</th></tr></thead>
            <tbody>
              {log.map((row, i) => (
                <tr key={i}>
                  <td>{clock(row.at)}</td>
                  <td>{row.query}</td>
                  <td>{row.where}</td>
                  <td className="is-num">{row.ok ? row.hits ?? "–" : "failed"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="kx-agent-methods">{methodsParagraph(tools, provider)}</p>
        </div>
      ) : <div className="kx-agent-pane-empty">No searches in this thread yet.</div>}
    </div>
  );
}
