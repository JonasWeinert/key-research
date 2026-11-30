import { expect, it, vi } from "vitest";
import fixture from "./fixtures/database-host.json";
import { databaseCommands, type DatabaseActionRun } from "./database-client";
import { createDatabaseSpecimen } from "./database-specimen-model";
import type { Invoke } from "./library-api";
import { databaseActionRunner } from "./database-specimen-actions";

it("reads the real host results through the database command surface", async () => {
  const invoke: Invoke = async <T>(command: string, args?: Record<string, unknown>) => {
    if (command === "store_database_open") return fixture.open as T;
    if (command === "store_database_rollup_fields") return (args?.relation === "relation" ? fixture.sourceFields : fixture.fields) as T;
    if (command === "store_database_formula_check") return (args?.formula === "1 +" ? fixture.invalidCheck : fixture.check) as T;
    if (command === "store_database_apply") return fixture.apply as T;
    if (command === "store_database_window") {
      const view = args?.view as { group?: string; nested?: boolean; filter?: unknown };
      return (args?.group ? fixture.board : view.group ? fixture.table : view.filter ? (view.nested ? fixture.timeline : fixture.calendar) : view.nested ? fixture.list : fixture.gallery) as T;
    }
    throw new Error(`Unexpected command: ${command}`);
  };
  const commands = databaseCommands("workspace", databaseActionRunner(invoke) as DatabaseActionRun);
  const open = await commands.open("fixture-db");
  expect(open.schema.columns.find(column => column.id === "ambiguous")).not.toHaveProperty("resultType");
  const table = await commands.window("fixture-db", { group: "status" }, 0, 20);
  expect(table.groups[0]).toMatchObject({ key: "ready", value: { color: "green" } });
  expect(table.resolvedRefs).toContainEqual(expect.objectContaining({ id: "missing", exists: false }));
  expect(table.rows.find(row => row.id === "parent")?.cells).toMatchObject({ formula: "Subject", lookup: "Subject", bad: { error: expect.any(String) }, progress: { done: 1, total: 1 } });
  expect((await commands.window("fixture-db", { nested: true }, 0, 20)).rows[1]).toMatchObject({ id: "child", depth: 1, parentId: "parent" });
  expect((await commands.window("fixture-db", {}, 0, 20)).rows.every(row => row.depth === 0)).toBe(true);
  expect((await commands.window("fixture-db", { group: "status" }, 0, 20, "foreground", "ready")).total).toBe(1);
  const filter = { kind: "condition" as const, column: "date", op: "between", value: { start: "2026-12-01T00:00:00+00:00", end: "2026-12-03T23:59:59+00:00" } };
  expect((await commands.window("fixture-db", { filter }, 0, 20)).total).toBe(2);
  expect((await commands.window("fixture-db", { filter, nested: true }, 0, 20)).rows[1].depth).toBe(1);
  expect((await commands.rollupFields("fixture-db", "relation")).fields).toContainEqual({ id: "$property:Score", name: "Score", type: "number", of: "source" });
  expect((await commands.rollupFields("fixture-db", "$subitems")).fields).toContainEqual(expect.objectContaining({ id: "done", of: "database" }));
  expect((await commands.formulaCheck("fixture-db", "{Title}")).blocks).toEqual({ t: "field", name: "Title" });
  expect(await commands.formulaCheck("fixture-db", "1 +")).toMatchObject({ ok: false, blocks: null, error: { message: expect.any(String), from: expect.any(Number), to: expect.any(Number) } });
  expect((await commands.apply("fixture-db", open.revision, [{ type: "setCell", rowId: "child", columnId: "title", value: "Updated" }])).rows[0].cells.title).toBe("Updated");
});

it("uses host-shaped values and inclusive local relative ranges in the specimen", async () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date("2026-12-02T12:00:00Z"));
    const commands = databaseCommands("workspace", databaseActionRunner(createDatabaseSpecimen()) as DatabaseActionRun);
    const open = await commands.open("specimen");
    expect(open.schema.columns.find(column => column.id === "ambiguous")).not.toHaveProperty("resultType");
    expect((await commands.rollupFields("specimen", "relation")).fields).toContainEqual(expect.objectContaining({ id: "$property:Score" }));
    const window = (value: string) => commands.window("specimen", { filter: { kind: "condition", column: "date", op: "relative", value }, utcOffsetMinutes: 0 }, 0, 200);
    const today = await window("today"), next = await window("nextDays:1"), past = await window("pastDays:1");
    expect(next.rows.map(row => row.id)).toEqual(today.rows.map(row => row.id));
    expect(past.rows.map(row => row.id)).toEqual(today.rows.map(row => row.id));
    expect((await window("nextDays:0")).total).toBe(0);
    expect((await window("nextDays:2")).total).toBeGreaterThan(today.total);
    expect((await window("nextDays:2")).rows.every(row => ["2026-12-02", "2026-12-03"].includes(String(row.cells.date)))).toBe(true);
    expect((await window("pastDays:2")).rows.every(row => ["2026-12-01", "2026-12-02"].includes(String(row.cells.date)))).toBe(true);
  } finally { vi.useRealTimers(); }
});

it("reproduces the host fixtures when the specimen starts with the same data", async () => {
  const commands = databaseCommands("workspace", databaseActionRunner(createDatabaseSpecimen(true)) as DatabaseActionRun);
  expect(await commands.open("fixture-db")).toEqual(fixture.open);
  const canonical = <T extends { resolvedRefs: unknown[] }>(window: T) => ({ ...window, resolvedRefs: [...window.resolvedRefs].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))) });
  const check = async (view: Parameters<typeof commands.window>[1], expected: typeof fixture.table, group?: string) => {
    expect(canonical(await commands.window("fixture-db", view, 0, 20, "foreground", group))).toEqual(canonical(expected));
  };
  await check({ group: "status" }, fixture.table);
  await check({ nested: true }, fixture.list);
  await check({}, fixture.gallery);
  await check({ group: "status" }, fixture.board, "ready");
  const filter = { kind: "condition" as const, column: "date", op: "between", value: { start: "2026-12-01T00:00:00+00:00", end: "2026-12-03T23:59:59+00:00" } };
  await check({ filter }, fixture.calendar);
  await check({ filter, nested: true }, fixture.timeline);
  expect(await commands.rollupFields("fixture-db", "$subitems")).toEqual(fixture.fields);
  expect(await commands.rollupFields("fixture-db", "relation")).toEqual(fixture.sourceFields);
  expect(await commands.formulaCheck("fixture-db", "{Title}")).toEqual(fixture.check);
  expect(await commands.formulaCheck("fixture-db", "1 +")).toEqual(fixture.invalidCheck);
  expect(await commands.apply("fixture-db", fixture.open.revision, [{ type: "setCell", rowId: "child", columnId: "title", value: "Updated" }])).toEqual(fixture.apply);
});


it("bounds host relation previews and omits hidden refs", () => {
  const row = fixture.paging.rows[0];
  expect(row.cells.relation!.more).toBe(4);
  expect(row.cells.relation!.refs).toHaveLength(8);
  expect(fixture.paging.resolvedRefs.some(ref => ref.id === "ref-8")).toBe(false);
  expect(fixture.hidden.rows[0].cells).not.toHaveProperty("relation");
  expect(fixture.hidden.rows[0].cells).not.toHaveProperty("$subitems");
});


it("reads a cell page with labels through the host command surface", async () => {
  const invoke = vi.fn(async () => fixture.cellRefs) as Invoke;
  const page = await databaseCommands("workspace", databaseActionRunner(invoke) as DatabaseActionRun).cellRefs("fixture-db", "parent", "relation", 8, 3);
  expect(page.total).toBe(12);
  expect(page.refs.map(ref => ref.id)).toEqual(["ref-8", "ref-9", "ref-10"]);
  expect(page.resolvedRefs.map(ref => ref.id).sort()).toEqual(page.refs.map(ref => ref.id).sort());
  expect(invoke).toHaveBeenCalledWith("store_database_cell_refs", { databaseId: "fixture-db", rowId: "parent", columnId: "relation", offset: 8, limit: 3 }, "workspace");
});
