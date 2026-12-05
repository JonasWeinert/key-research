// The work pane's Activity tab (permissions.html §4): the thread's whole timeline with clock
// times, filters (Searches, Reads, Changes, Problems) and a running tally; the Search log,
// every query with where it ran and its hits, ready for a methods section; and Copy as
// methods, a plain paragraph of what was searched, read and changed.
import { useMemo, useState } from "react";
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
