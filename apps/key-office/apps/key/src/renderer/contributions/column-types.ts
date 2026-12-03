// The `columnTypes` contribution point (key-plugin-api `ColumnType`, plugins.md §2.6): a
// plugin's own kind of database column. The store keeps such a column as kind `plugin`, its
// cells as JSON of the declared shape (`value`), sorted, filtered and grouped on `sortPath`
// (crates/key-store databases/column_types.rs). The shell owns the point; the databases package
// lists the types in its column type menu and draws a cell with the binding, and the sandboxed
// plugin runtime binds a plugin's `cell` and `editor` surfaces to it.
import type { ReactNode } from "react";
import { ContributionPoint, type PluginId } from "./registry";

/** A column type as a plugin declares it. */
export interface ContributedColumnType {
  /** The plugin that draws its cells. */
  plugin: string;
  /** Its id among the plugin's column types. */
  id: string;
  title: string;
  icon: string;
  /** JSON Schema of one cell's value. */
  value: unknown;
  /** JSON path into the value that sorts, filters and groups (`$.score`). */
  sortPath?: string;
}

/** What a cell is told: where it is and its stored value. */
export interface ColumnCellContext {
  workspaceId: string;
  databaseId: string;
  rowId: string;
  columnId: string;
  value: unknown;
}
/** An editor also commits a new value (the store checks it against `value`) or cancels. */
export interface ColumnEditorContext extends ColumnCellContext {
  commit(value: unknown): void;
  cancel(): void;
}

export interface ColumnTypeBinding {
  cell(cx: ColumnCellContext): ReactNode;
  /** Without one, the cell is read-only. */
  editor?(cx: ColumnEditorContext): ReactNode;
}

/** A column type's key, as a plugin column's config names it: `<plugin>/<id>`. */
export const columnTypeKey = (type: { plugin: string; id?: string; type?: string }) => `${type.plugin}/${type.id ?? type.type}`;

export const columnTypes = new ContributionPoint<ContributedColumnType, ColumnTypeBinding>("columnTypes", (d) => columnTypeKey(d));

/** Adds a column type owned by `owner`; returns the function that takes it away. */
export const contributeColumnType = (owner: PluginId, type: ContributedColumnType, binding: ColumnTypeBinding) => columnTypes.contribute(owner, type, binding);

/** The stored config of a `plugin` column made from a contributed type. */
export interface PluginColumnConfig {
  plugin: string;
  type: string;
  title: string;
  value: unknown;
  sortPath?: string;
}
export const pluginColumnConfig = (type: ContributedColumnType): PluginColumnConfig => ({
  plugin: type.plugin,
  type: type.id,
  title: type.title,
  value: type.value,
  ...(type.sortPath ? { sortPath: type.sortPath } : {}),
});

/** The running plugin's column type for a `plugin` column's config (none while it is off). */
export function columnTypeFor(config: unknown) {
  const c = config as Partial<PluginColumnConfig> | null | undefined;
  if (!c || typeof c.plugin !== "string" || typeof c.type !== "string") return undefined;
  const key = columnTypeKey({ plugin: c.plugin, type: c.type });
  return columnTypes.all().find((entry) => columnTypeKey(entry.data) === key);
}

/** A plugin cell's value as quiet text: the value at `sortPath`, else compact JSON. */
export function pluginCellText(value: unknown, config: unknown): string {
  let at: unknown = value;
  const path = (config as { sortPath?: unknown } | null | undefined)?.sortPath;
  if (typeof path === "string")
    for (const part of path.replace(/^\$/, "").split(".").filter(Boolean)) at = at && typeof at === "object" ? (at as Record<string, unknown>)[part] : undefined;
  if (at === null || at === undefined) return "";
  return typeof at === "string" ? at : JSON.stringify(at);
}
