// Reading status (org.key.reading): a small control (unread, in progress, read, or back to
// automatic) for rows, the source page and a selection, and a source's reading summary. The
// host keeps status and history (the plugin's crate over the store's shared reading rows):
// opening a source moves it to "in progress" and reaching its last page to "read", never past a
// status chosen here. Status stays in Key (Zotero sync does not carry it).
import { useCallback, useEffect, useState } from "react";
import { ContextMenu } from "../../../apps/key-office/apps/key/src/renderer/context-menu";
import { Icon, type IconName } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { toast } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import { bridge, relativeDate, type Invoke, type Source } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { readingAction } from "./actions";
import { libraryChanged, onLibraryChanged } from "../../../apps/key-office/apps/key/src/renderer/library-nav";
import "./reading.css";
import { hintText } from "../../../apps/key-office/apps/key/src/renderer/help-content";

export type ReadingStatus = "unread" | "reading" | "read";
export const STATUS_LABEL: Record<ReadingStatus, string> = { unread: "Unread", reading: "In progress", read: "Read" };
export const STATUS_ICON: Record<ReadingStatus, IconName> = { unread: "circle", reading: "readHalf", read: "check" };
export const statusOf = (source: Pick<Source, "readState">): ReadingStatus =>
  source.readState === "reading" || source.readState === "read" ? source.readState : "unread";

export interface Reading {
  status: ReadingStatus;
  manual: boolean;
  openedAt?: number | null;
  readAt?: number | null;
  finishedAt?: number | null;
  page?: number | null;
  maxPage?: number | null;
  pagesRead: number;
  pageCount?: number | null;
}

/** Sets (or, with null, gives back to the reader) the status of these sources; undoable. */
export async function setReadingStatus(invoke: Invoke, workspaceId: string, ids: string[], status: ReadingStatus | null) {
  await readingAction("library.reading.set", { ids, status, workspaceId });
  libraryChanged();
  const what = ids.length === 1 ? "" : ` ${ids.length} sources`;
  toast(status ? `Marked${what} as ${STATUS_LABEL[status].toLowerCase()}` : `Reading status${what} follows reading again`, () =>
    void bridge().action("history.undo", { workspaceId }).then(() => libraryChanged()),
  );
}

/** One source's reading state, read again when the library changes. */
export function useReading(invoke: Invoke, workspaceId: string, id?: string | null) {
  const [reading, setReading] = useState<Reading>();
  const load = useCallback(() => {
    if (!id) return;
    void readingAction("library.reading.get", { id, workspaceId })
      .then(setReading)
      .catch(() => {});
  }, [invoke, workspaceId, id]);
  useEffect(load, [load]);
  useEffect(() => onLibraryChanged(load), [load]);
  return reading;
}

/** The status as a small button with a menu: Unread, In progress, Read, Automatic. */
export function ReadingStatusControl({
  invoke,
  workspaceId,
  ids,
  status,
  manual,
  compact,
  mixed,
}: {
  invoke: Invoke;
  workspaceId: string;
  ids: string[];
  status?: ReadingStatus;
  manual?: boolean;
  /** Only the icon (table rows). */
  compact?: boolean;
  /** Several sources with different statuses (batch edit). */
  mixed?: boolean;
}) {
  // The button it was opened from: the menu hangs from it in any pane and follows it.
  const [menu, setMenu] = useState<HTMLElement>();
  const label = mixed || !status ? "Mixed" : STATUS_LABEL[status];
  return (
    <>
      <button
        className="kx-reading-status"
        data-status={mixed ? "mixed" : status}
        data-compact={compact || undefined}
        aria-haspopup="menu"
        aria-expanded={!!menu}
        aria-label={`Reading status: ${label}`}
        title={`${label}${manual ? " (set by you)" : mixed ? "" : " · follows your reading"}. ${hintText("reading.status")} Click to change.`}
        onClick={(e) => {
          e.stopPropagation();
          const button = e.currentTarget;
          setMenu((open) => (open ? undefined : button));
        }}
        onDoubleClick={(e) => e.stopPropagation()}
      >
        <Icon name={mixed ? "minus" : STATUS_ICON[status ?? "unread"]} size={12} />
        {!compact && <span>{label}</span>}
      </button>
      {menu && (
        <ContextMenu anchor={menu} label="Reading status" onClose={() => setMenu(undefined)}>
          {(close) => [
            ...(["unread", "reading", "read"] as ReadingStatus[]).map((s) => (
              <button
                key={s}
                role="menuitemradio"
                aria-checked={!mixed && status === s && !!manual}
                onClick={() => {
                  close();
                  void setReadingStatus(invoke, workspaceId, ids, s).catch((e) => toast(String(e)));
                }}
              >
                <Icon name={STATUS_ICON[s]} size={13} /> {STATUS_LABEL[s]}
              </button>
            )),
            <hr key="rule" />,
            <button
              key="auto"
              role="menuitemradio"
              aria-checked={!mixed && !manual}
              onClick={() => {
                close();
                void setReadingStatus(invoke, workspaceId, ids, null).catch((e) => toast(String(e)));
              }}
            >
              <Icon name="sync" size={13} /> Follow my reading
            </button>,
          ]}
        </ContextMenu>
      )}
    </>
  );
}

/** "Read · last read yesterday · 12 of 20 pages" for a source page. */
export function readingSummary(reading?: Reading) {
  if (!reading) return "";
  const parts: string[] = [];
  if (reading.readAt) parts.push(`last read ${relativeDate(reading.readAt).toLowerCase()}`);
  else if (reading.openedAt) parts.push(`opened ${relativeDate(reading.openedAt).toLowerCase()}`);
  if (reading.pagesRead && reading.pageCount) parts.push(`${Math.min(reading.pagesRead, reading.pageCount)} of ${reading.pageCount} pages seen`);
  return parts.join(" · ");
}

/** One source's status control, its state loaded and kept current (a source page's bar). */
export function SourceStatus({ invoke, workspaceId, sourceId }: { invoke: Invoke; workspaceId: string; sourceId: string }) {
  const reading = useReading(invoke, workspaceId, sourceId);
  return <ReadingStatusControl invoke={invoke} workspaceId={workspaceId} ids={[sourceId]} status={reading?.status} manual={reading?.manual} />;
}

/** "In progress · last read yesterday · 12 of 20 pages seen" under a source's title. */
export function SourceSummary({ invoke, workspaceId, sourceId }: { invoke: Invoke; workspaceId: string; sourceId: string }) {
  const reading = useReading(invoke, workspaceId, sourceId);
  const summary = readingSummary(reading);
  if (!summary) return null;
  return <p className="kx-reading-summary">{`${reading ? (reading.status === "read" ? "Read" : reading.status === "reading" ? "In progress" : "Unread") : ""} · ${summary}`}</p>;
}
