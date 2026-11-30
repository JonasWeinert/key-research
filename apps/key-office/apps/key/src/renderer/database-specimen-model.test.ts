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

it("provides a deterministic database formula check and persists specimen columns", async () => {
  const invoke = createDatabaseSpecimen();
  const result = await invoke<{ ok: boolean; resultType: string; fields: { id: string }[] }>("store_database_formula_check", { databaseId: "specimen", formula: "{Title}" });
  expect(result).toMatchObject({ ok: true, resultType: "text" });
  expect(result.fields.some(field => field.id === "title")).toBe(true);
  await invoke("store_database_apply", { ops: [{ type: "addColumn", column: { id: "f", name: "Formula", type: "formula", config: { formula: "{Title}" } } }] });
  const opened = await invoke<{ schema: { columns: { id: string }[] } }>("store_database_open", { databaseId: "specimen" });
  expect(opened.schema.columns.some(column => column.id === "f")).toBe(true);
});


it("exposes parent relationships and direct children through the phase 6 window contract", async () => {
  const invoke = createDatabaseSpecimen();
  await invoke("store_database_apply", { ops: [{ type: "addRow", rowId: "child", rank: "z", parentId: "row-0", cells: { title: "Child" } }] });
  const result = await invoke<{ rows: { id: string; parentId: string | null; depth: number; childCount: number; context: boolean }[]; total: number }>("store_database_window", { view: { filter: { kind: "condition", column: "$parent", op: "is", value: "row-0" } }, offset: 0, limit: 50 });
  expect(result.total).toBe(1);
  expect(result.rows[0]).toMatchObject({ id: "child", parentId: "row-0", depth: 0, childCount: 0, context: false });
  await invoke("store_database_apply", { ops: [{ type: "setParent", rowId: "child", parentId: null }] });
  const after = await invoke<{ total: number }>("store_database_window", { view: { filter: { kind: "condition", column: "$parent", op: "is", value: "row-0" } }, offset: 0, limit: 50 });
  expect(after.total).toBe(0);
});

it("windows within one host group", async () => {
  const invoke = createDatabaseSpecimen();
  const result = await invoke<{ total: number; rows: { cells: { status: string } }[] }>("store_database_window", { view: { group: "status" }, group: "review", offset: 1, limit: 2 });
  expect(result.total).toBe(67);
  expect(result.rows).toHaveLength(2);
  expect(result.rows.every(row => row.cells.status === "review")).toBe(true);
});
