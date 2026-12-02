import type { DatabaseFilter, DatabaseViewSpec } from "../../../apps/key-office/apps/key/src/renderer/database-client";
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

/** Civil dates stay civil; offset-bearing date-times are placed in local time. */
export function localDayNumber(value: string): number | undefined {
  if (!value.includes("T")) return dayNumber(value);
  if (!/(?:Z|[+-]\d\d:\d\d)$/i.test(value)) return undefined;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return undefined;
  const local = `${String(date.getFullYear()).padStart(4, "0")}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  return dayNumber(local);
}

function localBound(day: string, end: boolean): string {
  if (dayNumber(day) === undefined || !/^\d{4}-\d\d-\d\d$/.test(day)) throw Error("Invalid calendar date");
  const [year, month, date] = day.split("-").map(Number);
  const local = new Date(0);
  local.setFullYear(year, month - 1, date);
  local.setHours(end ? 23 : 0, end ? 59 : 0, end ? 59 : 0, end ? 999 : 0);
  const offset = -local.getTimezoneOffset();
  const sign = offset < 0 ? "-" : "+", absolute = Math.abs(offset);
  return `${day}T${end ? "23:59:59.999" : "00:00:00.000"}${sign}${String(Math.floor(absolute / 60)).padStart(2, "0")}:${String(absolute % 60).padStart(2, "0")}`;
}

export function localRangeBounds(range: { start: string; end: string }) {
  return { start: localBound(range.start, false), end: localBound(range.end, true) };
}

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

/** Advance a calendar by whole weeks or months without overflowing short months. */
export function shiftCalendarAnchor(anchor: string, mode: "month" | "week", direction: -1 | 1): string {
  const day = dayNumber(anchor);
  if (day === undefined || !/^\d{4}-\d\d-\d\d$/.test(anchor)) throw new Error("Invalid calendar date");
  if (mode === "week") return dayString(day + direction * 7);
  const date = new Date(day * DAY);
  const desiredDay = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + direction);
  const year = date.getUTCFullYear(), month = date.getUTCMonth();
  const last = new Date(0);
  last.setUTCFullYear(year, month + 1, 0);
  last.setUTCHours(0, 0, 0, 0);
  date.setUTCDate(Math.min(desiredDay, last.getUTCDate()));
  return date.toISOString().slice(0, 10);
}

/** Combine a visible date range with the saved view's filter for host evaluation. */
export function calendarViewSpec(view: DatabaseViewSpec, column: string, range: { start: string; end: string } | null): DatabaseViewSpec {
  const condition: DatabaseFilter = range
    ? { kind: "condition", column, op: "between", value: localRangeBounds(range) }
    : { kind: "condition", column, op: "empty", value: null };
  return { ...view, utcOffsetMinutes: -new Date().getTimezoneOffset(), filter: view.filter ? { kind: "all", filters: [view.filter, condition] } : condition };
}

/** Days occupied by one host-returned value, clipped to the displayed range. */
export function calendarDays(value: unknown, range: { start: string; end: string }): string[] {
  const parts = dateParts(value);
  const start = localDayNumber(parts.start), end = parts.end ? localDayNumber(parts.end) : start;
  const visibleStart = dayNumber(range.start), visibleEnd = dayNumber(range.end);
  if (start === undefined || end === undefined || visibleStart === undefined || visibleEnd === undefined || end < start || visibleEnd < visibleStart) return [];
  const first = Math.max(start, visibleStart), last = Math.min(end, visibleEnd);
  return Array.from({ length: Math.max(0, last - first + 1) }, (_, index) => dayString(first + index));
}

/** Move both endpoints by local calendar days, preserving local time and each original offset. */
export function moveCalendarDate(value: unknown, destination: string, sourceDay?: string): unknown {
  const to = dayNumber(destination);
  if (to === undefined || !/^\d{4}-\d\d-\d\d$/.test(destination)) return value;
  if (value == null || value === "") return destination;
  const { start, end } = dateParts(value);
  const startDay = localDayNumber(start), endDay = end ? localDayNumber(end) : startDay;
  const from = sourceDay === undefined ? startDay : /^\d{4}-\d\d-\d\d$/.test(sourceDay) ? dayNumber(sourceDay) : undefined;
  if (startDay === undefined || endDay === undefined || endDay < startDay || from === undefined || from < startDay || from > endDay) return value;
  const shift = (dateValue: string, days: number) => {
    if (days === 0) return dateValue;
    if (!dateValue.includes("T")) return dayString(dayNumber(dateValue)! + days);
    const suffix = /(?:Z|[+-]\d\d:\d\d)$/i.exec(dateValue)?.[0];
    if (!suffix) return dateValue;
    const date = new Date(dateValue);
    const wallTime = (value: Date) => localDayNumber(value.toISOString())! * DAY + value.getHours() * 3_600_000 + value.getMinutes() * 60_000 + value.getSeconds() * 1_000 + value.getMilliseconds();
    const desired = wallTime(date) + days * DAY;
    date.setDate(date.getDate() + days);
    const gap = wallTime(date) > desired;
    if (gap) {
      // setDate preserves minutes through a gap; locate its first valid instant instead.
      let low = date.getTime() - 2 * DAY, high = date.getTime();
      while (low + 1 < high) {
        const middle = Math.floor((low + high) / 2);
        if (wallTime(new Date(middle)) >= desired) high = middle; else low = middle;
      }
      date.setTime(high);
    }
    const offset = suffix.toUpperCase() === "Z" ? 0 : (suffix[0] === "-" ? -1 : 1) * (Number(suffix.slice(1, 3)) * 60 + Number(suffix.slice(4, 6)));
    const atOffset = new Date(date.getTime() + offset * 60_000).toISOString();
    const fraction = /\.\d+(?=Z|[+-]\d\d:\d\d$)/i.exec(dateValue)?.[0];
    const seconds = /T\d\d:\d\d:\d\d/.test(dateValue);
    return atOffset.slice(0, seconds ? 19 : 16) + (gap && fraction ? `.${"0".repeat(fraction.length - 1)}` : fraction ?? "") + suffix;
  };
  const shiftedStart = shift(start, to - from);
  if (typeof value === "string") return shiftedStart;
  return { ...(value as Record<string, unknown>), start: shiftedStart, ...(end ? { end: shift(end, to - from) } : {}) };
}
