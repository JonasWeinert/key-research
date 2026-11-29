import { describe, expect, it } from "vitest";
import { cellEditable, dateParts, displayCell, moveCell, parseCellDraft } from "./database-cell-model";
import type { DatabaseColumn, DatabaseRow } from "./database-client";
const row: DatabaseRow = { id: "r", rank: "A", subject: null, cells: {}, revision: 1, createdAt: 0, updatedAt: 0 };
const col = (type: string, config: unknown = {}): DatabaseColumn => ({ id: "c", name: "Column", type, config });
describe("database cell model", () => {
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
  it("displays option names and keeps computed and bound titles read-only", () => {
    expect(displayCell(col("multiSelect", { options: [{ id: "a", name: "Ready" }] }), { ...row, cells: { c: ["a"] } })).toBe("Ready");
    expect(cellEditable(col("lookup"), row)).toBe(false);
    expect(cellEditable(col("title"), { ...row, subject: { kind: "note", id: "n" } })).toBe(false);
    expect(cellEditable(col("text"), row)).toBe(true);
  });
});
