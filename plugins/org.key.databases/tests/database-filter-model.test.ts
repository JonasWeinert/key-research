import { expect, it } from "vitest";
import { filterChips, filterChipLabel, replaceFilterAtPath } from "../ui/database-filter-model";
import type { DatabaseFilter } from "../../../apps/key-office/apps/key/src/renderer/database-client";

it("edits and removes conditions without losing nested group semantics", () => {
  const a: DatabaseFilter = { kind: "condition", column: "a", op: "is", value: 1 };
  const b: DatabaseFilter = { kind: "condition", column: "b", op: "contains", value: "x" };
  const filter: DatabaseFilter = { kind: "all", filters: [a, { kind: "not", filter: { kind: "any", filters: [b, a] } }] };
  const chips = filterChips(filter);
  expect(chips[1]).toMatchObject({ path: [1, "not", 0], context: ["All", "Not", "Any"] });
  const updated = replaceFilterAtPath(filter, chips[1].path, { ...b, value: "new" });
  expect(filterChips(updated)[1].condition.value).toBe("new");
  expect(replaceFilterAtPath(filter, [1, "not", 0], null)).toEqual({ kind: "all", filters: [a, { kind: "not", filter: { kind: "any", filters: [a] } }] });
  expect(replaceFilterAtPath(filter, [0], null)).toEqual({ kind: "all", filters: [{ kind: "not", filter: { kind: "any", filters: [b, a] } }] });
  expect(replaceFilterAtPath({ kind: "not", filter: a }, ["not"], null)).toBeNull();
});

it("labels select values and empty operators for a person", () => {
  const columns = [{ id: "s", name: "Status", type: "select", config: { options: [{ id: "a", name: "Ready" }] } }];
  const [chip] = filterChips({ kind: "condition", column: "s", op: "is", value: "a" });
  expect(filterChipLabel(chip, columns)).toBe("Status is Ready");
  expect(filterChipLabel({ ...chip, condition: { ...chip.condition, op: "empty", value: null } }, columns)).toBe("Status is empty");
});

it("labels relative date filters without exposing their wire encoding", () => {
  const columns = [{ id: "d", name: "Due", type: "date", config: {} }];
  const [chip] = filterChips({ kind: "condition", column: "d", op: "relative", value: "pastDays:7" });
  expect(filterChipLabel(chip, columns)).toBe("Due is in the past 7 days");
});
