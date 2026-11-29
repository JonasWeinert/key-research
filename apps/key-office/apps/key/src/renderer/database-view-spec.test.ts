import { expect, it } from "vitest";
import { applyViewPatch, groupLabel, viewSpec } from "./database-view-spec";
it("translates saved view controls to host specs without evaluating rows", () => {
  const view = { id: "all", filter: { kind: "condition", column: "n", op: "greater", value: 3 }, sorts: [], group: null, columns: [] };
  const next = applyViewPatch(view, { sorts: [{ field: "n", descending: true }], group: "n" });
  expect(viewSpec(next, "search")).toEqual({ filter: view.filter, sorts: [{ column: "n", descending: true }], group: "n", search: "search" });
  expect(groupLabel({ id: "a", name: "Ready" })).toBe("Ready");
  expect(groupLabel(null)).toBe("Empty");
});
