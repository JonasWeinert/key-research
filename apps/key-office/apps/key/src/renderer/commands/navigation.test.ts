import { expect, it } from "vitest";
import { boundedIndex, adapterAt, registerNavigation } from "./navigation";
import { moveSelection } from "../list-selection";
import { treeCommand } from "../tree-keys";
it("moves and extends real list selections within both ends", () => {
  expect(boundedIndex(2, 30, 5)).toBe(4); expect(boundedIndex(2, -30, 5)).toBe(0); expect(boundedIndex(0, 1, 0)).toBe(-1);
  const next = moveSelection({ focus: "b", selected: new Set() }, ["a", "b", "c"], -2, false);
  expect(next.focus).toBe("a"); expect(moveSelection(next, ["a", "b", "c"], 2, true).selected).toEqual(new Set(["a", "b", "c"]));
});
it("finds the nearest registered adapter and safely disposes nested roots", () => {
  const outer = { parentElement: null } as unknown as HTMLElement;
  const inner = { parentElement: outer } as unknown as HTMLElement;
  const outerAdapter = { perform: () => true }, innerAdapter = { perform: () => false };
  const off = registerNavigation(outer, outerAdapter), offInner = registerNavigation(inner, innerAdapter);
  expect(adapterAt(inner)?.adapter).toBe(innerAdapter); offInner(); expect(adapterAt(inner)?.adapter).toBe(outerAdapter);
  off(); expect(adapterAt(inner)).toBeUndefined();
});
it("uses the tree's actual open/rename distinction", () => {
  expect(treeCommand({ key: "Enter", metaKey: true, ctrlKey: false, altKey: false, shiftKey: false })).toMatchObject({ type: "open" });
  expect(treeCommand({ key: "Enter", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false })).toEqual({ type: "rename" });
});
