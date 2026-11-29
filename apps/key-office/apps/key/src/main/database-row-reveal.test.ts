import { expect, it, vi } from "vitest";
import { databaseRowReveal } from "./database-row-reveal";

it("validates row anchors and makes repeated opens observable", () => {
  const token = vi.fn().mockReturnValueOnce("first").mockReturnValueOnce("second");
  const table = { kind: "database", properties: { table: true } };
  expect(databaseRowReveal(table, "row:r", token)).toEqual({ rowId: "r", token: "first" });
  expect(databaseRowReveal(table, "row:r", token)).toEqual({ rowId: "r", token: "second" });
  expect(databaseRowReveal(table, "row:", token)).toBeUndefined();
  expect(databaseRowReveal(table, "heading:r", token)).toBeUndefined();
  expect(databaseRowReveal({ kind: "database", properties: {} }, "row:r", token)).toBeUndefined();
});
