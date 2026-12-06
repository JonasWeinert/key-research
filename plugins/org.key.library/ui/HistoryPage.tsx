// The workspace's History view (palette "Show History", Library › Show History): every change in
// the workspace, newest first, filtered by item, kind, who made it and when, a page at a time,
// with the history's actions (HistoryList). history.list returns the latest 200 at most.
import { useCallback, useEffect, useMemo, useState } from "react";
import { libraryAction } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
import { shellUi } from "../../../apps/key-office/apps/key/src/renderer/actions-shell";
import { bridge } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { Waiting } from "../../../apps/key-office/apps/key/src/renderer/motion";
import { threadTitles } from "./agent-provenance";
import { HistoryList } from "./HistoryList";
import { DATE_RANGES, MOST, NO_FILTER, PAGE, changes, filterHistory, kindText, loadHistory, optionalActions, type DateRange, type HistoryFilter, type JournalEntry } from "./history-model";

export default function HistoryPage({ workspaceId, active = true }: { workspaceId: string; active?: boolean }) {
  const [limit, setLimit] = useState(PAGE);
  const [shown, setShown] = useState(PAGE);
  const [entries, setEntries] = useState<JournalEntry[]>();
  const [titles, setTitles] = useState<Map<string, string>>(new Map());
  const [threads, setThreads] = useState<Map<string, string>>();
  const [canPin, setCanPin] = useState(false);
  const [error, setError] = useState<string>();
  const [filter, setFilter] = useState<HistoryFilter>(NO_FILTER);
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  useEffect(() => (active ? bridge().on?.("library-changed", reload) : undefined), [active, reload]);
  useEffect(() => void optionalActions(workspaceId).then((o) => setCanPin(o.pin)), [workspaceId]);
  useEffect(() => {
    if (!active) return;
    let current = true;
    loadHistory(workspaceId, { limit })
      .then(async (found) => {
        if (!current) return;
        setEntries(found);
        setError(undefined);
        if (found.some((e) => e.actor)) void threadTitles().then((t) => current && setThreads(t));
        const ids = [...new Set(found.flatMap((e) => e.ids))].filter((id) => !titles.has(id)).slice(0, MOST);
        if (!ids.length) return;
        const page = await libraryAction("library.source.list", { workspaceId, ids, limit: ids.length }).catch(() => null);
        if (current && page?.items.length) setTitles((old) => new Map([...old, ...page.items.map((s) => [s.id, s.title || "Untitled"] as const)]));
      })
      .catch((e) => current && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      current = false;
    };
    // `titles` only skips ids already named; a change to it needs no new read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId, limit, active, tick]);

  const kinds = useMemo(() => [...new Set((entries ?? []).map((e) => e.kind))].sort((a, b) => kindText(a).localeCompare(kindText(b))), [entries]);
  const matching = useMemo(() => filterHistory(entries ?? [], filter, titles), [entries, filter, titles]);
  const filtered = filter !== NO_FILTER;
  const page = matching.slice(0, shown);
  // More rows may be read (up to the most history.list returns) or are only hidden.
  const moreToRead = !!entries && entries.length === limit && limit < MOST;
  const more = page.length < matching.length || moreToRead;
  const set = (patch: Partial<HistoryFilter>) => {
    setFilter((old) => ({ ...old, ...patch }));
    setShown(PAGE);
  };
  const showMore = () => {
    setShown((n) => n + PAGE);
    if (moreToRead && shown + PAGE > matching.length) setLimit((n) => Math.min(MOST, n + PAGE));
  };

  return (
    <section className="kx-history-page" aria-label="History">
      <header className="kx-history-head">
        <div className="kx-history-headline">
          <h1>History</h1>
          <span className="kx-history-count" role="status">
            {entries ? (filtered ? `${matching.length} of ${changes(entries.length)}` : changes(entries.length)) : ""}
          </span>
        </div>
        <div className="kx-history-filters" role="group" aria-label="Filter the history">
          <input className="kx-history-search" type="search" aria-label="Item" placeholder="Item" value={filter.item} onChange={(e) => set({ item: e.target.value })} />
          <select aria-label="Kind of change" value={filter.kind} onChange={(e) => set({ kind: e.target.value })}>
            <option value="">All kinds</option>
            {kinds.map((kind) => (
              <option key={kind} value={kind}>
                {kindText(kind)}
              </option>
            ))}
          </select>
          <select aria-label="Made by" value={filter.who} onChange={(e) => set({ who: e.target.value as HistoryFilter["who"] })}>
            <option value="anyone">Anyone</option>
            <option value="person">You</option>
            <option value="agent">The agent</option>
          </select>
          <select aria-label="When" value={filter.date} onChange={(e) => set({ date: e.target.value as DateRange })}>
            {DATE_RANGES.map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
          {filtered && (
            <button type="button" className="kx-page-action" onClick={() => set(NO_FILTER)}>
              Clear
            </button>
          )}
        </div>
      </header>
      <div className="kx-history-body">
        {error ? (
          <p className="kx-history-error" role="alert">
            {error}
          </p>
        ) : !entries ? (
          <div className="kx-history-empty">
            <Waiting size={16} aria-label="Loading the history" />
          </div>
        ) : (
          <>
            <HistoryList
              workspaceId={workspaceId}
              entries={page}
              all={entries}
              titles={titles}
              threads={threads}
              canPin={canPin}
              total={more ? -1 : matching.length}
              label="Changes in this workspace"
              onChanged={reload}
              onOpenItem={(id, title) => void shellUi.openSource({ workspaceId, sourceId: id, title })}
              empty={filtered ? "No changes match." : "No changes yet."}
            />
            {more && (
              <button type="button" className="kx-page-action kx-history-more-button" onClick={showMore}>
                Show Older Changes
              </button>
            )}
            {entries.length >= MOST && page.length >= matching.length && <p className="kx-history-note">The latest {MOST} changes are listed here.</p>}
          </>
        )}
      </div>
    </section>
  );
}
