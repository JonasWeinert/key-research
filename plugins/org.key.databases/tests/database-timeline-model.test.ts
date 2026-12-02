import { describe, expect, it } from "vitest";
import { timelineBar, timelineDateOps, timelineTickLabel, timelineTicks, timelineViewSpec } from "../ui/database-timeline-model";
import { localRangeBounds } from "../ui/database-calendar-model";
import type { DatabaseFilter } from "../../../apps/key-office/apps/key/src/renderer/database-client";

describe("timeline host range", () => {
  it("labels axis dates locally and includes years at boundaries", () => {
    expect(timelineTickLabel("2026-11-02", "2026-10-26", "en-US")).toBe("Nov 2");
    expect(timelineTickLabel("2027-01-01", "2026-12-31", "en-US")).toBe("Jan 1, 2027");
  });
  const range = { start: "2024-02-01", end: "2024-02-29" };
  const bounds = localRangeBounds(range);
  const utcOffsetMinutes = -new Date().getTimezoneOffset();
  it("uses the host overlap operator for a single date column", () => {
    expect(timelineViewSpec({ search: "task" }, "date", undefined, range)).toEqual({
      search: "task", utcOffsetMinutes, filter: { kind: "condition", column: "date", op: "between", value: bounds },
    });
  });
  it("requests overlapping separate endpoints and treats a missing end as a point", () => {
    const existing = { kind: "condition" as const, column: "status", op: "is", value: "open" };
    expect(timelineViewSpec({ filter: existing, sorts: [{ column: "title" }] }, "start", "end", range)).toEqual({
      sorts: [{ column: "title" }], utcOffsetMinutes, filter: { kind: "all", filters: [existing, { kind: "all", filters: [
        { kind: "condition", column: "start", op: "onOrBefore", value: bounds.end },
        { kind: "any", filters: [
          { kind: "condition", column: "end", op: "onOrAfter", value: bounds.start },
          { kind: "all", filters: [
            { kind: "condition", column: "end", op: "empty", value: null },
            { kind: "condition", column: "start", op: "onOrAfter", value: bounds.start },
          ] },
        ] },
      ] }] },
    });
  });
  it("treats the same start and end column as a single date range", () => {
    expect(timelineViewSpec({}, "date", "date", range).filter).toEqual({ kind: "condition", column: "date", op: "between", value: bounds });
  });
  it("includes overlapping and boundary points but excludes points outside the range", () => {
    const matches = (filter: DatabaseFilter, row: Record<string, string | null>): boolean => {
      if (filter.kind === "all" || filter.kind === "any") return filter.kind === "all" ? filter.filters.every(child => matches(child, row)) : filter.filters.some(child => matches(child, row));
      if (filter.kind === "not") return !matches(filter.filter, row);
      if (filter.kind !== "condition") return false;
      const value = row[filter.column];
      if (filter.op === "empty") return !value;
      if (!value || typeof filter.value !== "string") return false;
      return filter.op === "onOrBefore" ? value <= filter.value.slice(0, 10) : filter.op === "onOrAfter" && value >= filter.value.slice(0, 10);
    };
    const filter = timelineViewSpec({}, "start", "end", range).filter!;
    expect([
      { start: "2024-01-20", end: "2024-02-01" },
      { start: "2024-02-29", end: null },
      { start: "2024-01-31", end: null },
      { start: "2024-03-01", end: null },
      { start: "2024-01-01", end: "2024-01-31" },
      { start: null, end: "2024-02-10" },
    ].map(row => matches(filter, row))).toEqual([true, true, false, false, false, false]);
  });
});

describe("timeline axis", () => {
  it("aligns and clips day and Monday-first week ticks", () => {
    const range = { start: "2024-02-28", end: "2024-03-05" };
    expect(timelineTicks(range, "day")).toHaveLength(7);
    expect(timelineTicks(range, "week")).toEqual([{ start: "2024-02-26", offset: 0, length: 5 }, { start: "2024-03-04", offset: 5, length: 2 }]);
  });
  it("aligns months and quarters across leap days and years", () => {
    expect(timelineTicks({ start: "2024-02-28", end: "2024-04-02" }, "month")).toEqual([
      { start: "2024-02-01", offset: 0, length: 2 }, { start: "2024-03-01", offset: 2, length: 31 }, { start: "2024-04-01", offset: 33, length: 2 },
    ]);
    expect(timelineTicks({ start: "2024-12-30", end: "2025-01-02" }, "quarter")).toEqual([
      { start: "2024-10-01", offset: 0, length: 2 }, { start: "2025-01-01", offset: 2, length: 2 },
    ]);
    expect(timelineTicks({ start: "2024-03-02", end: "2024-03-01" }, "day")).toEqual([]);
    expect(timelineTicks({ start: "2024-02-30", end: "2024-03-01" }, "day")).toEqual([]);
  });
});

describe("timeline edits", () => {
  it("moves a single range from the grabbed day", () => {
    expect(timelineDateOps("r", "date", undefined, { start: "2024-02-28", end: "2024-03-01" }, null, "move", "2024-03-04", "2024-03-01"))
      .toEqual([{ type: "setCell", rowId: "r", columnId: "date", value: { start: "2024-03-02", end: "2024-03-04" } }]);
    expect(timelineDateOps("r", "date", undefined, "2024-02-28", null, "move", "2024-03-04", "2024-03-01")).toEqual([]);
  });
  it("moves separate endpoints together and keeps an absent end absent", () => {
    expect(timelineDateOps("r", "start", "end", "2024-02-28", "2024-03-01", "move", "2024-03-04", "2024-03-01")).toEqual([
      { type: "setCell", rowId: "r", columnId: "start", value: "2024-03-02" },
      { type: "setCell", rowId: "r", columnId: "end", value: "2024-03-04" },
    ]);
    expect(timelineDateOps("r", "start", "end", "2024-02-28", null, "move", "2024-03-01")).toEqual([
      { type: "setCell", rowId: "r", columnId: "start", value: "2024-03-01" },
    ]);
  });
  it("resizes either endpoint and prevents inverted spans", () => {
    const span = { start: "2024-02-28", end: "2024-03-01" };
    expect(timelineDateOps("r", "date", undefined, span, null, "start", "2024-02-29")).toEqual([{ type: "setCell", rowId: "r", columnId: "date", value: { start: "2024-02-29", end: "2024-03-01" } }]);
    expect(timelineDateOps("r", "date", undefined, span, null, "end", "2024-03-02")).toEqual([{ type: "setCell", rowId: "r", columnId: "date", value: { start: "2024-02-28", end: "2024-03-02" } }]);
    expect(timelineDateOps("r", "start", "end", "2024-02-28", null, "end", "2024-03-02")).toEqual([{ type: "setCell", rowId: "r", columnId: "end", value: "2024-03-02" }]);
    expect(timelineDateOps("r", "start", "end", "2024-02-28", null, "start", "2024-02-26")).toEqual([
      { type: "setCell", rowId: "r", columnId: "start", value: "2024-02-26" },
      { type: "setCell", rowId: "r", columnId: "end", value: "2024-02-28" },
    ]);
    expect(timelineDateOps("r", "start", "end", "2024-02-28", null, "start", "2024-02-28")).toEqual([]);
    expect(timelineDateOps("r", "date", undefined, span, null, "start", "2024-03-02")).toEqual([]);
    expect(timelineDateOps("r", "date", undefined, span, null, "end", "2024-02-27")).toEqual([]);
    expect(timelineDateOps("r", "date", undefined, span, null, "end", "2024-02-30")).toEqual([]);
  });
  it("preserves endpoint times and offsets on resize", () => {
    expect(timelineDateOps("r", "start", "end", "2024-02-28T09:00+01:00", "2024-03-01T17:00+01:00", "end", "2024-03-03"))
      .toEqual([{ type: "setCell", rowId: "r", columnId: "end", value: "2024-03-03T17:00+01:00" }]);
    expect(timelineDateOps("r", "start", "end", "2024-02-28T17:00+01:00", "2024-03-01T09:00+01:00", "end", "2024-02-28")).toEqual([]);
  });
});

describe("timeline bar placement", () => {
  const range = { start: "2024-02-01", end: "2024-02-29" };
  it("clips both endpoints and retains inclusive day widths", () => {
    expect(timelineBar("2024-01-30", "2024-03-02", range)).toEqual({ offset: 0, length: 29, clippedStart: true, clippedEnd: true });
    expect(timelineBar("2024-02-29", null, range)).toEqual({ offset: 28, length: 1, clippedStart: false, clippedEnd: false });
    expect(timelineBar({ start: "2024-02-03", end: "2024-02-05" }, null, range)).toEqual({ offset: 2, length: 3, clippedStart: false, clippedEnd: false });
  });
  it("omits missing, reversed and non-overlapping spans", () => {
    expect(timelineBar(null, null, range)).toBeNull();
    expect(timelineBar("2024-02-10", "2024-02-09", range)).toBeNull();
    expect(timelineBar("2024-03-01", null, range)).toBeNull();
  });
});
