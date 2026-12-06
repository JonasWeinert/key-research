// A source page's History section: the item's changes, newest first (history.list with its
// sourceId, older pages from its cursor), with the history's actions (HistoryList). Folded until
// opened, so a page that is only read asks for nothing.
import { useCallback, useEffect, useRef, useState } from "react";
import { bridge } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { Waiting } from "../../../apps/key-office/apps/key/src/renderer/motion";
import { threadTitles } from "./agent-provenance";
import { HistoryList } from "./HistoryList";
import { MOST, loadHistory, optionalActions, type JournalEntry } from "./history-model";

export function SourceHistory({ workspaceId, sourceId, open, onOpen }: { workspaceId: string; sourceId: string; open: boolean; onOpen: (open: boolean) => void }) {
  const [entries, setEntries] = useState<JournalEntry[]>();
  const [next, setNext] = useState<number | null>(null);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string>();
  const [canPin, setCanPin] = useState(false);
  const [threads, setThreads] = useState<Map<string, string>>();
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  const section = useRef<HTMLElement>(null);
  // Changes read so far, kept when the history is read again after a change.
  const loaded = useRef(MOST);
  const showOlder = () => {
    if (next == null || reading) return;
    setReading(true);
    loadHistory(workspaceId, { sourceId, limit: MOST, before: next })
      .then((found) => {
        setEntries((old) => {
          const have = new Set((old ?? []).map((e) => e.seq));
          const all = [...(old ?? []), ...found.entries.filter((e) => !have.has(e.seq))];
          loaded.current = Math.max(MOST, all.length);
          return all;
        });
        setNext(found.next);
        if (found.entries.some((e) => e.actor)) void threadTitles().then(setThreads);
      })
      .catch((e) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setReading(false));
  };
  useEffect(() => (open ? bridge().on?.("library-changed", reload) : undefined), [open, reload]);
  useEffect(() => {
    if (!open) return;
    let current = true;
    loadHistory(workspaceId, { sourceId, limit: Math.max(MOST, loaded.current) })
      .then(({ entries: found, next }) => {
        if (!current) return;
        setEntries(found);
        setNext(next);
        setError(undefined);
        if (found.some((e) => e.actor)) void threadTitles().then((t) => current && setThreads(t));
      })
      .catch((e) => current && setError(e instanceof Error ? e.message : String(e)));
    void optionalActions(workspaceId).then((o) => current && setCanPin(o.pin));
    return () => {
      current = false;
    };
  }, [open, workspaceId, sourceId, tick]);
  useEffect(() => {
    if (open) section.current?.scrollIntoView?.({ block: "nearest" });
  }, [open]);
  return (
    <section ref={section} className="kx-page-section kx-source-history" data-part-of="history" data-open={open}>
      <h3>
        <button type="button" className="kx-source-history-toggle" aria-expanded={open} onClick={() => onOpen(!open)}>
          <Icon name="chevronRight" size={10} className="kx-source-history-chevron" aria-hidden />
          History
          {entries && entries.length > 0 && <span className="kx-count">{next != null ? `${entries.length}+` : entries.length}</span>}
        </button>
      </h3>
      {open &&
        (error ? (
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
              entries={entries}
              sourceId={sourceId}
              threads={threads}
              canPin={canPin}
              total={next != null ? -1 : entries.length}
              label="Changes to this item"
              onChanged={reload}
              empty="No changes to this item yet."
            />
            {next != null && (
              <button type="button" className="kx-page-action kx-history-more-button" disabled={reading} onClick={showOlder}>
                Show Older Changes
              </button>
            )}
          </>
        ))}
    </section>
  );
}
