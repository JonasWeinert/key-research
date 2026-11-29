import type { DatabaseFilter, DatabaseViewSpec } from "./database-client";
import type { DatabaseViewState } from "./database-view-model";

export function viewSpec(view: Record<string, unknown> | undefined, search: string): DatabaseViewSpec {
  const sorts = Array.isArray(view?.sorts) ? view.sorts.filter((entry): entry is { column: string; descending?: boolean } => !!entry && typeof entry === "object" && typeof entry.column === "string") : [];
  return { filter: (view?.filter ?? null) as DatabaseFilter | null, sorts, group: typeof view?.group === "string" ? view.group : null, search };
}
export function applyViewPatch(view: Record<string, unknown>, patch: Partial<DatabaseViewState>): Record<string, unknown> {
  return { ...view,
    ...(patch.columns ? { columns: patch.columns } : {}),
    ...(patch.sorts ? { sorts: patch.sorts.map(sort => ({ column: sort.field, descending: sort.descending })) } : {}),
    ...(Object.prototype.hasOwnProperty.call(patch, "group") ? { group: patch.group ?? null } : {}),
  };
}
export function groupLabel(value: unknown): string {
  if (value == null || value === "" || (Array.isArray(value) && !value.length)) return "Empty";
  if (Array.isArray(value)) return value.map(groupLabel).join(", ");
  if (typeof value === "object") {
    const object = value as { name?: unknown; label?: unknown };
    return String(object.name ?? object.label ?? JSON.stringify(value));
  }
  return String(value);
}
