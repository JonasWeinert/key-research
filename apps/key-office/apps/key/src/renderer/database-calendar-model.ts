import type { DatabaseFilter, DatabaseViewSpec } from "./database-client";
import { dateParts } from "./database-cell-model";

const DAY = 86_400_000;
/** Treat date prefixes as civil days, independent of the machine's time zone. */
export function dayNumber(value: string): number | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:$|T)/.exec(value);
  if (!match) return undefined;
  const year = Number(match[1]), month = Number(match[2]), day = Number(match[3]);
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(0, 0, 0, 0);
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date.getTime() / DAY : undefined;
}
function dayString(day: number): string { return new Date(day * DAY).toISOString().slice(0, 10); }

/** Monday-first visible week or full weeks covering a month. */
export function calendarRange(anchor: string, mode: "month" | "week"): { start: string; end: string } {
  const day = dayNumber(anchor);
  if (day === undefined) throw new Error("Invalid calendar date");
  const date = new Date(day * DAY);
  const first = mode === "month" ? dayNumber(`${anchor.slice(0, 7)}-01`)! : day;
  const weekday = (new Date(first * DAY).getUTCDay() + 6) % 7;
  const start = first - weekday;
  if (mode === "week") return { start: dayString(start), end: dayString(start + 6) };
  const next = new Date(0);
  next.setUTCFullYear(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
  next.setUTCHours(0, 0, 0, 0);
  const last = next.getTime() / DAY - 1;
  return { start: dayString(start), end: dayString(last + 6 - (new Date(last * DAY).getUTCDay() + 6) % 7) };
}

/** Combine a visible date range with the saved view's filter for host evaluation. */
export function calendarViewSpec(view: DatabaseViewSpec, column: string, range: { start: string; end: string } | null): DatabaseViewSpec {
  const condition: DatabaseFilter = range
    ? { kind: "condition", column, op: "between", value: range }
    : { kind: "condition", column, op: "empty", value: null };
  return { ...view, filter: view.filter ? { kind: "all", filters: [view.filter, condition] } : condition };
}

/** Days occupied by one host-returned value, clipped to the displayed range. */
export function calendarDays(value: unknown, range: { start: string; end: string }): string[] {
  const parts = dateParts(value);
  const start = dayNumber(parts.start), end = parts.end ? dayNumber(parts.end) : start;
  const visibleStart = dayNumber(range.start), visibleEnd = dayNumber(range.end);
  if (start === undefined || end === undefined || visibleStart === undefined || visibleEnd === undefined || end < start || visibleEnd < visibleStart) return [];
  const first = Math.max(start, visibleStart), last = Math.min(end, visibleEnd);
  return Array.from({ length: Math.max(0, last - first + 1) }, (_, index) => dayString(first + index));
}

/** Move both endpoints by civil days, preserving their time and offset suffixes. */
export function moveCalendarDate(value: unknown, destination: string): unknown {
  const { start, end } = dateParts(value);
  const from = dayNumber(start), to = dayNumber(destination), endDay = end ? dayNumber(end) : undefined;
  if (from === undefined || to === undefined || (end && endDay === undefined)) return value;
  const shiftedStart = dayString(to) + start.slice(10);
  if (typeof value === "string") return shiftedStart;
  return { ...(value as Record<string, unknown>), start: shiftedStart, ...(end ? { end: dayString(endDay! + to - from) + end.slice(10) } : {}) };
}
