import { describe, expect, it } from "vitest";
import { calendarDays, calendarRange, calendarViewSpec, localRangeBounds, moveCalendarDate, shiftCalendarAnchor } from "../ui/database-calendar-model";

describe("calendar dates and host views", () => {
  it("covers complete Monday-first weeks across month and year boundaries", () => {
    expect(calendarRange("2024-02-15", "month")).toEqual({ start: "2024-01-29", end: "2024-03-03" });
    expect(calendarRange("2025-01-01", "week")).toEqual({ start: "2024-12-30", end: "2025-01-05" });
    expect(() => calendarRange("2025-02-29", "month")).toThrow();
  });
  it("moves by weeks or calendar months without overflowing into another month", () => {
    expect(shiftCalendarAnchor("2024-01-31", "month", 1)).toBe("2024-02-29");
    expect(shiftCalendarAnchor("2025-03-31", "month", -1)).toBe("2025-02-28");
    expect(shiftCalendarAnchor("2024-12-31", "month", 1)).toBe("2025-01-31");
    expect(shiftCalendarAnchor("2025-01-03", "week", -1)).toBe("2024-12-27");
    expect(() => shiftCalendarAnchor("2025-02-29", "month", 1)).toThrow();
  });
  it("adds host date conditions without replacing the saved filter", () => {
    const filter = { kind: "condition" as const, column: "status", op: "is", value: "open" };
    const range = { start: "2024-01-01", end: "2024-01-31" };
    expect(calendarViewSpec({ filter, search: "work" }, "date", range)).toEqual({ search: "work", utcOffsetMinutes: -new Date().getTimezoneOffset(), filter: { kind: "all", filters: [filter, { kind: "condition", column: "date", op: "between", value: localRangeBounds(range) }] } });
    expect(calendarViewSpec({}, "date", null).filter).toEqual({ kind: "condition", column: "date", op: "empty", value: null });
  });
  it("uses local day boundaries and places and moves instants across a daylight-saving change", () => {
    const original = process.env.TZ;
    process.env.TZ = "Europe/London";
    try {
      expect(localRangeBounds({ start: "2024-03-30", end: "2024-04-01" })).toEqual({ start: "2024-03-30T00:00:00.000+00:00", end: "2024-04-01T23:59:59.999+01:00" });
      expect(calendarDays("2024-03-31T23:30:00Z", { start: "2024-03-31", end: "2024-04-01" })).toEqual(["2024-04-01"]);
      expect(moveCalendarDate("2024-03-30T09:00:00Z", "2024-04-01")).toBe("2024-04-01T08:00:00Z");
      expect(moveCalendarDate("2024-03-30T04:00:00.123456-05:00", "2024-04-01")).toBe("2024-04-01T03:00:00.123456-05:00");
    } finally { if (original === undefined) delete process.env.TZ; else process.env.TZ = original; }
  });
  it("moves a range across leap day without losing times or offsets", () => {
    expect(moveCalendarDate({ start: "2024-02-28T09:00+01:00", end: "2024-03-01T17:00+01:00" }, "2024-03-01")).toEqual({ start: "2024-03-01T09:00+01:00", end: "2024-03-03T17:00+01:00" });
    expect(moveCalendarDate("2024-01-31", "2024-02-01")).toBe("2024-02-01");
    expect(moveCalendarDate("bad", "2024-02-01")).toBe("bad");
  });
  it("moves gaps to the first valid local time and chooses the earlier fold", () => {
    const original = process.env.TZ;
    process.env.TZ = "Europe/London";
    try {
      expect(moveCalendarDate("2024-03-30T01:30:45.123Z", "2024-03-31")).toBe("2024-03-31T01:00:00.000Z");
      expect(moveCalendarDate("2024-10-26T01:30:00+01:00", "2024-10-27")).toBe("2024-10-27T01:30:00+01:00");
      expect(moveCalendarDate("2024-10-27T01:30:00Z", "2024-10-27")).toBe("2024-10-27T01:30:00Z");
      process.env.TZ = "America/New_York";
      expect(moveCalendarDate("2024-03-09T02:30:00-05:00", "2024-03-10")).toBe("2024-03-10T02:00:00-05:00");
    } finally { if (original === undefined) delete process.env.TZ; else process.env.TZ = original; }
  });
  it("moves from the grabbed day of a span and places an undated row", () => {
    const range = { start: "2024-02-28", end: "2024-03-01" };
    expect(moveCalendarDate(range, "2024-03-04", "2024-03-01")).toEqual({ start: "2024-03-02", end: "2024-03-04" });
    expect(moveCalendarDate(range, "2024-03-04", "2024-03-02")).toEqual(range);
    expect(moveCalendarDate(null, "2024-03-04")).toBe("2024-03-04");
    expect(moveCalendarDate("", "2024-03-04")).toBe("2024-03-04");
    expect(moveCalendarDate(null, "2024-02-30")).toBeNull();
    expect(moveCalendarDate({ start: "2024-03-02", end: "2024-03-01" }, "2024-03-04")).toEqual({ start: "2024-03-02", end: "2024-03-01" });
  });
  it("places spanning values only on visible days", () => {
    const range = { start: "2024-02-28", end: "2024-03-02" };
    expect(calendarDays({ start: "2024-02-27", end: "2024-03-01" }, range)).toEqual(["2024-02-28", "2024-02-29", "2024-03-01"]);
    expect(calendarDays("2024-03-02T12:00Z", range)).toEqual(["2024-03-02"]);
    expect(calendarDays({ start: "2024-03-04", end: "2024-03-05" }, range)).toEqual([]);
    expect(calendarDays({ start: "2024-03-02", end: "2024-03-01" }, range)).toEqual([]);
  });
});
