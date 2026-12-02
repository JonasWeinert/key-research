import { describe, expect, it } from "vitest";
import { moveTarget } from "./animation-move";
import { readAnimations } from "./util";

describe("Move Earlier / Move Later", () => {
  const list = readAnimations([{ shape: 5, effect: "fade" }, { shape: 7, effect: "fly" }, { shape: 9, effect: "zoom" }]);
  it("moves the selected object's animation one place", () => {
    expect(moveTarget(list, [7], -1)).toEqual({ index: 1, to: 0 });
    expect(moveTarget(list, [7], 1)).toEqual({ index: 1, to: 2 });
  });
  it("stays put at the ends and without an animated selection", () => {
    expect(moveTarget(list, [5], -1)).toBeNull();
    expect(moveTarget(list, [9], 1)).toBeNull();
    expect(moveTarget(list, [42], 1)).toBeNull();
  });
});

describe("Merge Cells", () => {
  it("merges the selected range, in either direction", async () => {
    const { mergeParams } = await import("./table-cells");
    expect(mergeParams([260, [0, 0], [1, 1]])).toEqual({ id: 260, from: [0, 0], to: [1, 1] });
    expect(mergeParams([260, [2, 1], [0, 0]])).toEqual({ id: 260, from: [0, 0], to: [2, 1] });
    expect(mergeParams([260, [1, 1], [1, 1]])).toBeNull();
    expect(mergeParams(null)).toBeNull();
  });
});
