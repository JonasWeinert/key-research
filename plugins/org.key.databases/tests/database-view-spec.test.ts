import { expect, it, vi } from "vitest";
import { applyViewPatch, groupLabel, setRowCollapsed, viewSpec } from "../ui/database-view-spec";
it("translates saved view controls to host specs without evaluating rows", () => {
  const view = { id: "all", filter: { kind: "condition", column: "n", op: "greater", value: 3 }, sorts: [], group: null, columns: [] };
  const next = applyViewPatch(view, { sorts: [{ field: "n", descending: true }], group: "n" });
  expect(viewSpec(next, "search")).toEqual({ filter: view.filter, sorts: [{ column: "n", descending: true }], group: "n", search: "search", utcOffsetMinutes: -new Date().getTimezoneOffset() });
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

it("sends the local offset for relative filters and date grouping", () => {
  const offset = vi.spyOn(Date.prototype, "getTimezoneOffset").mockReturnValue(-120);
  try {
    const filter = { kind: "condition", column: "date", op: "relative", value: "today" };
    expect(viewSpec({ filter, group: "date" }, "")).toMatchObject({ filter, group: "date", utcOffsetMinutes: 120 });
  } finally { offset.mockRestore(); }
});

it("sends hidden columns as projection hints", () => {
  expect(viewSpec({ columns: [{ id: "relation", hidden: true }, { id: "$subitems", hidden: true }, { id: "title" }] }, "").hiddenColumns).toEqual(["relation", "$subitems"]);
});

it("keeps properties needed by the active layout despite table-column settings", () => {
  const columns = [{ id: "links", hidden: true }, { id: "start", hidden: true }, { id: "end", hidden: true }];
  expect(viewSpec({ layout: "board", columns, options: { board: { properties: ["links"] } } }, "").hiddenColumns).toEqual(["start", "end"]);
  expect(viewSpec({ layout: "calendar", columns, options: { calendar: { dateColumn: "start" } } }, "").hiddenColumns).toEqual(["links", "end"]);
  expect(viewSpec({ layout: "timeline", columns, options: { timeline: { startColumn: "start", endColumn: "end", properties: ["links"] } } }, "")).not.toHaveProperty("hiddenColumns");
});
