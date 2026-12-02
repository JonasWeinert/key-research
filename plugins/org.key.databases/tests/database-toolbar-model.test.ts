import { expect, it } from "vitest";
import { filterConditionCount } from "../ui/database-toolbar-model";

it("counts conditions through nested and negated filters", () => {
  expect(filterConditionCount(null)).toBe(0);
  expect(filterConditionCount({ kind: "all", filters: [
    { kind: "condition", column: "a", op: "is", value: 1 },
    { kind: "not", filter: { kind: "any", filters: [
      { kind: "condition", column: "b", op: "empty", value: null },
      { kind: "condition", column: "c", op: "is", value: true },
    ] } },
  ] })).toBe(3);
});
