import { calendarDays } from "./database-calendar-model";
import type { DatabaseWindowRow } from "../../../apps/key-office/apps/key/src/renderer/database-client";

interface CalendarSegment { row: DatabaseWindowRow; start: number; end: number; lane: number }

/** Place each host-ordered span in the first lane free for all its days of a week. */
export function calendarWeekSegments(rows: DatabaseWindowRow[], column: string, days: string[]): CalendarSegment[] {
  if (!days.length) return [];
  const occupied: number[] = [];
  return rows.flatMap(row => {
    const dates = calendarDays(row.cells[column], { start: days[0], end: days[days.length - 1] });
    if (!dates.length) return [];
    const start = days.indexOf(dates[0]), end = days.indexOf(dates[dates.length - 1]);
    const mask = ((1 << (end - start + 1)) - 1) << start;
    let lane = occupied.findIndex(value => (value & mask) === 0);
    if (lane < 0) lane = occupied.length;
    occupied[lane] = (occupied[lane] ?? 0) | mask;
    return [{ row, start, end, lane }];
  });
}
