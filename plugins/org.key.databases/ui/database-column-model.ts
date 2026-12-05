import type { DatabaseColumn } from "../../../apps/key-office/apps/key/src/renderer/database-client";
import type { ColumnSetting, DatabaseViewState } from "../../../apps/key-office/apps/key/src/renderer/database-view-model";
import { cellOptions, type CellOption } from "./database-cell-model";

export const DATABASE_COLUMN_TYPES = ["text", "number", "date", "checkbox", "select", "multiSelect", "url", "relation", "lookup", "createdAt", "updatedAt", "formula", "rollup"] as const;
export const OPTION_COLORS = ["gray", "red", "orange", "yellow", "green", "blue", "purple", "pink"] as const;
export function optionsOf(column: DatabaseColumn): CellOption[] { return cellOptions(column); }
export function withOptions(column: DatabaseColumn, options: CellOption[]): DatabaseColumn {
  const config = column.config && typeof column.config === "object" && !Array.isArray(column.config) ? column.config as Record<string, unknown> : {};
  return { ...column, config: { ...config, options } };
}
export function moveOption(options: CellOption[], index: number, delta: number): CellOption[] {
  const to = index + delta;
  if (index < 0 || index >= options.length || to < 0 || to >= options.length) return options;
  const next = [...options];
  [next[index], next[to]] = [next[to], next[index]];
  return next;
}
/** View configuration is persisted in the schema; it contains no renderer-side row data. */
export function columnViewState(view: Record<string, unknown> | undefined): DatabaseViewState {
  const columns = Array.isArray(view?.columns) ? view.columns.filter((entry): entry is ColumnSetting =>
    !!entry && typeof entry === "object" && typeof entry.id === "string") : [];
  const sorts = Array.isArray(view?.sorts) ? view.sorts.filter((entry): entry is { column: string; descending?: boolean } =>
    !!entry && typeof entry === "object" && typeof entry.column === "string")
    .map(entry => ({ field: entry.column, descending: !!entry.descending })) : [];
  return { layout: view?.layout === "list" ? "list" : view?.layout === "gallery" ? "grid" : "table", columns, sorts, group: typeof view?.group === "string" ? view.group : undefined };
}
export const COLUMN_TYPE_LABELS: Record<string, string> = {
  title: "Title", text: "Text", number: "Number", date: "Date", checkbox: "Checkbox", select: "Select",
  multiSelect: "Multiple select", url: "URL", relation: "Relation", lookup: "Lookup", createdAt: "Created time", updatedAt: "Updated time", formula: "Formula", rollup: "Rollup",
  pluginField: "Plugin field",
};
export function columnTypeIcon(type: string): import("../../../apps/key-office/apps/key/src/renderer/icons").IconName {
  if (type === "number") return "hash";
  if (["date", "createdAt", "updatedAt"].includes(type)) return "clock";
  if (type === "checkbox") return "check";
  if (["select", "multiSelect"].includes(type)) return "list";
  if (type === "url") return "link";
  if (type === "relation") return "relations";
  if (type === "lookup") return "search";
  if (type === "formula") return "function";
  if (type === "rollup") return "relations";
  if (type === "pluginField") return "puzzle";
  return "text";
}
export function columnOfType(id: string, type: string): DatabaseColumn {
  return { id, name: COLUMN_TYPE_LABELS[type] ?? "Column", type, config: type === "lookup" ? { field: "title" } : {} };
}

/** Remove conditions referencing a column; an empty group has no condition. */
function withoutColumnFilter(filter: import("../../../apps/key-office/apps/key/src/renderer/database-client").DatabaseFilter | null, columnId: string): import("../../../apps/key-office/apps/key/src/renderer/database-client").DatabaseFilter | null {
  if (!filter) return null;
  if (filter.kind === "condition") return filter.column === columnId ? null : filter;
  if (filter.kind === "not") {
    const child = withoutColumnFilter(filter.filter, columnId);
    return child ? { ...filter, filter: child } : null;
  }
  if ((filter.kind !== "all" && filter.kind !== "any") || !Array.isArray(filter.filters)) return filter;
  const filters = filter.filters.map(child => withoutColumnFilter(child, columnId)).filter((child): child is import("../../../apps/key-office/apps/key/src/renderer/database-client").DatabaseFilter => child !== null);
  return filters.length ? { ...filter, filters } : null;
}

/** Keep saved views usable after deleting a column or changing its filter value type. */
export function removeColumnFromView(view: Record<string, unknown>, columnId: string, deleting: boolean): Record<string, unknown> {
  const filter = withoutColumnFilter((view.filter ?? null) as import("../../../apps/key-office/apps/key/src/renderer/database-client").DatabaseFilter | null, columnId);
  return {
    ...view,
    filter,
    ...(deleting ? {
      columns: Array.isArray(view.columns) ? view.columns.filter(item => item?.id !== columnId) : view.columns,
      sorts: Array.isArray(view.sorts) ? view.sorts.filter(item => item?.column !== columnId) : view.sorts,
      group: view.group === columnId ? null : view.group,
    } : {}),
  };
}

/** Add an option and set the cell in one host transaction. */
export async function createDatabaseOption(client: import("../../../apps/key-office/apps/key/src/renderer/database-client").DatabaseClient, column: DatabaseColumn, rowId: string, name: string, selected: string[]): Promise<string> {
  const current = client.schema?.columns.find(item => item.id === column.id) ?? column;
  const options = optionsOf(current);
  const existing = options.find(option => option.name.toLocaleLowerCase() === name.trim().toLocaleLowerCase());
  const id = existing?.id ?? `o_${crypto.randomUUID()}`;
  const value = current.type === "multiSelect" ? [...new Set([...selected, id])] : id;
  const ops: import("../../../apps/key-office/apps/key/src/renderer/database-client").DatabaseOp[] = [];
  if (!existing) ops.push({ type: "updateColumn", column: withOptions(current, [...options, { id, name: name.trim(), color: "gray" }]) });
  ops.push({ type: "setCell", rowId, columnId: current.id, value });
  await client.apply(ops);
  return id;
}
