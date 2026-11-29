import { expect, it, vi } from "vitest";
import { routeDatabaseHistory } from "./database-edit-menu";

it("routes only table records to database history and keeps native editor history elsewhere", () => {
  const database = vi.fn(), native = vi.fn();
  routeDatabaseHistory({ section: "record", record: { kind: "database", properties: { table: true } } }, true, database, native);
  routeDatabaseHistory({ section: "record", record: { kind: "database", properties: {} } }, false, database, native);
  routeDatabaseHistory({ section: "document" }, true, database, native);
  expect(database.mock.calls).toEqual([[true]]);
  expect(native.mock.calls).toEqual([[false], [true]]);
});
