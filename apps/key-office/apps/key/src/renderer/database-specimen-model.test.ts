import { expect, it } from "vitest";
import { createDatabaseSpecimen, specimenColumns, specimenRows } from "./database-specimen-model";
it("provides every database column type, a broken relation and grouped filtered windows", async () => {
  expect(specimenRows).toHaveLength(200);
  expect(specimenColumns.map((column) => column.type)).toEqual([
    "title",
    "select",
    "multiSelect",
    "checkbox",
    "number",
    "date",
    "url",
    "relation",
    "lookup",
    "text",
    "createdAt",
    "updatedAt",
  ]);
  const invoke = createDatabaseSpecimen();
  const result = await invoke<
    {
      total: number;
      groups: { count: number; offset: number }[];
      rows: typeof specimenRows;
      resolvedRefs: { id: string; exists: boolean }[];
    }
  >("store_database_window", {
    view: { group: "status", filter: { kind: "condition", column: "done", op: "is", value: true } },
    offset: 0,
    limit: 10,
  });
  expect(result.total).toBe(100);
  expect(result.groups.map((group) => group.count)).toEqual([34, 33, 33]);
  expect(result.groups.map((group) => group.offset)).toEqual([0, 34, 67]);
  expect(result.rows[0].cells.relation).toEqual([{ kind: "record", id: "missing" }]);
  expect(result.resolvedRefs.find((ref) => ref.id === "missing")?.exists).toBe(false);
});
