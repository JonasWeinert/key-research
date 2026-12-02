import type { DatabaseFilter, DatabaseViewSpec } from "../../../apps/key-office/apps/key/src/renderer/database-client";
import type { DatabaseViewState } from "../../../apps/key-office/apps/key/src/renderer/database-view-model";

export function viewSpec(view: Record<string, unknown> | undefined, search: string): DatabaseViewSpec {
  const sorts = Array.isArray(view?.sorts) ? view.sorts.filter((entry): entry is { column: string; descending?: boolean } => !!entry && typeof entry === "object" && typeof entry.column === "string") : [];
  const layout = String(view?.layout ?? "table");
  const options = (view?.options as Record<string, Record<string, unknown>> | undefined)?.[layout];
  // Non-table layouts choose properties independently of the table's column controls.
  const required = new Set([
    ...(Array.isArray(options?.properties) ? options.properties : []),
    ...(layout === "calendar" ? [options?.dateColumn] : layout === "timeline" ? [options?.startColumn, options?.endColumn] : []),
  ]);
  const hiddenColumns = Array.isArray(view?.columns) ? view.columns.filter((column): column is { id: string; hidden: true } => column?.hidden === true && typeof column.id === "string").map(column => column.id).filter(id => !required.has(id)) : [];
  return { ...(hiddenColumns.length ? { hiddenColumns } : {}), filter: (view?.filter ?? null) as DatabaseFilter | null, sorts, group: typeof view?.group === "string" ? view.group : null, search, utcOffsetMinutes: -new Date().getTimezoneOffset(),
    ...(view?.nested === true ? { nested: true, collapsedRows: Array.isArray(view.collapsedRows) ? view.collapsedRows.filter((id): id is string => typeof id === "string") : [] } : {}),
  };
}
export function applyViewPatch(view: Record<string, unknown>, patch: Partial<DatabaseViewState>): Record<string, unknown> {
  return { ...view,
    ...(patch.columns ? { columns: patch.columns } : {}),
    ...(patch.sorts ? { sorts: patch.sorts.map(sort => ({ column: sort.field, descending: sort.descending })) } : {}),
    ...(Object.prototype.hasOwnProperty.call(patch, "group") ? { group: patch.group ?? null } : {}),
  };
}
export function groupLabel(value: unknown, refs: import("../../../apps/key-office/apps/key/src/renderer/database-client").ResolvedDatabaseRef[] = []): string {
  if (value == null || value === "" || (Array.isArray(value) && !value.length)) return "Empty";
  if (Array.isArray(value)) return value.map(item => groupLabel(item, refs)).join(", ");
  if (typeof value === "object") {
    const object = value as { name?: unknown; label?: unknown; kind?: unknown; id?: unknown; anchor?: unknown };
    if (typeof object.kind === "string" && typeof object.id === "string") {
      const ref = refs.find(item => item.kind === object.kind && item.id === object.id && (item.anchor ?? null) === (object.anchor ?? null));
      if (ref) return [ref.title, ref.anchorLabel].filter(Boolean).join(" · ");
      return object.id;
    }
    return String(object.name ?? object.label ?? JSON.stringify(value));
  }
  return String(value);
}

/** Collapse state is local to each grouping column within a saved view. */
export function collapsedGroups(view: Record<string, unknown> | undefined, column: string | null | undefined): Set<string> {
  const all = view?.collapsedGroups;
  if (!column || !all || typeof all !== "object" || Array.isArray(all)) return new Set();
  const keys = (all as Record<string, unknown>)[column];
  return new Set(Array.isArray(keys) ? keys.filter((key): key is string => typeof key === "string") : []);
}
export function setGroupCollapsed(view: Record<string, unknown>, column: string, key: string, collapsed: boolean): Record<string, unknown> {
  const keys = collapsedGroups(view, column);
  if (collapsed) keys.add(key); else keys.delete(key);
  const previous = view.collapsedGroups && typeof view.collapsedGroups === "object" && !Array.isArray(view.collapsedGroups) ? view.collapsedGroups : {};
  return { ...view, collapsedGroups: { ...previous, [column]: [...keys] } };
}

/** Persist disclosure state in the view; the host decides which descendants are visible. */
export function setRowCollapsed(view: Record<string, unknown>, rowId: string, collapsed: boolean): Record<string, unknown> {
  const ids = new Set(Array.isArray(view.collapsedRows) ? view.collapsedRows.filter((id): id is string => typeof id === "string") : []);
  if (collapsed) ids.add(rowId); else ids.delete(rowId);
  return { ...view, collapsedRows: [...ids] };
}
