// A source page's History section: the item's changes, newest first (history.list with its
// sourceId), with the history's actions (HistoryList). Folded until opened, so a page that is
// only read asks for nothing.
import { useCallback, useEffect, useRef, useState } from "react";
import { bridge } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { Waiting } from "../../../apps/key-office/apps/key/src/renderer/motion";
import { threadTitles } from "./agent-provenance";
import { HistoryList } from "./HistoryList";
import { MOST, loadHistory, optionalActions, type JournalEntry } from "./history-model";

export function SourceHistory({ workspaceId, sourceId, open, onOpen }: { workspaceId: string; sourceId: string; open: boolean; onOpen: (open: boolean) => void }) {
  const [entries, setEntries] = useState<JournalEntry[]>();
  const [error, setError] = useState<string>();
  const [canPin, setCanPin] = useState(false);
  const [threads, setThreads] = useState<Map<string, string>>();
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  const section = useRef<HTMLElement>(null);
  useEffect(() => (open ? bridge().on?.("library-changed", reload) : undefined), [open, reload]);
  useEffect(() => {
    if (!open) return;
    let current = true;
    loadHistory(workspaceId, { sourceId, limit: MOST })
      .then((found) => {
        if (!current) return;
        setEntries(found);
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
          {entries && entries.length > 0 && <span className="kx-count">{entries.length}</span>}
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
          <HistoryList
            workspaceId={workspaceId}
            entries={entries}
            sourceId={sourceId}
            threads={threads}
            canPin={canPin}
            label="Changes to this item"
            onChanged={reload}
            empty="No changes to this item yet."
          />
        ))}
    </section>
  );
}
