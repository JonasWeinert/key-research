import { expect, it } from "vitest";
import { boardCellValue, boardGroups } from "./database-board-model";
it("uses configured select order and keeps empty options and host counts", () => {
  const column = { id: "s", name: "Status", type: "select", config: { options: [{ id: "a", name: "A" }, { id: "b", name: "B" }] } };
  const groups = boardGroups(column, [{ key: "b", value: { id: "b", name: "B" }, count: 5 }, { key: "", value: null, count: 2 }]);
  expect(groups.map(({ key, count }) => [key, count])).toEqual([["a", 0], ["b", 5], ["", 2]]);
  expect(boardCellValue(column, groups[1])).toBe("b");
  expect(boardCellValue(column, groups[2])).toBeNull();
});
it("maps checkbox and relation group values without parsing reference ids", () => {
  const checkbox = { id: "c", name: "Done", type: "checkbox", config: {} };
  expect(boardGroups(checkbox, []).map(group => boardCellValue(checkbox, group))).toEqual([false, true]);
  const relation = { id: "r", name: "Related", type: "relation", config: {} };
  const ref = { kind: "record", id: "with:colon", anchor: "row:a" };
  expect(boardCellValue(relation, boardGroups(relation, [{ key: "record:with:colon", value: ref, count: 1 }])[0])).toEqual([ref]);
});
