import { useRef } from "react";
import type { DatabaseWindowRow } from "./database-client";
import { calendarDays, calendarRange, dayNumber, shiftCalendarAnchor } from "./database-calendar-model";

type Mode = "month" | "week";

/** Displays host-filtered rows; membership and ordering are supplied by the host. */
export function DatabaseCalendar({ anchor, mode, dateColumn, titleColumn, rows, undated, onAnchor, onMode, onAdd, onMove, onOpen }: {
  anchor: string; mode: Mode; dateColumn: string; titleColumn: string;
  rows: DatabaseWindowRow[]; undated: DatabaseWindowRow[];
  onAnchor: (date: string) => void; onMode: (mode: Mode) => void;
  onAdd: (date: string) => void; onMove: (row: DatabaseWindowRow, date: string, sourceDay?: string) => void;
  onOpen: (row: DatabaseWindowRow) => void;
}) {
  const dragging = useRef<{ row: DatabaseWindowRow; day?: string } | null>(null);
  const range = calendarRange(anchor, mode);
  const first = dayNumber(range.start)!, last = dayNumber(range.end)!;
  const days = Array.from({ length: last - first + 1 }, (_, index) => new Date((first + index) * 86_400_000).toISOString().slice(0, 10));
  const placements = new Map(days.map(day => [day, [] as DatabaseWindowRow[]]));
  for (const row of rows) for (const day of calendarDays(row.cells[dateColumn], range)) placements.get(day)?.push(row);
  const dateLabel = (date: string, options: Intl.DateTimeFormatOptions) => new Date(`${date}T12:00:00Z`).toLocaleDateString(undefined, { ...options, timeZone: "UTC" });
  const card = (row: DatabaseWindowRow, day?: string) => <button type="button" key={row.id} className="key-db-calendar-card" draggable
    onDragStart={event => { dragging.current = { row, day }; event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", row.id); }}
    onDragEnd={() => { dragging.current = null; }} onClick={() => onOpen(row)}>{String(row.cells[titleColumn] || "Untitled")}</button>;
  return <section className="key-db-calendar" aria-label="Calendar">
    <header className="key-db-calendar-toolbar">
      <button type="button" aria-label="Previous period" onClick={() => onAnchor(shiftCalendarAnchor(anchor, mode, -1))}>‹</button>
      <button type="button" aria-label="Next period" onClick={() => onAnchor(shiftCalendarAnchor(anchor, mode, 1))}>›</button>
      <strong>{mode === "month" ? dateLabel(anchor, { month: "long", year: "numeric" }) : `${dateLabel(range.start, { month: "short", day: "numeric", year: "numeric" })} – ${dateLabel(range.end, { month: "short", day: "numeric", year: "numeric" })}`}</strong>
      <button type="button" aria-pressed={mode === "month"} onClick={() => onMode("month")}>Month</button>
      <button type="button" aria-pressed={mode === "week"} onClick={() => onMode("week")}>Week</button>
    </header>
    <div className="key-db-calendar-grid">
      {days.slice(0, 7).map(day => <div className="key-db-calendar-weekday" key={day}>{dateLabel(day, { weekday: "short" })}</div>)}
      {days.map(day => <div key={day} className="key-db-calendar-day" data-date={day}
        onDragOver={event => { if (dragging.current) { event.preventDefault(); event.dataTransfer.dropEffect = "move"; } }}
        onDrop={event => { if (!dragging.current) return; event.preventDefault(); const { row, day: source } = dragging.current; dragging.current = null; if (source !== day) onMove(row, day, source); }}>
        <div className="key-db-calendar-day-header"><time dateTime={day}>{dateLabel(day, { day: "numeric" })}</time><button type="button" aria-label={`Add row on ${day}`} onClick={() => onAdd(day)}>+</button></div>
        {placements.get(day)?.map(row => card(row, day))}
      </div>)}
    </div>
    <aside className="key-db-calendar-tray" aria-label="No date"><strong>No date</strong>{undated.map(row => card(row))}</aside>
  </section>;
}
