import type { DatabaseColumn, DatabaseRef } from "./database-client";
import { cellOptions } from "./database-cell-model";

export interface BoardGroup { key: string; label: string; value: unknown; count: number }
/** Groups are supplied by the host. Select options and checkbox values also get empty columns. */
export function boardGroups(column: DatabaseColumn, groups: { key: string; value: unknown; count: number }[]): BoardGroup[] {
  const byKey = new Map(groups.map(group => [group.key, group]));
  const known: BoardGroup[] = column.type === "select" ? cellOptions(column).map(option => ({ key: option.id, label: option.name, value: option.id, count: byKey.get(option.id)?.count ?? 0 })) : column.type === "checkbox" ? [false, true].map(value => ({ key: String(value), label: value ? "Checked" : "Unchecked", value, count: byKey.get(String(value))?.count ?? 0 })) : [];
  const seen = new Set(known.map(group => group.key));
  for (const group of groups) {
    if (seen.has(group.key)) continue;
    const object = group.value && typeof group.value === "object" ? group.value as { title?: unknown; name?: unknown; id?: unknown } : undefined;
    known.push({ ...group, label: group.key === "" ? "No value" : String(object?.title ?? object?.name ?? object?.id ?? group.value ?? group.key) });
    seen.add(group.key);
  }
  return known;
}
/** The host's group value is the cell value for relations; avoid decoding ids from keys. */
export function boardCellValue(column: DatabaseColumn, group: BoardGroup): unknown {
  if (!group.key) return column.type === "relation" ? [] : null;
  if (column.type === "select") return group.key;
  if (column.type === "checkbox") return group.key === "true";
  if (column.type === "relation") {
    const value = group.value as DatabaseRef | DatabaseRef[];
    return Array.isArray(value) ? value : [value];
  }
  throw Error("Unsupported board grouping column");
}
