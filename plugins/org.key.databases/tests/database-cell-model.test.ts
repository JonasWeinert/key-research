import { describe, expect, it } from "vitest";
import { cellEditable, dateParts, displayCell, formatDatabaseDate, formatDatabaseNumber, formatDatabaseTimestamp, safeDatabaseUrl, moveCell, parseCellDraft } from "../ui/database-cell-model";
import type { DatabaseColumn, DatabaseRow } from "../../../apps/key-office/apps/key/src/renderer/database-client";
const row: DatabaseRow = { id: "r", rank: "A", subject: null, cells: {}, revision: 1, createdAt: 0, updatedAt: 0 };
const col = (type: string, config: unknown = {}): DatabaseColumn => ({ id: "c", name: "Column", type, config });
describe("database cell model", () => {
  it("shows a short date or today's time without seconds", () => {
    const now = new Date(2026, 10, 30, 15, 42, 33);
    expect(formatDatabaseTimestamp(new Date(2026, 10, 30, 9, 12, 58).getTime(), now, "en-US")).toBe("9:12 AM");
    expect(formatDatabaseTimestamp(new Date(2026, 10, 29, 9, 12, 58).getTime(), now, "en-US")).toBe("Nov 29, 2026");
    expect(formatDatabaseTimestamp(NaN, now, "en-US")).toBe("");
  });
  it("moves between cells and clamps at the grid edges", () => {
    expect(moveCell({ row: 1, column: 1 }, "Tab", false, 3, 2)).toEqual({ row: 2, column: 0 });
    expect(moveCell({ row: 1, column: 0 }, "Tab", true, 3, 2)).toEqual({ row: 0, column: 1 });
    expect(moveCell({ row: 0, column: 0 }, "ArrowUp", false, 3, 2)).toEqual({ row: 0, column: 0 });
  });
  it("preserves typed numbers, dates, and empty URL values", () => {
    expect(parseCellDraft("number", "1.5")).toBe(1.5);
    expect(() => parseCellDraft("number", "nope")).toThrow();
    expect(parseCellDraft("date", "2024-01-01", "2024-01-05")).toEqual({ start: "2024-01-01", end: "2024-01-05" });
    expect(dateParts({ start: "2024-01-01", end: "2024-01-05" }).end).toBe("2024-01-05");
    expect(parseCellDraft("url", " ")).toBeNull();
  });
  it("formats numbers and civil dates for the locale and only opens safe URLs", () => {
    expect(formatDatabaseNumber(1234.5, { format: "number", decimals: 2 }, "en-US")).toBe("1,234.50");
    expect(formatDatabaseNumber(0.125, { format: "percent", decimals: 1 }, "en-US")).toBe("12.5%");
    expect(formatDatabaseNumber(12, { format: "currency", currency: "USD", decimals: 2 }, "en-US")).toBe("$12.00");
    expect(formatDatabaseDate("2024-02-01", "en-GB")).toBe("01/02/2024");
    expect(formatDatabaseDate("2024-02-30", "en-GB")).toBe("2024-02-30");
    expect(safeDatabaseUrl("javascript:alert(1)")).toBeNull();
    expect(safeDatabaseUrl("https://example.org/path")).toBe("https://example.org/path");
  });
  it("renders host-computed values as read-only, including errors and progress", () => {
    const formula = { ...col("formula"), resultType: "boolean" as const };
    expect(cellEditable(formula, row)).toBe(false);
    expect(cellEditable(col("rollup"), row)).toBe(false);
    expect(displayCell(formula, { ...row, cells: { c: false } })).toBe("Unchecked");
    expect(displayCell(formula, { ...row, cells: { c: { error: "Cycle" } } })).toBe("Cycle");
    expect(displayCell(col("rollup"), { ...row, cells: { c: { done: 2, total: 4 } } })).toBe("2 / 4 (50%)");
    expect(displayCell(col("rollup"), { ...row, cells: { c: { done: 0, total: 0 } } })).toBe("0 / 0 (0%)");
  });
  it("displays option names and keeps computed and bound titles read-only", () => {
    expect(displayCell(col("multiSelect", { options: [{ id: "a", name: "Ready" }] }), { ...row, cells: { c: ["a"] } })).toBe("Ready");
    expect(cellEditable(col("lookup"), row)).toBe(false);
    expect(cellEditable(col("title"), { ...row, subject: { kind: "note", id: "n" } })).toBe(false);
    expect(cellEditable(col("text"), row)).toBe(true);
  });
});
