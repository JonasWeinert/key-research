import type { DatabaseFilter } from "../../../apps/key-office/apps/key/src/renderer/database-client";

/** Count conditions, including those inside nested and negated groups. */
export function filterConditionCount(filter: DatabaseFilter | null | undefined): number {
  if (!filter) return 0;
  if (filter.kind === "condition") return 1;
  if (filter.kind === "not") return filterConditionCount(filter.filter);
  return filter.filters.reduce((count, child) => count + filterConditionCount(child), 0);
}
