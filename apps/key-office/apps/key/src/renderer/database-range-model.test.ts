import { expect, it } from "vitest";
import { rangeSlot, slotForRow } from "./database-range-model";
it("maps group headers and rows without creating a slot per row", () => {
  const groups = [{ value: "A", offset: 0, count: 2 }, { value: "B", offset: 2, count: 3 }, { value: "C", offset: 5, count: 49_995 }];
  expect(rangeSlot(0, groups)).toEqual({ kind: "group", group: groups[0] });
  expect(rangeSlot(1, groups)).toEqual({ kind: "row", index: 0 });
  expect(rangeSlot(3, groups)).toEqual({ kind: "group", group: groups[1] });
  expect(rangeSlot(6, groups)).toEqual({ kind: "row", index: 4 });
  expect(rangeSlot(7, groups)).toEqual({ kind: "group", group: groups[2] });
  expect(slotForRow(49_999, groups)).toBe(50_002);
  expect(rangeSlot(50_002, groups)).toEqual({ kind: "row", index: 49_999 });
});
