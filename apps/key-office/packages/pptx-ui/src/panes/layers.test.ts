import { describe, expect, it } from "vitest";
import { displayName, dropIndex, layerRows, lockedIn, type ShapeSummary } from "./layers";

const shapes: ShapeSummary[] = [
  { id: 1, name: "Title 1", kind: "placeholder", placeholder: "title" },
  { id: 2, name: "Group 2", kind: "group", children: [{ id: 21, name: "", kind: "shape", preset: "ellipse" }, { id: 22, name: "Box", kind: "shape", hidden: true }] },
  { id: 3, name: "Picture 3", kind: "picture", hidden: true },
];

describe("selection pane rows", () => {
  it("lists front-most first with members under their group", () => {
    const rows = layerRows(shapes, new Set(), new Set([22]));
    expect(rows.map((r) => [r.id, r.depth, r.index, r.parent, r.hidden, r.locked])).toEqual([
      [3, 0, 2, null, true, false],
      [2, 0, 1, null, false, false],
      [22, 1, 1, 2, true, true],
      [21, 1, 0, 2, false, false],
      [1, 0, 0, null, false, false],
    ]);
    expect(layerRows(shapes, new Set([2]), new Set()).map((r) => r.id)).toEqual([3, 2, 1]);
    expect(rows.find((r) => r.id === 21)!.name).toBe("Ellipse 21");
    expect(displayName({ id: 9, name: "", kind: "textBox" })).toBe("TextBox 9");
  });
  it("finds the index a drop gives among siblings", () => {
    const rows = layerRows(shapes, new Set(), new Set());
    expect(dropIndex(rows, 1, 3, true)).toBe(2); // the back one to the front
    expect(dropIndex(rows, 3, 1, false)).toBe(0); // the front one to the back
    expect(dropIndex(rows, 3, 2, true)).toBeNull(); // already there
    expect(dropIndex(rows, 21, 22, true)).toBe(1);
    expect(dropIndex(rows, 21, 1, true)).toBeNull(); // another parent
  });
  it("collects locks from a shape model", () => {
    expect([...lockedIn({ id: 2, locked: false, kind: { type: "group", children: [{ id: 21, locked: true, kind: { type: "shape" } }] } })]).toEqual([21]);
  });
});
