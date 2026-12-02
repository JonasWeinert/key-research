import type { DatabaseFilter, DatabaseOp, DatabaseViewSpec } from "../../../apps/key-office/apps/key/src/renderer/database-client";
import { calendarViewSpec, dayNumber, localDayNumber, localRangeBounds, moveCalendarDate } from "./database-calendar-model";
import { dateParts } from "./database-cell-model";

export type TimelineZoom = "day" | "week" | "month" | "quarter";

export function timelineTickLabel(date: string, previous?: string, locale?: string): string {
  const yearChanged = !previous || previous.slice(0, 4) !== date.slice(0, 4);
  return new Date(`${date}T12:00:00Z`).toLocaleDateString(locale, { month: "short", day: "numeric", ...(yearChanged ? { year: "numeric" } : {}), timeZone: "UTC" });
}

/** Calendar-aligned axis segments, clipped to the visible range in civil days. */
export function timelineTicks(range: { start: string; end: string }, zoom: TimelineZoom): { start: string; offset: number; length: number }[] {
  const first = dayNumber(range.start), last = dayNumber(range.end);
  if (first === undefined || last === undefined || last < first || !/^\d{4}-\d\d-\d\d$/.test(range.start) || !/^\d{4}-\d\d-\d\d$/.test(range.end)) return [];
  const date = new Date(first * 86_400_000);
  if (zoom === "week") date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
  if (zoom === "month" || zoom === "quarter") {
    date.setUTCDate(1);
    if (zoom === "quarter") date.setUTCMonth(Math.floor(date.getUTCMonth() / 3) * 3);
  }
  const result: { start: string; offset: number; length: number }[] = [];
  while (date.getTime() / 86_400_000 <= last) {
    const tickStart = date.getTime() / 86_400_000;
    const start = date.toISOString().slice(0, 10);
    if (zoom === "day") date.setUTCDate(date.getUTCDate() + 1);
    else if (zoom === "week") date.setUTCDate(date.getUTCDate() + 7);
    else date.setUTCMonth(date.getUTCMonth() + (zoom === "quarter" ? 3 : 1));
    const tickEnd = date.getTime() / 86_400_000 - 1;
    result.push({ start, offset: Math.max(tickStart, first) - first, length: Math.min(tickEnd, last) - Math.max(tickStart, first) + 1 });
  }
  return result;
}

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

/** Prepare a move or resize without changing the row when an endpoint would cross the other. */
export function timelineDateOps(
  rowId: string, startColumn: string, endColumn: string | undefined,
  startValue: unknown, endValue: unknown, action: "move" | "start" | "end", destination: string, sourceDay?: string,
): DatabaseOp[] {
  const startParts = dateParts(startValue);
  const separate = !!endColumn && endColumn !== startColumn;
  const endParts = separate ? dateParts(endValue) : startParts;
  const start = startParts.start;
  const end = (separate ? endParts.start : endParts.end) || start;
  const startDay = localDayNumber(start), endDay = localDayNumber(end), targetDay = dayNumber(destination);
  if (startDay === undefined || endDay === undefined || endDay < startDay || targetDay === undefined || !/^\d{4}-\d\d-\d\d$/.test(destination)) return [];
  if (action === "start" && targetDay > endDay || action === "end" && targetDay < startDay) return [];
  if (action === "start" && targetDay === startDay || action === "end" && targetDay === endDay) return [];
  const grabbed = sourceDay ?? (action === "end" ? new Date(endDay * 86_400_000).toISOString().slice(0, 10) : new Date(startDay * 86_400_000).toISOString().slice(0, 10));
  if (action === "move") {
    if (dayNumber(grabbed) === targetDay) return [];
    if (!separate) {
      const value = moveCalendarDate(startValue, destination, grabbed);
      return value === startValue ? [] : [{ type: "setCell", rowId, columnId: startColumn, value }];
    }
    const source = dayNumber(grabbed);
    if (source === undefined || source < startDay || source > endDay) return [];
    const shift = targetDay - source;
    const destinationFor = (day: number) => new Date((day + shift) * 86_400_000).toISOString().slice(0, 10);
    const ops: DatabaseOp[] = [{ type: "setCell", rowId, columnId: startColumn, value: moveCalendarDate(startValue, destinationFor(startDay)) }];
    if (endParts.start) ops.push({ type: "setCell", rowId, columnId: endColumn!, value: moveCalendarDate(endValue, destinationFor(endDay)) });
    return ops;
  }
  const endpoint = action === "start" ? start : end;
  const moved = moveCalendarDate(endpoint, destination);
  const nextStart = action === "start" ? moved : start;
  const nextEnd = action === "end" ? moved : end;
  if (typeof nextStart !== "string" || typeof nextEnd !== "string") return [];
  if (nextStart.includes("T") && nextEnd.includes("T") && Date.parse(nextStart) > Date.parse(nextEnd)) return [];
  if (separate) {
    const ops: DatabaseOp[] = [{ type: "setCell", rowId, columnId: action === "start" ? startColumn : endColumn!, value: moved }];
    // Extending the start of a point must retain its old position as the new end.
    if (action === "start" && !endParts.start) ops.push({ type: "setCell", rowId, columnId: endColumn!, value: start });
    return ops;
  }
  const value = { ...(typeof startValue === "object" && startValue !== null ? startValue : {}), start: nextStart, end: nextEnd };
  return [{ type: "setCell", rowId, columnId: startColumn, value }];
}
