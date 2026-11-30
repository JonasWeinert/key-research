import { expect, it } from "vitest";
import { applyViewPatch, groupLabel, setRowCollapsed, viewSpec } from "./database-view-spec";
it("translates saved view controls to host specs without evaluating rows", () => {
  const view = { id: "all", filter: { kind: "condition", column: "n", op: "greater", value: 3 }, sorts: [], group: null, columns: [] };
  const next = applyViewPatch(view, { sorts: [{ field: "n", descending: true }], group: "n" });
  expect(viewSpec(next, "search")).toEqual({ filter: view.filter, sorts: [{ column: "n", descending: true }], group: "n", search: "search" });
  expect(groupLabel({ id: "a", name: "Ready" })).toBe("Ready");
  expect(groupLabel(null)).toBe("Empty");
});

it("labels relation groups using the exact resolved reference", () => {
  const refs = [
    { kind: "record", id: "db", anchor: "row:a", title: "Tasks", anchorLabel: "First", exists: true },
    { kind: "record", id: "db", anchor: "row:b", title: "Tasks", anchorLabel: "Second", exists: true },
  ];
  expect(groupLabel({ kind: "record", id: "db", anchor: "row:b" }, refs)).toBe("Tasks · Second");
  expect(groupLabel({ kind: "record", id: "missing" }, refs)).toBe("missing");
});

it("sends nested disclosure state to the host without deriving row order", () => {
  const view = { id: "v", nested: true, collapsedRows: ["a", "b"] };
  expect(viewSpec(view, "")).toMatchObject({ nested: true, collapsedRows: ["a", "b"] });
  expect(setRowCollapsed(view, "a", false)).toEqual({ ...view, collapsedRows: ["b"] });
  expect(setRowCollapsed(view, "c", true)).toEqual({ ...view, collapsedRows: ["a", "b", "c"] });
  expect(view.collapsedRows).toEqual(["a", "b"]);
  expect(viewSpec({ nested: false, collapsedRows: ["a"] }, "")).not.toHaveProperty("nested");
});
