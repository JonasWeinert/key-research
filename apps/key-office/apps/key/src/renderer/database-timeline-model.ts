import type { DatabaseFilter, DatabaseViewSpec } from "./database-client";
import { calendarViewSpec, dayNumber, localDayNumber, localRangeBounds } from "./database-calendar-model";
import { dateParts } from "./database-cell-model";

/** Inclusive bar positions in civil days, clipped to the visible interval. */
export function timelineBar(startValue: unknown, endValue: unknown, range: { start: string; end: string }): { offset: number; length: number; clippedStart: boolean; clippedEnd: boolean } | null {
  const startParts = dateParts(startValue);
  const endParts = dateParts(endValue);
  const start = localDayNumber(startParts.start);
  const end = localDayNumber(endParts.start || startParts.end || startParts.start);
  const visibleStart = dayNumber(range.start), visibleEnd = dayNumber(range.end);
  if (start === undefined || end === undefined || visibleStart === undefined || visibleEnd === undefined || end < start || visibleEnd < visibleStart || end < visibleStart || start > visibleEnd) return null;
  const first = Math.max(start, visibleStart), last = Math.min(end, visibleEnd);
  return { offset: first - visibleStart, length: last - first + 1, clippedStart: first !== start, clippedEnd: last !== end };
}

/** Ask the host for bars overlapping the visible interval, retaining the saved filter. */
export function timelineViewSpec(
  view: DatabaseViewSpec,
  startColumn: string,
  endColumn: string | undefined,
  range: { start: string; end: string },
): DatabaseViewSpec {
  if (!endColumn || endColumn === startColumn) return calendarViewSpec(view, startColumn, range);
  const bounds = localRangeBounds(range);
  const condition = (column: string, op: string, value: unknown): DatabaseFilter => ({ kind: "condition", column, op, value });
  // An absent end is a one-day bar, so its start must also reach the visible range.
  const overlap: DatabaseFilter = { kind: "all", filters: [
    condition(startColumn, "onOrBefore", bounds.end),
    { kind: "any", filters: [
      condition(endColumn, "onOrAfter", bounds.start),
      { kind: "all", filters: [condition(endColumn, "empty", null), condition(startColumn, "onOrAfter", bounds.start)] },
    ] },
  ] };
  return { ...view, utcOffsetMinutes: -new Date().getTimezoneOffset(), filter: view.filter ? { kind: "all", filters: [view.filter, overlap] } : overlap };
}
