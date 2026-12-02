import type { DatabaseColumn } from "../../../apps/key-office/apps/key/src/renderer/database-client";

export const ROLLUP_FUNCTIONS = ["count", "countValues", "sum", "average", "min", "max", "earliest", "latest", "percentChecked"] as const;
export type RollupFunction = typeof ROLLUP_FUNCTIONS[number];
interface RollupConfig { relation: string; field: string | null; fn: RollupFunction }
export function rollupConfig(column: DatabaseColumn): RollupConfig {
  const value = column.config && typeof column.config === "object" ? column.config as Record<string, unknown> : {};
  return { relation: typeof value.relation === "string" ? value.relation : "$subitems", field: typeof value.field === "string" ? value.field : null, fn: ROLLUP_FUNCTIONS.find(fn => fn === value.fn) ?? "count" };
}
