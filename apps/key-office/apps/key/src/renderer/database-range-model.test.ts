import { expect, it } from "vitest";
import { rangeLayout } from "./database-range-model";
it("maps group headers and rows without creating a slot per row", () => {
  const groups = [{ value: "A", offset: 0, count: 2 }, { value: "B", offset: 2, count: 3 }, { value: "C", offset: 5, count: 49_995 }];
  const layout = rangeLayout(groups);
  expect(layout.slotAt(0)).toEqual({ kind: "group", group: groups[0] });
  expect(layout.slotAt(1)).toEqual({ kind: "row", index: 0 });
  expect(layout.slotAt(3)).toEqual({ kind: "group", group: groups[1] });
  expect(layout.slotAt(6)).toEqual({ kind: "row", index: 4 });
  expect(layout.slotAt(7)).toEqual({ kind: "group", group: groups[2] });
  expect(layout.slotFor(49_999)).toBe(50_002);
  expect(layout.slotAt(50_002)).toEqual({ kind: "row", index: 49_999 });
});

it("compresses collapsed spans and preserves host row positions", async () => {
  const { rangeGroupKey, rangeLayout } = await import("./database-range-model");
  const groups = [{ value: "A", offset: 0, count: 20_000 }, { value: "B", offset: 20_000, count: 2 }, { value: "C", offset: 20_002, count: 29_998 }];
  const layout = rangeLayout(groups, new Set([rangeGroupKey("A"), rangeGroupKey("C")]));
  expect(layout.count).toBe(5);
  expect([0, 1, 2, 3, 4].map(layout.slotAt)).toEqual([{ kind: "group", group: groups[0] }, { kind: "group", group: groups[1] }, { kind: "row", index: 20_000 }, { kind: "row", index: 20_001 }, { kind: "group", group: groups[2] }]);
  expect(layout.slotFor(1)).toBe(0);
  expect(layout.slotFor(20_001)).toBe(3);
  expect(layout.slotFor(49_999)).toBe(4);
  expect(rangeGroupKey({ id: "option", name: "Before" })).toBe(rangeGroupKey({ id: "option", name: "After" }));
});

it("keeps relation groups with the same id independent across kinds and anchors", async () => {
  const { rangeGroupKey, rangeLayout } = await import("./database-range-model");
  const groups = [
    { value: { kind: "record", id: "db", anchor: "row:a" }, offset: 0, count: 1 },
    { value: { kind: "record", id: "db", anchor: "row:b" }, offset: 1, count: 1 },
    { value: { kind: "source", id: "db" }, offset: 2, count: 1 },
  ];
  const keys = groups.map(group => rangeGroupKey(group.value));
  expect(new Set(keys).size).toBe(3);
  const layout = rangeLayout(groups, new Set([keys[0]]));
  expect(layout.count).toBe(5);
  expect(layout.slotFor(0)).toBe(0);
  expect(layout.slotFor(1)).toBe(2);
  expect(layout.slotFor(2)).toBe(4);
});
