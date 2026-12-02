import { expect, it } from "vitest";
import { relationItems, relationMore } from "../ui/database-relation-model";
import { displayCell } from "../ui/database-cell-model";
it("reads stored arrays and bounded window cells", () => {
  const refs = [{ kind: "source", id: "a" }];
  expect(relationItems(refs)).toEqual(refs);
  expect(relationItems({ refs, more: 12 })).toEqual(refs);
  expect(relationMore({ refs, more: 12 })).toBe(12);
  expect(displayCell({ id: "links", name: "Links", type: "relation", config: {} }, { id: "r", rank: "A", subject: null, cells: { links: { refs, more: 12 } }, revision: 1, createdAt: 0, updatedAt: 0 })).toBe("a, +12 more");
});
