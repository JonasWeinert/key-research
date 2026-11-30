import { describe, expect, it } from "vitest";
import { timelineBar, timelineViewSpec } from "./database-timeline-model";
import type { DatabaseFilter } from "./database-client";

describe("timeline host range", () => {
  const range = { start: "2024-02-01", end: "2024-02-29" };
  it("uses the host overlap operator for a single date column", () => {
    expect(timelineViewSpec({ search: "task" }, "date", undefined, range)).toEqual({
      search: "task", filter: { kind: "condition", column: "date", op: "between", value: range },
    });
  });
  it("requests overlapping separate endpoints and treats a missing end as a point", () => {
    const existing = { kind: "condition" as const, column: "status", op: "is", value: "open" };
    expect(timelineViewSpec({ filter: existing, sorts: [{ column: "title" }] }, "start", "end", range)).toEqual({
      sorts: [{ column: "title" }], filter: { kind: "all", filters: [existing, { kind: "all", filters: [
        { kind: "condition", column: "start", op: "onOrBefore", value: range.end },
        { kind: "any", filters: [
          { kind: "condition", column: "end", op: "onOrAfter", value: range.start },
          { kind: "all", filters: [
            { kind: "condition", column: "end", op: "empty", value: null },
            { kind: "condition", column: "start", op: "onOrAfter", value: range.start },
          ] },
        ] },
      ] }] },
    });
  });
  it("treats the same start and end column as a single date range", () => {
    expect(timelineViewSpec({}, "date", "date", range).filter).toEqual({ kind: "condition", column: "date", op: "between", value: range });
  });
  it("includes overlapping and boundary points but excludes points outside the range", () => {
    const matches = (filter: DatabaseFilter, row: Record<string, string | null>): boolean => {
      if (filter.kind === "all" || filter.kind === "any") return filter.kind === "all" ? filter.filters.every(child => matches(child, row)) : filter.filters.some(child => matches(child, row));
      if (filter.kind === "not") return !matches(filter.filter, row);
      if (filter.kind !== "condition") return false;
      const value = row[filter.column];
      if (filter.op === "empty") return !value;
      if (!value || typeof filter.value !== "string") return false;
      return filter.op === "onOrBefore" ? value <= filter.value : filter.op === "onOrAfter" && value >= filter.value;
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
