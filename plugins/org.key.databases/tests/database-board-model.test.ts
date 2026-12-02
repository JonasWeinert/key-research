import { expect, it, vi } from "vitest";
import { boardCellValue, boardDefaultProperties, boardGroups, prepareBoardReorder } from "../ui/database-board-model";
import { databaseCommands, type DatabaseActionRun } from "../../../apps/key-office/apps/key/src/renderer/database-client";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { databaseActionRunner } from "../../../apps/key-office/apps/key/src/renderer/database-specimen-actions";
it("uses configured select order and keeps empty options and host counts", () => {
  const column = { id: "s", name: "Status", type: "select", config: { options: [{ id: "a", name: "A" }, { id: "b", name: "B" }] } };
  const groups = boardGroups(column, [{ key: "b", value: { id: "b", name: "B" }, count: 5 }, { key: "", value: null, count: 2 }]);
  expect(groups.map(({ key, count }) => [key, count])).toEqual([["a", 0], ["b", 5], ["", 2]]);
  expect(boardCellValue(column, groups[1])).toBe("b");
  expect(boardCellValue(column, groups[2])).toBeNull();
});

it("uses group-relative host windows to rank before a card and detects stale targets", async () => {
  const rows = [{ id: "first", rank: "A" }, { id: "moving", rank: "C" }, { id: "target", rank: "E" }].map(row => ({ subject: null, cells: {}, revision: 1, createdAt: 0, updatedAt: 0, parentId: null, depth: 0, childCount: 0, childDone: 0, context: false, ...row }));
  const invoke = vi.fn(async (command: string, args: Record<string, unknown> = {}) => {
    if (command === "store_database_window") return { revision: 1, total: rows.length, groups: [{ key: "ready", value: "ready", count: rows.length, offset: 0 }], resolvedRefs: [], rows: rows.slice(Number(args.offset), Number(args.offset) + Number(args.limit)) };
    if (command === "store_database_rank_between") return "B";
    throw Error(command);
  });
  const commands = databaseCommands("workspace", databaseActionRunner(invoke as Invoke) as DatabaseActionRun);
  const view = { group: "status" };
  expect(await prepareBoardReorder(commands, "db", view, "ready", "moving", { id: "target", offset: 2 })).toEqual([{ type: "moveRow", rowId: "moving", rank: "B" }]);
  expect(invoke).toHaveBeenCalledWith("store_database_window", expect.objectContaining({ group: "ready", offset: 0, limit: 3 }), "workspace");
  expect(invoke).toHaveBeenCalledWith("store_database_rank_between", { left: "A", right: "E" }, "workspace");
  await expect(prepareBoardReorder(commands, "db", view, "ready", "moving", { id: "stale", offset: 2 })).rejects.toThrow("group order changed");
  await expect(prepareBoardReorder(commands, "db", { ...view, sorts: [{ column: "title" }] }, "ready", "moving", { id: "target", offset: 2 })).rejects.toThrow("sorted board");
});
it("maps checkbox and relation group values without parsing reference ids", () => {
  const checkbox = { id: "c", name: "Done", type: "checkbox", config: {} };
  expect(boardGroups(checkbox, []).map(group => boardCellValue(checkbox, group))).toEqual([false, true]);
  const relation = { id: "r", name: "Related", type: "relation", config: {} };
  const ref = { kind: "record", id: "with:colon", anchor: "row:a" };
  const other = { kind: "source", id: "second" };
  const groups = boardGroups(relation, [{ key: "record:with:colon#row:a", value: ref, count: 1 }, { key: "", value: null, count: 1 }], [{ ...ref, title: "Database", anchorLabel: "Task", exists: true }]);
  expect(groups[0].label).toBe("Database · Task");
  expect(boardCellValue(relation, groups[0], [{ kind: "source", id: "first" }, other])).toEqual([ref, other]);
  expect(boardCellValue(relation, groups[1], [ref, other])).toEqual([]);
  expect(boardCellValue(relation, groups[0], [other, ref])).toEqual([ref, other]);
  expect(() => boardCellValue(relation, { key: "bad", value: null, label: "Bad", count: 0 })).toThrow();
});
it("shows three visible fields on a card until the view picks its own: options and dates first", () => {
  const col = (id: string, type = "text") => ({ id, name: id, type, config: {} });
  const columns = [col("t", "title"), col("status", "select"), col("year", "number"), col("hidden"), col("authors"), col("venue"), col("notes")];
  expect(boardDefaultProperties(columns, "t", "status", ["hidden"])).toEqual(["year", "authors", "venue"]);
  const mixed = [col("t", "title"), col("n", "number"), col("due", "date"), col("design", "select"), col("coder"), col("field", "multiSelect")];
  expect(boardDefaultProperties(mixed, "t", undefined)).toEqual(["design", "field", "due"]);
  expect(boardDefaultProperties(columns.slice(0, 2), "t", "status")).toEqual([]);
});
