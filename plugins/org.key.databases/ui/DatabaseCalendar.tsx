import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { Button } from "@key/design-system";
import { useEffect, useRef, useState } from "react";
import type { DatabaseWindowRow, ResolvedDatabaseRef } from "../../../apps/key-office/apps/key/src/renderer/database-client";
import { displayCell } from "./database-cell-model";
import { calendarRange, dayNumber, shiftCalendarAnchor } from "./database-calendar-model";
import { calendarWeekSegments } from "./database-calendar-layout";
import { Popover } from "../../../apps/key-office/apps/key/src/renderer/db-ui";
import { useTokenPx } from "../../../apps/key-office/apps/key/src/renderer/theme/token-px";

type Mode = "month" | "week";

/** Displays host-filtered rows; membership and ordering are supplied by the host. */
export function DatabaseCalendar({ anchor, mode, dateColumn, titleColumn, rows, undated, datedRefs = [], undatedRefs = [], onAnchor, onMode, onAdd, onMove, onOpen }: {
  anchor: string; mode: Mode; dateColumn: string; titleColumn: string;
  rows: DatabaseWindowRow[]; undated: DatabaseWindowRow[];
  datedRefs?: ResolvedDatabaseRef[]; undatedRefs?: ResolvedDatabaseRef[];
  onAnchor: (date: string) => void; onMode: (mode: Mode) => void;
  onAdd: (date: string) => void; onMove: (row: DatabaseWindowRow, date: string, sourceDay?: string) => void;
  onOpen: (row: DatabaseWindowRow) => void;
}) {
  const dragging = useRef<{ row: DatabaseWindowRow; day?: string } | null>(null);
  const firstWeek = useRef<HTMLDivElement>(null);
  const [slots, setSlots] = useState(mode === "week" ? 8 : 4);
  // One lane per card: the mode's small control height plus a 2 px gap (24 px by default).
  const lane = useTokenPx("--kx-control-h-sm", 22) + 2;
  const [more, setMore] = useState<{ day: string; rows: DatabaseWindowRow[]; anchor: HTMLElement }>();
  const range = calendarRange(anchor, mode);
  const first = dayNumber(range.start)!, last = dayNumber(range.end)!;
  const days = Array.from({ length: last - first + 1 }, (_, index) => new Date((first + index) * 86_400_000).toISOString().slice(0, 10));
  useEffect(() => {
    const element = firstWeek.current;
    if (!element) return;
    const update = () => { const height = element.getBoundingClientRect().height; if (height) setSlots(Math.max(1, Math.floor((height - 30 - lane) / lane))); };
    update(); const observer = new ResizeObserver(update); observer.observe(element); return () => observer.disconnect();
  }, [mode, range.start, lane]);
  const dateLabel = (date: string, options: Intl.DateTimeFormatOptions) => new Date(`${date}T12:00:00Z`).toLocaleDateString(undefined, { ...options, timeZone: "UTC" });
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const titleField = { id: titleColumn, name: "", type: "title", config: {} };
  const title = (row: DatabaseWindowRow, refs: ResolvedDatabaseRef[]) => displayCell(titleField, row, refs) || "Untitled";
  const card = (row: DatabaseWindowRow, day?: string) => <Button type="button" key={row.id} className="key-db-calendar-card" draggable
    onDragStart={event => { dragging.current = { row, day }; event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", row.id); }}
    onDragEnd={() => { dragging.current = null; }} onClick={() => onOpen(row)}>{title(row, undatedRefs)}</Button>;
  return <section className="key-db-calendar" aria-label="Calendar">
    <header className="key-db-calendar-toolbar">
      <Button type="button" aria-label="Previous period" onClick={() => onAnchor(shiftCalendarAnchor(anchor, mode, -1))}><Icon name="chevronLeft" size={14} aria-hidden /></Button>
      <Button type="button" aria-label="Next period" onClick={() => onAnchor(shiftCalendarAnchor(anchor, mode, 1))}><Icon name="chevronRight" size={14} aria-hidden /></Button>
      <strong>{mode === "month" ? dateLabel(anchor, { month: "long", year: "numeric" }) : `${dateLabel(range.start, { month: "short", day: "numeric", year: "numeric" })} – ${dateLabel(range.end, { month: "short", day: "numeric", year: "numeric" })}`}</strong>
      <Button type="button" aria-pressed={mode === "month"} onClick={() => onMode("month")}>Month</Button>
      <Button type="button" aria-pressed={mode === "week"} onClick={() => onMode("week")}>Week</Button>
    </header>
    <div className="key-db-calendar-weekdays">{days.slice(0, 7).map(day => <div className="key-db-calendar-weekday" key={day}>{dateLabel(day, { weekday: "short" })}</div>)}</div>
    <div className={`key-db-calendar-weeks${mode === "week" ? " is-week" : ""}`}>
      {Array.from({ length: days.length / 7 }, (_, week) => {
        const weekDays = days.slice(week * 7, week * 7 + 7), segments = calendarWeekSegments(rows, dateColumn, weekDays);
        return <div className="key-db-calendar-week" key={weekDays[0]} ref={week === 0 ? firstWeek : undefined}
          onDragOver={event => { if (dragging.current) event.preventDefault(); }}
          onDrop={event => { if (!dragging.current) return; const rect = event.currentTarget.getBoundingClientRect(); if (!rect.width) return; event.preventDefault(); const day = weekDays[Math.max(0, Math.min(6, Math.floor((event.clientX - rect.left) / rect.width * 7)))]; const { row, day: source } = dragging.current; dragging.current = null; if (day !== source) onMove(row, day, source); }}>
          {weekDays.map((day, index) => {
            const hidden = segments.filter(segment => segment.lane >= slots && segment.start <= index && segment.end >= index).map(segment => segment.row);
            return <div key={day} className="key-db-calendar-day" data-date={day}
              onDragOver={event => { if (dragging.current) { event.preventDefault(); event.dataTransfer.dropEffect = "move"; } }}
              onDrop={event => { if (!dragging.current) return; event.preventDefault(); const { row, day: source } = dragging.current; dragging.current = null; if (source !== day) onMove(row, day, source); }}>
              <div className="key-db-calendar-day-header"><time dateTime={day} aria-current={day === today ? "date" : undefined}>{dateLabel(day, { day: "numeric" })}</time><Button type="button" aria-label={`Add row on ${day}`} onClick={() => onAdd(day)}><Icon name="plus" size={12} aria-hidden /></Button></div>
              {!!hidden.length && <Button type="button" className="key-db-calendar-more" onClick={event => setMore({ day, rows: segments.filter(segment => segment.start <= index && segment.end >= index).map(segment => segment.row), anchor: event.currentTarget })}>+{hidden.length} more</Button>}
            </div>;
          })}
          <div className="key-db-calendar-segments">{segments.filter(segment => segment.lane < slots).map(segment => <div key={segment.row.id} className="key-db-calendar-segment" style={{ gridColumn: `${segment.start + 1} / ${segment.end + 2}`, top: 30 + segment.lane * lane }}>
            <Button type="button" className="key-db-calendar-card" draggable onDragStart={event => { const rect = event.currentTarget.getBoundingClientRect(); const part = rect.width ? Math.max(0, Math.min(segment.end - segment.start, Math.floor((event.clientX - rect.left) / rect.width * (segment.end - segment.start + 1)))) : 0; dragging.current = { row: segment.row, day: weekDays[segment.start + part] }; event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", segment.row.id); }} onDragEnd={() => { dragging.current = null; }} onClick={() => onOpen(segment.row)}>{title(segment.row, datedRefs)}</Button>
          </div>)}</div>
        </div>;
      })}
    </div>
    {more && <Popover anchor={more.anchor} label={`Rows on ${more.day}`} onClose={() => setMore(undefined)}>{more.rows.map(row => <Button type="button" key={row.id} onClick={() => { setMore(undefined); onOpen(row); }}>{title(row, datedRefs)}</Button>)}</Popover>}
    <aside className="key-db-calendar-tray" aria-label="No date"><strong>No date</strong>{undated.map(row => card(row))}</aside>
  </section>;
}
