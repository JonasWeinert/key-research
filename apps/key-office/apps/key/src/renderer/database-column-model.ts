import type { DatabaseColumn } from "./database-client";
import type { ColumnSetting, DatabaseViewState } from "./database-view-model";
import { cellOptions, type CellOption } from "./database-cell-model";

export const DATABASE_COLUMN_TYPES = ["text", "number", "date", "checkbox", "select", "multiSelect", "url", "relation", "lookup", "createdAt", "updatedAt"] as const;
export const OPTION_COLORS = ["gray", "red", "orange", "yellow", "green", "blue", "purple", "pink"] as const;
export function newColumn(id: string): DatabaseColumn { return { id, name: "", type: "text", config: {} }; }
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
  return { layout: "table", columns, sorts, group: typeof view?.group === "string" ? view.group : undefined };
}
export function withColumnSettings(view: Record<string, unknown>, columns: ColumnSetting[]): Record<string, unknown> {
  return { ...view, columns };
}
