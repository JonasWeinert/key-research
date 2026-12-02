import { expect, it } from "vitest";
import { createDatabaseSpecimen, specimenColumns, specimenRows } from "./database-specimen-model";

it("uses the host's filter operator names in the specimen", async () => {
  const invoke = createDatabaseSpecimen();
  expect(await invoke("store_database_operators", { types: ["title", "date", "checkbox"] })).toEqual({
    title: ["is", "isNot", "empty", "notEmpty", "contains"],
    date: ["is", "isNot", "empty", "notEmpty", "greater", "less", "onOrAfter", "onOrBefore", "between", "relative"],
    checkbox: ["is", "isNot", "empty", "notEmpty"],
  });
});
import { calendarViewSpec } from "../../../../../../plugins/org.key.databases/ui/database-calendar-model";
it("offers target-table suggestions in the same bounded shape as the host", async () => {
  const invoke = createDatabaseSpecimen();
  const result = await invoke<{ titleColumn: string; window: { rows: { id: string }[]; total: number } }>("store_database_suggestions", { databaseId: "specimen", search: "Research project 001" });
  expect(result.titleColumn).toBe("title");
  expect(result.window.rows.map(row => row.id)).toEqual(["row-0"]);
});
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
    "formula",
    "formula",
    "formula",
    "rollup",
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
  expect(result.rows[0].cells.relation).toEqual({ refs: [{ kind: "record", id: "missing" }], more: 0 });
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
  await invoke("store_database_apply", { ops: [{ type: "addRow", rowId: "child", rank: "z", parentId: "row-10", cells: { title: "Child" } }] });
  const result = await invoke<{ rows: { id: string; parentId: string | null; depth: number; childCount: number; context: boolean }[]; total: number }>("store_database_window", { view: { filter: { kind: "condition", column: "$parent", op: "is", value: "row-10" } }, offset: 0, limit: 50 });
  expect(result.total).toBe(1);
  expect(result.rows[0]).toMatchObject({ id: "child", parentId: "row-10", depth: 0, childCount: 0, context: false });
  await invoke("store_database_apply", { ops: [{ type: "setParent", rowId: "child", parentId: null }] });
  const after = await invoke<{ total: number }>("store_database_window", { view: { filter: { kind: "condition", column: "$parent", op: "is", value: "row-10" } }, offset: 0, limit: 50 });
  expect(after.total).toBe(0);
});

it("provides list and gallery views and a collapsible nested task fixture", async () => {
  const invoke = createDatabaseSpecimen();
  const opened = await invoke<{ schema: { views: { id: string; layout: string; nested?: boolean }[] } }>("store_database_open");
  expect(opened.schema.views.find(view => view.id === "tasks")).toMatchObject({ layout: "list", nested: true });
  expect(opened.schema.views.find(view => view.id === "gallery")).toMatchObject({ layout: "gallery" });
  expect(opened.schema.views.map(view => view.layout)).toEqual(expect.arrayContaining(["table", "board", "list", "gallery", "calendar", "timeline"]));
  expect(specimenRows[4].cells.date).toEqual({ start: "2026-12-05", end: "2026-12-07" });
  expect(specimenRows[199].cells.date).toBeNull();
  const window = (collapsedRows: string[]) => invoke<{ rows: { id: string; depth: number; childCount: number }[] }>("store_database_window", { view: { nested: true, collapsedRows }, offset: 0, limit: 5 });
  expect((await window([])).rows.slice(0, 4)).toMatchObject([
    { id: "row-0", depth: 0, childCount: 2 }, { id: "row-1", depth: 1 },
    { id: "row-2", depth: 1, childCount: 1 }, { id: "row-3", depth: 2 },
  ]);
  expect((await window(["row-0"])).rows.map(row => row.id)).toEqual(["row-0", "row-4", "row-5", "row-6", "row-7"]);
});

it("retains and marks ancestors of nested matches before paging and honors collapse", async () => {
  const invoke = createDatabaseSpecimen();
  const view = { nested: true, search: "Research project 004" };
  const request = (collapsedRows: string[], offset = 0) => invoke<{ total: number; rows: { id: string; depth: number; context: boolean; childCount: number }[] }>("store_database_window", { view: { ...view, collapsedRows }, offset, limit: 2 });
  const first = await request([]);
  expect(first.total).toBe(3);
  expect(first.rows).toMatchObject([
    { id: "row-0", depth: 0, context: true, childCount: 2 },
    { id: "row-2", depth: 1, context: true, childCount: 1 },
  ]);
  expect((await request([], 2)).rows).toMatchObject([{ id: "row-3", depth: 2, context: false }]);
  expect(await invoke("store_database_row_ids", { view, offset: 0, limit: 10 })).toMatchObject({ ids: ["row-0", "row-2", "row-3"] });
  expect(await request(["row-2"])).toMatchObject({ total: 2, rows: [{ id: "row-0" }, { id: "row-2" }] });
  const filtered = await invoke<{ rows: { id: string; context: boolean }[] }>("store_database_window", { view: { nested: true, filter: { kind: "condition", column: "$parent", op: "is", value: "row-2" } }, offset: 0, limit: 10 });
  expect(filtered.rows).toMatchObject([{ id: "row-0", context: true }, { id: "row-2", context: true }, { id: "row-3", context: false }]);
});

it("windows within one host group", async () => {
  const invoke = createDatabaseSpecimen();
  const result = await invoke<{ total: number; rows: { cells: { status: string } }[] }>("store_database_window", { view: { group: "status" }, group: "review", offset: 1, limit: 2 });
  expect(result.total).toBe(67);
  expect(result.rows).toHaveLength(2);
  expect(result.rows.every(row => row.cells.status === "review")).toBe(true);
});

it("keeps nested subtrees in their top-level row's group", async () => {
  const invoke = createDatabaseSpecimen();
  const result = await invoke<{ total: number; groups: { key: string; offset: number; count: number }[]; rows: { id: string }[] }>("store_database_window", { view: { group: "status", nested: true }, group: "ready", offset: 0, limit: 4 });
  expect(result.groups[0]).toMatchObject({ key: "ready", offset: 0 });
  expect(result.rows.map(row => row.id)).toEqual(["row-0", "row-1", "row-2", "row-3"]);
  expect(result.total).toBe(result.groups[0].count);
  const relation = await invoke<{ groups: { key: string; count: number }[]; rows: { id: string }[] }>("store_database_window", { view: { group: "relation", nested: true }, group: "record:missing", offset: 0, limit: 10 });
  expect(relation.groups[0]).toMatchObject({ key: "record:missing", count: 4 });
  expect(relation.rows.map(row => row.id)).toEqual(["row-0", "row-1", "row-2", "row-3"]);
});

it("windows checkbox and empty select groups with stable host keys", async () => {
  const invoke = createDatabaseSpecimen();
  await invoke("store_database_apply", { ops: [{ type: "addRow", rowId: "empty", rank: "z", cells: { title: "Empty" } }] });
  const checkbox = await invoke<{ total: number; groups: { key: string; value: unknown; count: number; offset: number }[]; rows: { id: string }[] }>("store_database_window", { view: { group: "done" }, group: "", offset: 0, limit: 10 });
  expect(checkbox.groups).toEqual([
    { key: "false", value: false, count: 100, offset: 0 },
    { key: "true", value: true, count: 100, offset: 100 },
    { key: "", value: null, count: 1, offset: 200 },
  ]);
  expect(checkbox).toMatchObject({ total: 1, rows: [{ id: "empty" }] });
  const select = await invoke<{ groups: { key: string; value: unknown; count: number; offset: number }[]; rows: { id: string }[] }>("store_database_window", { view: { group: "status" }, group: "", offset: 0, limit: 10 });
  expect(select.groups.at(-1)).toEqual({ key: "", value: null, count: 1, offset: 200 });
  expect(select.rows.map(row => row.id)).toEqual(["empty"]);
});

it("evaluates visible date ranges and existing filters before paging", async () => {
  const invoke = createDatabaseSpecimen();
  await invoke("store_database_apply", { ops: [
    { type: "addRow", rowId: "span", rank: "z", cells: { date: { start: "2026-11-30", end: "2026-12-02" }, done: true } },
    { type: "addRow", rowId: "undated", rank: "z", cells: { done: true } },
  ] });
  const filter = { kind: "condition" as const, column: "done", op: "is", value: true };
  const view = calendarViewSpec({ filter }, "date", { start: "2026-12-01", end: "2026-12-02" });
  const result = await invoke<{ total: number; rows: { id: string; cells: { done: boolean } }[] }>("store_database_window", { view, offset: 0, limit: 2 });
  expect(result.total).toBe(9);
  expect(result.rows).toHaveLength(2);
  expect(result.rows.every(row => row.cells.done)).toBe(true);
  const tray = await invoke<{ total: number; rows: { id: string }[] }>("store_database_window", { view: calendarViewSpec({ filter }, "date", null), offset: 0, limit: 10 });
  expect(tray.total).toBe(1);
  expect(tray.rows[0].id).toBe("undated");
  await invoke("store_database_apply", { ops: [{ type: "addRow", rowId: "instant", rank: "z", cells: { date: "2026-11-30T22:30:00Z" } }] });
  const instant = await invoke<{ rows: { id: string }[] }>("store_database_window", { view: { filter: { kind: "condition", column: "date", op: "between", value: { start: "2026-12-01T00:00:00+02:00", end: "2026-12-01T23:59:59+02:00" } } }, offset: 0, limit: 300 });
  expect(instant.rows.some(row => row.id === "instant")).toBe(true);
});


it("returns direct completion counts using the selected checkbox", async () => {
  const invoke = createDatabaseSpecimen();
  const open = () => invoke<{ schema: { doneColumn: string | null } }>("store_database_open", {});
  const window = () => invoke<{ rows: { id: string; childCount: number; childDone: number }[] }>("store_database_window", { view: { nested: true }, offset: 0, limit: 1 });
  expect((await open()).schema.doneColumn).toBe("done");
  expect((await window()).rows[0]).toMatchObject({ id: "row-0", childCount: 2, childDone: 1 });
  await invoke("store_database_apply", { ops: [{ type: "setDoneColumn", columnId: null }] });
  expect((await window()).rows[0]).toMatchObject({ childCount: 2, childDone: 0 });
  await invoke("store_database_apply", { ops: [{ type: "addColumn", column: { id: "checked", name: "Checked", type: "checkbox", config: {} } }, { type: "setCell", rowId: "row-1", columnId: "checked", value: true }] });
  expect((await open()).schema.doneColumn).toBe("checked");
  expect((await window()).rows[0]).toMatchObject({ childCount: 2, childDone: 1 });
  await invoke("store_database_apply", { ops: [{ type: "deleteColumn", columnId: "checked" }] });
  expect((await open()).schema.doneColumn).toBeNull();
});


it("provides contract-shaped formula and rollup fixtures", async () => {
  const invoke = createDatabaseSpecimen();
  const check = await invoke<{ blocks: { t: string; name: string } }>("store_database_formula_check", { databaseId: "specimen", formula: "{Title}" });
  expect(check.blocks).toEqual({ t: "field", name: "Title" });
  const preview = await invoke<{ rows: { id: string; title: string; value: unknown }[] }>("store_database_formula_preview", { databaseId: "specimen", formula: "{Title}", rowIds: ["row-1"], limit: 6 });
  expect(preview.rows).toEqual([{ id: "row-1", title: "Research project 002", value: "Research project 002", type: "text" }]);
  const fields = await invoke<{ fields: { id: string; of: string }[] }>("store_database_rollup_fields", { databaseId: "specimen", relation: "$subitems" });
  expect(fields.fields).toContainEqual(expect.objectContaining({ id: "title", of: "database" }));
  const source = await invoke<{ fields: { id: string; of: string }[] }>("store_database_rollup_fields", { databaseId: "specimen", relation: "relation" });
  expect(source.fields).toContainEqual(expect.objectContaining({ id: "title", of: "source" }));
  await invoke("store_database_apply", { ops: [{ type: "addColumn", column: { id: "self", name: "Tasks", type: "relation", config: { targetDatabase: "specimen" } } }] });
  const target = await invoke<{ fields: { id: string; of: string }[] }>("store_database_rollup_fields", { databaseId: "specimen", relation: "self" });
  expect(target.fields).toContainEqual(expect.objectContaining({ id: "title", of: "database" }));
});


it("groups relation rows by the first anchored reference and windows within that group", async () => {
  const invoke = createDatabaseSpecimen();
  const ref = { kind: "record", id: "project", anchor: "row:child" };
  await invoke("store_database_apply", { ops: [
    { type: "setCell", rowId: "row-0", columnId: "relation", value: [ref, { kind: "record", id: "other" }] },
    { type: "setCell", rowId: "row-1", columnId: "relation", value: [ref] },
    { type: "setCell", rowId: "row-2", columnId: "relation", value: [] },
  ] });
  const result = await invoke<{ total: number; groups: { key: string; value: unknown; count: number; offset: number }[]; rows: { id: string }[]; resolvedRefs: unknown[] }>("store_database_window", { view: { group: "relation" }, group: "record:project#row:child", offset: 1, limit: 1 });
  expect(result.groups[0]).toEqual({ key: "record:project#row:child", value: ref, count: 2, offset: 0 });
  expect(result.groups.find(group => group.key === "")?.value).toBeNull();
  expect(result.total).toBe(2);
  expect(result.rows.map(row => row.id)).toEqual(["row-1"]);
  expect(result.resolvedRefs).toContainEqual(expect.objectContaining(ref));
});

it("provides a high-fanout visual fixture with matching cell-ref pages", async () => {
  const invoke = createDatabaseSpecimen(false, true);
  const result = await invoke<{ rows: { cells: { relation: { refs: unknown[]; more: number } } }[] }>("store_database_window", { view: {}, offset: 0, limit: 1 });
  expect(result.rows[0].cells.relation.refs).toHaveLength(8);
  expect(result.rows[0].cells.relation.more).toBe(122);
  const page = await invoke<{ refs: { id: string }[]; total: number; resolvedRefs: { title: string }[] }>("store_database_cell_refs", { databaseId: "specimen", rowId: "row-0", columnId: "relation", offset: 120, limit: 50 });
  expect(page.total).toBe(130); expect(page.refs).toHaveLength(10);
  expect(page.refs[0].id).toBe("reference-121"); expect(page.resolvedRefs[0].title).toBe("Reference 121");
});

it("resolves group refs sent outside the row preview even when their column is hidden", async () => {
  const invoke = createDatabaseSpecimen(false, true);
  const result = await invoke<{ groups: { value: { id: string } | null }[]; resolvedRefs: { id: string }[]; rows: { cells: Record<string, unknown> }[] }>("store_database_window", { view: { group: "relation", hiddenColumns: ["relation"] }, offset: 0, limit: 1 });
  expect(result.rows[0].cells).not.toHaveProperty("relation");
  for (const group of result.groups) if (group.value) expect(result.resolvedRefs.some(ref => ref.id === group.value!.id)).toBe(true);
});
