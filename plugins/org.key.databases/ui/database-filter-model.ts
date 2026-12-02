import { cellOptions, dateParts, formatDatabaseDate } from "./database-cell-model";
import type { DatabaseColumn, DatabaseFilter } from "../../../apps/key-office/apps/key/src/renderer/database-client";

type Condition = Extract<DatabaseFilter, { kind: "condition" }>;
type FilterPath = (number | "not")[];
export interface FilterChip { path: FilterPath; condition: Condition; context: string[] }

/** A chip points into the saved tree, preserving the surrounding group semantics. */
export function filterChips(filter: DatabaseFilter | null, path: FilterPath = [], context: string[] = []): FilterChip[] {
  if (!filter) return [];
  if (filter.kind === "condition") return [{ path, condition: filter, context }];
  if (filter.kind === "not") return filterChips(filter.filter, [...path, "not"], [...context, "Not"]);
  if (!Array.isArray(filter.filters)) return [];
  return filter.filters.flatMap((child, index) => filterChips(child, [...path, index], [...context, filter.kind === "any" ? "Any" : "All"]));
}

/** Replace or remove one condition, pruning groups made empty by a removal. */
export function replaceFilterAtPath(filter: DatabaseFilter | null, path: FilterPath, replacement: DatabaseFilter | null): DatabaseFilter | null {
  if (!filter) return null;
  if (!path.length) return replacement;
  const [head, ...tail] = path;
  if (head === "not" && filter.kind === "not") {
    const child = replaceFilterAtPath(filter.filter, tail, replacement);
    return child ? { ...filter, filter: child } : null;
  }
  if (typeof head === "number" && (filter.kind === "all" || filter.kind === "any") && head >= 0 && head < filter.filters.length) {
    const child = replaceFilterAtPath(filter.filters[head], tail, replacement);
    const filters = filter.filters.flatMap((item, index) => index === head ? (child ? [child] : []) : [item]);
    return filters.length ? { ...filter, filters } : null;
  }
  return filter;
}

const LABELS: Record<string, string> = { is: "is", isNot: "is not", empty: "is empty", notEmpty: "is not empty", contains: "contains", greater: "is greater than", less: "is less than", onOrAfter: "is on or after", onOrBefore: "is on or before", between: "is between", relative: "is in" };
export function filterChipLabel(chip: FilterChip, columns: DatabaseColumn[]): string {
  const { condition } = chip;
  const column = columns.find(item => item.id === condition.column);
  const name = column?.name ?? "Missing column";
  const op = LABELS[condition.op] ?? condition.op;
  if (["empty", "notEmpty"].includes(condition.op)) return `${name} ${op}`;
  const value = condition.value;
  if (condition.op === "relative" && typeof value === "string") {
    const [kind, count] = value.split(":");
    const relative: Record<string, string> = { today: "today", thisWeek: "this week", thisMonth: "this month", nextDays: `the next ${count} days`, pastDays: `the past ${count} days` };
    return `${name} ${op} ${relative[kind] ?? value}`;
  }
  if (column?.type === "date" && value && typeof value === "object" && !Array.isArray(value)) {
    const parts = dateParts(value);
    return `${name} ${op} ${formatDatabaseDate(parts.start)}${parts.end ? ` – ${formatDatabaseDate(parts.end)}` : ""}`;
  }
  const optionLabels = new Map(column ? cellOptions(column).map(option => [option.id, option.name]) : []);
  const label = (item: unknown): string => {
    if (typeof item === "boolean") return item ? "Checked" : "Unchecked";
    if (typeof item === "string") return column?.type === "date" ? formatDatabaseDate(item) : optionLabels.get(item) ?? item;
    if (item && typeof item === "object" && "id" in item) return String((item as { id: unknown }).id);
    return item == null ? "Empty" : String(item);
  };
  return `${name} ${op} ${Array.isArray(value) ? value.map(label).join(", ") : label(value)}`;
}
