import { describe, expect, it } from "vitest";
import { calendarRange, calendarViewSpec, moveCalendarDate } from "./database-calendar-model";

describe("calendar dates and host views", () => {
  it("covers complete Monday-first weeks across month and year boundaries", () => {
    expect(calendarRange("2024-02-15", "month")).toEqual({ start: "2024-01-29", end: "2024-03-03" });
    expect(calendarRange("2025-01-01", "week")).toEqual({ start: "2024-12-30", end: "2025-01-05" });
    expect(() => calendarRange("2025-02-29", "month")).toThrow();
  });
  it("adds host date conditions without replacing the saved filter", () => {
    const filter = { kind: "condition" as const, column: "status", op: "is", value: "open" };
    expect(calendarViewSpec({ filter, search: "work" }, "date", { start: "2024-01-01", end: "2024-01-31" })).toEqual({ search: "work", filter: { kind: "all", filters: [filter, { kind: "condition", column: "date", op: "between", value: { start: "2024-01-01", end: "2024-01-31" } }] } });
    expect(calendarViewSpec({}, "date", null).filter).toEqual({ kind: "condition", column: "date", op: "empty", value: null });
  });
  it("moves a range across leap day without losing times or offsets", () => {
    expect(moveCalendarDate({ start: "2024-02-28T09:00+01:00", end: "2024-03-01T17:00+01:00" }, "2024-03-01")).toEqual({ start: "2024-03-01T09:00+01:00", end: "2024-03-03T17:00+01:00" });
    expect(moveCalendarDate("2024-01-31", "2024-02-01")).toBe("2024-02-01");
    expect(moveCalendarDate("bad", "2024-02-01")).toBe("bad");
  });
});
