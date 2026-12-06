import { describe, expect, it } from "vitest";
import { clickSort, fitColumns, moveColumn, resolveColumns, updateColumn, wrappedRowHeight, listSlots, gridBand } from "./database-view-model";

const columns = [
  { id: "title", width: 300, pinned: true },
  { id: "authors", width: 160 },
  { id: "year", width: 60 },
  { id: "tags", width: 140, hidden: true },
];
const ids = (list: { column: { id: string } }[]) => list.map((r) => r.column.id);

describe("database view columns", () => {
  it("applies saved order and settings, adding new columns beside their default neighbour", () => {
    const resolved = resolveColumns(columns, [
      { id: "year", width: 90 },
      { id: "title", pinned: true },
      { id: "authors", hidden: true },
    ]);
    // "tags" was never saved, so it follows "year", its neighbour in the defaults.
    expect(ids(resolved)).toEqual(["title", "year", "tags", "authors"]);
    expect(resolved[1].width).toBe(90);
    expect(resolved[2].hidden).toBe(true);
    expect(resolved[3].hidden).toBe(true);
  });

  it("moves columns, pinning those dropped into the pinned group", () => {
    const resolved = resolveColumns(columns, []);
    expect(moveColumn(resolved, "year", 1).map((s) => s.id)).toEqual(["title", "year", "authors", "tags"]);
    const pinned = moveColumn(resolved, "year", 0);
    expect(pinned[0]).toMatchObject({ id: "year", pinned: true });
    const unpinned = moveColumn(resolved, "title", 3);
    expect(unpinned.find((s) => s.id === "title")?.pinned).toBe(false);
  });

  it("clamps widths and hides columns", () => {
    const resolved = resolveColumns(columns, []);
    expect(updateColumn(resolved, "year", { width: 5 }).find((s) => s.id === "year")?.width).toBe(56);
    expect(updateColumn(resolved, "authors", { hidden: true }).find((s) => s.id === "authors")?.hidden).toBe(true);
  });
});

describe("database view sorting", () => {
  it("sorts by one field on a plain click and flips it on a second", () => {
    const once = clickSort([{ field: "added", descending: true }], "year", false);
    expect(once).toEqual([{ field: "year", descending: false }]);
    expect(clickSort(once, "year", false)).toEqual([{ field: "year", descending: true }]);
  });

  it("adds, flips and removes levels with Shift", () => {
    let sorts = clickSort([{ field: "year", descending: true }], "title", true);
    expect(sorts).toEqual([
      { field: "year", descending: true },
      { field: "title", descending: false },
    ]);
    sorts = clickSort(sorts, "title", true);
    expect(sorts[1]).toEqual({ field: "title", descending: true });
    expect(clickSort(sorts, "title", true)).toEqual([{ field: "year", descending: true }]);
  });

  it("shrinks columns to fit the pane, keeping minimums, and leaves a fitting table alone", () => {
    const widths = [{ width: 330 }, { width: 180 }, { width: 70 }, { width: 220 }];
    expect(fitColumns(widths, 900)).toBe(widths);
    const fitted = fitColumns(widths, 600).map((r) => r.width);
    expect(fitted.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(600);
    expect(fitted[0]).toBeGreaterThanOrEqual(160);
    expect(fitted[2]).toBeGreaterThanOrEqual(64);
    // Too narrow for every minimum: the minimums hold and the pane scrolls.
    expect(fitColumns(widths, 200).map((r) => r.width)).toEqual([160, 64, 64, 64]);
    // A column just resized keeps its width; the others give way.
    expect(fitColumns(widths, 600, (r) => r === widths[1])[1].width).toBe(180);
  });
});

describe("wrapped titles and hover preview (S5)", () => {
  it("keeps a column's wrap and preview choices through updates and reorders", () => {
    let settings = updateColumn(resolveColumns(columns, []), "title", { wrap: true });
    settings = updateColumn(resolveColumns(columns, settings), "title", { preview: true });
    settings = moveColumn(resolveColumns(columns, settings), "year", 1);
    const title = resolveColumns(columns, settings).find((r) => r.column.id === "title")!;
    expect([title.wrap, title.preview]).toEqual([true, true]);
    expect(settings.find((s) => s.id === "authors")).not.toHaveProperty("wrap");
    expect(wrappedRowHeight(40)).toBeGreaterThan(40);
  });
});

describe("inline details (L11)", () => {
  it("put the open row's details right after it, after any group header", () => {
    const rows = ["a", "b", "c"];
    expect(listSlots(rows, undefined, 1)).toEqual([{ row: 0 }, { row: 1 }, { row: 1, expand: true }, { row: 2 }]);
    expect(listSlots(rows, (r) => (r === "a" ? "x" : "y"), 1)).toEqual([
      { header: "x", row: 0 }, { row: 0 }, { header: "y", row: 1 }, { row: 1 }, { row: 1, expand: true }, { row: 2 },
    ]);
    expect(listSlots(rows, undefined, -1)).toEqual([{ row: 0 }, { row: 1 }, { row: 2 }]);
  });

  it("open a band after the line of cards that holds the item, pointing at its column", () => {
    const grid = gridBand(10, 4, 5);
    expect(grid.count).toBe(4);
    expect(grid.band).toBe(2);
    expect(grid.column).toBe(1);
    expect([0, 1, 3].map(grid.line)).toEqual([0, 1, 2]);
    expect([0, 1, 2].map(grid.slotOfLine)).toEqual([0, 1, 3]);
    expect(gridBand(10, 4, -1)).toMatchObject({ count: 3, band: -1 });
  });
});
