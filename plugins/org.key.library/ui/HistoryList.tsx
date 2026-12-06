// The rows of a history (history-model.ts): who made each change, when, what it was, and its
// actions: Undo (that change on its own), Apply Again (an undone change), Roll Back to Here
// (every later change undone, after a sheet asks) and Pin. One tab stop for the list; the arrow
// keys, Home and End move between rows, and a row's buttons follow it.
import { useState, type ReactNode } from "react";
import { Button } from "@key/design-system";
import { announce, useRovingTabIndex, useVirtualA11y } from "../../../apps/key-office/apps/key/src/renderer/a11y";
import { GlobalDrawer } from "../../../apps/key-office/apps/key/src/renderer/GlobalDrawer";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { ago } from "../../../apps/key-office/apps/key/src/renderer/reference-managers-api";
import { SheetFooter, SheetHeader } from "../../../apps/key-office/apps/key/src/renderer/sheet";
import { CHECKPOINT, applyAgain, changes, kindText, pinEntry, plural, rollBack, rollBackPlan, undoOne, whoText, type JournalEntry } from "./history-model";
import "./history.css";

type Ask =
  | { kind: "rollback"; entry: JournalEntry; seqs: number[]; elsewhere: number }
  | { kind: "conflicts"; entry: JournalEntry; conflicts: number };

const fullDate = (at: number) => new Date(at).toLocaleString(undefined, { day: "numeric", month: "long", year: "numeric", hour: "numeric", minute: "2-digit" });

export function HistoryList({
  workspaceId,
  entries,
  all = entries,
  sourceId,
  titles,
  threads,
  canPin,
  total,
  label,
  onChanged,
  onOpenItem,
  empty,
}: {
  workspaceId: string;
  /** Newest first. */
  entries: JournalEntry[];
  /** Every loaded change when `entries` are only some (filtered or paged): rolling back undoes
   *  every later change, shown or not. */
  all?: JournalEntry[];
  /** One item's history: Roll Back to Here says what else the later changes touched. */
  sourceId?: string;
  /** Items' titles by id (the workspace's history names them). */
  titles?: Map<string, string>;
  /** Agent threads' titles by actor. */
  threads?: Map<string, string>;
  canPin?: boolean;
  /** Rows in the whole list when only some are shown (-1: not known yet). */
  total?: number;
  label: string;
  onChanged: () => void;
  onOpenItem?: (id: string, title: string) => void;
  empty: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [ask, setAsk] = useState<Ask>();
  const roving = useRovingTabIndex(entries.length);
  const positions = useVirtualA11y(total ?? entries.length);
  const devices = new Set(entries.map((e) => e.device).filter(Boolean));

  const run = async (work: () => Promise<string | undefined>) => {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      const said = await work();
      if (said) announce(said);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setError(message);
      announce(message, { assertive: true });
    } finally {
      setBusy(false);
      onChanged();
    }
  };
  const undo = (entry: JournalEntry) =>
    run(async () => {
      await undoOne(workspaceId, entry.seq);
      return `Undid “${entry.label}”`;
    });
  const again = (entry: JournalEntry, force = false) =>
    run(async () => {
      const conflicts = await applyAgain(workspaceId, entry.seq, force);
      if (conflicts) {
        setAsk({ kind: "conflicts", entry, conflicts });
        return undefined;
      }
      return `Applied “${entry.label}” again`;
    });
  const askRollBack = (entry: JournalEntry) => {
    const plan = rollBackPlan(all, entry, sourceId);
    if (plan.seqs.length) setAsk({ kind: "rollback", entry, ...plan });
  };
  const confirm = () => {
    const current = ask;
    setAsk(undefined);
    if (current?.kind === "rollback")
      void run(async () => `Rolled back ${changes(await rollBack(workspaceId, current.seqs))}`);
    else if (current?.kind === "conflicts") void again(current.entry, true);
  };
  const pin = (entry: JournalEntry) =>
    run(async () => {
      await pinEntry(workspaceId, entry.seq, !entry.pinned);
      return entry.pinned ? `Unpinned “${entry.label}”` : `Pinned “${entry.label}”`;
    });

  if (!entries.length) return <div className="kx-history-empty">{empty}</div>;
  return (
    <>
      {error && (
        <p className="kx-history-error" role="alert">
          {error}
        </p>
      )}
      <ol className="kx-history-list" aria-label={label} aria-busy={busy || undefined} {...positions.containerProps}>
        {entries.map((entry, index) => {
          const item = roving.getItemProps(index);
          const reachable = index === roving.activeIndex ? 0 : -1;
          const checkpoint = entry.kind === CHECKPOINT;
          const later = rollBackPlan(all, entry).seqs.length > 0;
          const named = titles ? entry.ids.map((id) => [id, titles.get(id)] as const).filter((p): p is readonly [string, string] => !!p[1]) : [];
          return (
            <li
              key={entry.seq}
              className="kx-history-row"
              data-undone={entry.undone || undefined}
              data-pinned={entry.pinned || undefined}
              data-checkpoint={checkpoint || undefined}
              aria-label={`${entry.label}, ${whoText(entry, threads).toLowerCase()}, ${ago(entry.createdAt)}${entry.undone ? ", undone" : ""}`}
              {...positions.rowProps(index)}
              {...item}
              onKeyDown={(e) => {
                if (e.target === e.currentTarget) item.onKeyDown(e);
              }}
            >
              <span className="kx-history-mark" aria-hidden>
                {entry.pinned ? <Icon name="pin" size={12} /> : entry.actor ? <Icon name="sparkle" size={12} /> : <span className="kx-history-dot" />}
              </span>
              <div className="kx-history-main">
                <span className="kx-history-label">{entry.label || kindText(entry.kind)}</span>
                <span className="kx-history-meta">
                  {whoText(entry, threads)} · {kindText(entry.kind)}
                  {!sourceId && entry.count > 1 && ` · ${plural(entry.count, "item")}`}
                  {" · "}
                  <time dateTime={new Date(entry.createdAt).toISOString()} title={fullDate(entry.createdAt)}>
                    {ago(entry.createdAt)}
                  </time>
                  {devices.size > 1 && entry.device && ` · on device ${entry.device.slice(0, 6)}`}
                  {entry.undone && " · Undone"}
                </span>
                {named.length > 0 && (
                  <span className="kx-history-items">
                    {named.slice(0, 3).map(([id, title]) =>
                      onOpenItem ? (
                        <button key={id} type="button" className="kx-history-item" tabIndex={reachable} onClick={() => onOpenItem(id, title)}>
                          {title}
                        </button>
                      ) : (
                        <span key={id} className="kx-history-item">
                          {title}
                        </span>
                      ),
                    )}
                    {entry.ids.length > 3 && <span className="kx-history-more">and {plural(entry.ids.length - 3, "more item")}</span>}
                  </span>
                )}
              </div>
              <span className="kx-history-actions">
                {!checkpoint &&
                  (entry.undone ? (
                    <button type="button" className="kx-history-action" tabIndex={reachable} disabled={busy} aria-label={`Apply “${entry.label}” again`} onClick={() => void again(entry)}>
                      Apply Again
                    </button>
                  ) : (
                    <button type="button" className="kx-history-action" tabIndex={reachable} disabled={busy} aria-label={`Undo “${entry.label}”`} title="Undo this change on its own; later changes stay" onClick={() => void undo(entry)}>
                      Undo
                    </button>
                  ))}
                {later && (
                  <button type="button" className="kx-history-action" tabIndex={reachable} disabled={busy} aria-label={`Roll back to “${entry.label}”`} title="Undo every later change" onClick={() => askRollBack(entry)}>
                    Roll Back to Here
                  </button>
                )}
                {canPin && (
                  <button
                    type="button"
                    className="kx-icon-button kx-history-pin"
                    tabIndex={reachable}
                    disabled={busy}
                    aria-pressed={!!entry.pinned}
                    aria-label={entry.pinned ? `Unpin “${entry.label}”` : `Pin “${entry.label}”`}
                    title={entry.pinned ? "Unpin: it may be combined or removed with old changes" : "Pin: kept however old it gets"}
                    onClick={() => void pin(entry)}
                  >
                    <Icon name="pin" size={12} filled={!!entry.pinned} />
                  </button>
                )}
              </span>
            </li>
          );
        })}
      </ol>
      {ask && <ConfirmSheet ask={ask} onCancel={() => setAsk(undefined)} onConfirm={confirm} />}
    </>
  );
}

function ConfirmSheet({ ask, onCancel, onConfirm }: { ask: Ask; onCancel: () => void; onConfirm: () => void }) {
  const rollback = ask.kind === "rollback";
  const title = rollback ? `Roll back to “${ask.entry.label}”?` : `Apply “${ask.entry.label}” again?`;
  const text = rollback
    ? `This undoes ${changes(ask.seqs.length)} made after it, newest first.${ask.elsewhere ? ` ${ask.elsewhere === 1 ? "One of them also changed" : `${ask.elsewhere} of them also changed`} other items, which go back too.` : ""} Each can be applied again from the history.`
    : `${plural(ask.conflicts, "value has", "values have")} changed since. Applying it again replaces ${ask.conflicts === 1 ? "it" : "them"}.`;
  return (
    <GlobalDrawer presentation="sheet" label={title} onClose={onCancel}>
      <form
        className="key-property-editor kx-history-sheet"
        role="dialog"
        aria-label={title}
        data-modal-view="history-confirm"
        onSubmit={(e) => {
          e.preventDefault();
          onConfirm();
        }}
      >
        <SheetHeader title={title} onClose={onCancel} closeLabel="Cancel" />
        <div className="key-property-body">
          <p>{text}</p>
        </div>
        <SheetFooter>
          <Button type="button" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" variant={rollback ? "danger" : "primary"} autoFocus>
            {rollback ? "Roll Back" : "Apply Again"}
          </Button>
        </SheetFooter>
      </form>
    </GlobalDrawer>
  );
}
