import { describe, expect, it, vi } from "vitest";
import { prepareAdjacentDatabaseRow, prepareInsertDatabaseRow, prepareMoveDatabaseRow, selectDatabaseRow } from "../ui/database-rows-model";
import type { DatabaseClient, DatabaseRow, databaseCommands } from "../../../apps/key-office/apps/key/src/renderer/database-client";
const rows = ["A", "B", "C", "D"].map((rank, i): DatabaseRow => ({ id: `r${i}`, rank, subject: null, cells: {}, revision: 1, createdAt: 0, updatedAt: 0 }));
function fixture() {
  const window = vi.fn(async (_id: string, _view: unknown, offset: number, limit: number) => ({ revision: 1, rows: rows.slice(offset, offset + limit), groups: [], total: rows.length, resolvedRefs: [] }));
  const rankBetween = vi.fn(async (left: string | null, right: string | null) => `${left ?? "_"}-${right ?? "_"}`);
  const apply = vi.fn(async (ops: unknown) => ({ revision: 2, rows: [], deletedRowIds: [], entry: null, ops }));
  const rowPosition = vi.fn(async (_id: string, rowId: string) => rows.findIndex(row => row.id === rowId));
  return { commands: { window, rankBetween, rowPosition } as unknown as ReturnType<typeof databaseCommands>, client: { databaseId: "db", rowCount: 4, databaseRowCount: 4, apply } as unknown as DatabaseClient, window, rankBetween, apply };
}
describe("database row actions", () => {
  it("selects one or toggles several without retaining rows", () => {
    let selection = selectDatabaseRow(new Map(), "a", 1, false);
    selection = selectDatabaseRow(selection, "b", 2, true);
    expect([...selection.keys()]).toEqual(["a", "b"]);
    selection = selectDatabaseRow(selection, "a", 1, true);
    expect([...selection.keys()]).toEqual(["b"]);
  });
  it("adds at the end using host ranks", async () => {
    const f = fixture();
    const ops = await prepareInsertDatabaseRow(f.commands, f.client, "new");
    expect(f.rankBetween).toHaveBeenLastCalledWith("D", null);
    expect(ops).toEqual([{ type: "addRow", rowId: "new", rank: "D-_" }]);
  });
  it("inserts above or duplicates below a row using manual host positions", async () => {
    const f = fixture();
    const above = await prepareAdjacentDatabaseRow(f.commands, f.client, "r1", false, "new");
    expect(f.rankBetween).toHaveBeenLastCalledWith("A", "B");
    expect(above).toEqual([{ type: "addRow", rowId: "new", rank: "A-B" }]);
    const copy = await prepareAdjacentDatabaseRow(f.commands, f.client, "r1", true, "copy", { cells: { title: "Copy" }, body: "Notes" });
    expect(f.rankBetween).toHaveBeenLastCalledWith("B", "C");
    expect(copy).toEqual([{ type: "addRow", rowId: "copy", rank: "B-C", cells: { title: "Copy" }, body: "Notes" }]);
  });
  it("moves before the target while skipping the moving row", async () => {
    const f = fixture();
    const move = await prepareMoveDatabaseRow(f.commands, f.client, { id: "r1", index: 1 }, { id: "r2", index: 2 });
    expect(f.rankBetween).toHaveBeenLastCalledWith("A", "C");
    expect(move).toEqual([{ type: "moveRow", rowId: "r1", rank: "A-C" }]);
    await prepareMoveDatabaseRow(f.commands, f.client, { id: "r3", index: 3 }, { id: "r0", index: 0 });
    expect(f.rankBetween).toHaveBeenLastCalledWith(null, "A");
  });
});
