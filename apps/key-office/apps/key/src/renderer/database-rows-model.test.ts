import { describe, expect, it, vi } from "vitest";
import { deleteDatabaseRows, insertAdjacentDatabaseRow, insertBoundDatabaseRows, insertDatabaseRow, moveDatabaseRow, selectDatabaseRow, undoDatabaseChange } from "./database-rows-model";
import type { DatabaseClient, DatabaseRow, databaseCommands } from "./database-client";
import type { Invoke } from "./library-api";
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
  it("adds at the end or below a row using host ranks", async () => {
    const f = fixture();
    await insertDatabaseRow(f.commands, f.client);
    expect(f.rankBetween).toHaveBeenLastCalledWith("D", null);
    await insertDatabaseRow(f.commands, f.client, { id: "r1", index: 1 });
    expect(f.rankBetween).toHaveBeenLastCalledWith("B", "C");
    expect(f.apply).toHaveBeenLastCalledWith([{ type: "addRow", rank: "B-C" }]);
    await expect(insertDatabaseRow(f.commands, f.client, { id: "stale", index: 1 })).rejects.toThrow("row order changed");
  });
  it("inserts above or duplicates below a row using manual host positions", async () => {
    const f = fixture();
    await insertAdjacentDatabaseRow(f.commands, f.client, "r1", false, "new");
    expect(f.rankBetween).toHaveBeenLastCalledWith("A", "B");
    expect(f.apply).toHaveBeenLastCalledWith([{ type: "addRow", rowId: "new", rank: "A-B" }]);
    await insertAdjacentDatabaseRow(f.commands, f.client, "r1", true, "copy", { cells: { title: "Copy" }, body: "Notes" });
    expect(f.rankBetween).toHaveBeenLastCalledWith("B", "C");
    expect(f.apply).toHaveBeenLastCalledWith([{ type: "addRow", rowId: "copy", rank: "B-C", cells: { title: "Copy" }, body: "Notes" }]);
  });
  it("moves before the target while skipping the moving row", async () => {
    const f = fixture();
    await moveDatabaseRow(f.commands, f.client, { id: "r1", index: 1 }, { id: "r2", index: 2 });
    expect(f.rankBetween).toHaveBeenLastCalledWith("A", "C");
    expect(f.apply).toHaveBeenLastCalledWith([{ type: "moveRow", rowId: "r1", rank: "A-C" }]);
    await moveDatabaseRow(f.commands, f.client, { id: "r3", index: 3 }, { id: "r0", index: 0 });
    expect(f.rankBetween).toHaveBeenLastCalledWith(null, "A");
  });
  it("adds whole subjects as bound rows and rejects anchors", async () => {
    const f = fixture();
    await insertBoundDatabaseRows(f.commands, f.client, [{ kind: "source", id: "s" }, { kind: "note", id: "n" }]);
    expect(f.apply).toHaveBeenCalledWith([{ type: "addRow", rank: "D-_", subject: { kind: "source", id: "s" } }, { type: "addRow", rank: "D-_-_", subject: { kind: "note", id: "n" } }]);
    await expect(insertBoundDatabaseRows(f.commands, f.client, [{ kind: "source", id: "s", anchor: "page:1" }])).rejects.toThrow("whole items");
  });
  it("deletes all selected ids in one batch and uses the library undo command", async () => {
    const f = fixture();
    await deleteDatabaseRows(f.client, new Map([["r0", 0], ["r2", 2]]));
    expect(f.apply).toHaveBeenCalledWith([{ type: "deleteRow", rowId: "r0" }, { type: "deleteRow", rowId: "r2" }]);
    const invoke = vi.fn(async () => ({ entry: { label: "Delete rows" } })) as unknown as Invoke;
    await undoDatabaseChange(invoke, "w");
    expect(invoke).toHaveBeenCalledWith("store_undo", {}, "w");
  });
});
