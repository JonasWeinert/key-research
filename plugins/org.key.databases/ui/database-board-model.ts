import type { DatabaseColumn, DatabaseOp, DatabaseRef, DatabaseViewSpec, ResolvedDatabaseRef, databaseCommands } from "../../../apps/key-office/apps/key/src/renderer/database-client";
import { cellOptions } from "./database-cell-model";

export interface BoardGroup { key: string; label: string; value: unknown; count: number }
/** The fields a board card shows until the view names its own: the first three visible
 *  columns after the title, skipping the group column (every card in a column shares it). */
export function boardDefaultProperties(columns: DatabaseColumn[], titleColumn: string | undefined, groupColumn: string | undefined, hidden: string[] = []): string[] {
  // Option (status) and date fields say the most on a card, so they come first; then the rest,
  // each group in column order.
  const rank = (column: DatabaseColumn) => (column.type === "select" || column.type === "multiSelect" || column.type === "status" ? 0 : column.type === "date" ? 1 : 2);
  const shown = columns.filter(column => column.id !== titleColumn && column.type !== "title" && column.id !== groupColumn && !hidden.includes(column.id));
  return shown.map((column, index) => ({ column, index })).sort((a, b) => rank(a.column) - rank(b.column) || a.index - b.index).slice(0, 3).map(({ column }) => column.id);
}
/** Groups are supplied by the host. Select options and checkbox values also get empty columns. */
export function boardGroups(column: DatabaseColumn, groups: { key: string; value: unknown; count: number }[], refs: ResolvedDatabaseRef[] = []): BoardGroup[] {
  const byKey = new Map(groups.map(group => [group.key, group]));
  const known: BoardGroup[] = column.type === "select" ? cellOptions(column).map(option => ({ key: option.id, label: option.name, value: option.id, count: byKey.get(option.id)?.count ?? 0 })) : column.type === "checkbox" ? [false, true].map(value => ({ key: String(value), label: value ? "Checked" : "Unchecked", value, count: byKey.get(String(value))?.count ?? 0 })) : [];
  const seen = new Set(known.map(group => group.key));
  for (const group of groups) {
    if (seen.has(group.key)) continue;
    const object = group.value && typeof group.value === "object" ? group.value as { title?: unknown; name?: unknown; id?: unknown } : undefined;
    const ref = column.type === "relation" && object && typeof (object as DatabaseRef).kind === "string" && typeof object.id === "string" ? object as DatabaseRef : undefined;
    const resolved = ref && refs.find(item => item.kind === ref.kind && item.id === ref.id && (item.anchor ?? null) === (ref.anchor ?? null));
    const label = resolved ? [resolved.title, resolved.anchorLabel].filter(Boolean).join(" · ") : object?.title ?? object?.name ?? object?.id ?? group.value ?? group.key;
    known.push({ ...group, label: group.key === "" ? "No value" : String(label) });
    seen.add(group.key);
  }
  return known;
}
/** Replace only the first relation ref; group keys are not reversible references. */
export function boardCellValue(column: DatabaseColumn, group: BoardGroup, current?: unknown): unknown {
  if (column.type === "relation") {
    const rest = Array.isArray(current) ? current.slice(1) : [];
    if (!group.key) return [];
    const value = group.value as DatabaseRef | null;
    if (!value || typeof value.kind !== "string" || typeof value.id !== "string") throw Error("Invalid relation group value");
    const same = (ref: DatabaseRef) => ref.kind === value.kind && ref.id === value.id && (ref.anchor ?? null) === (value.anchor ?? null);
    const refs = Array.isArray(current) ? current as DatabaseRef[] : [];
    return refs.some(same) ? [value, ...refs.filter(ref => !same(ref))] : [value, ...rest];
  }
  if (!group.key) return null;
  if (column.type === "select") return group.key;
  if (column.type === "checkbox") return group.key === "true";
  throw Error("Unsupported board grouping column");
}

/** Rank a card before a group member, using the host's group-relative order. */
export async function prepareBoardReorder(
  commands: ReturnType<typeof databaseCommands>, databaseId: string, view: DatabaseViewSpec,
  group: string, movingId: string, target: { id: string; offset: number },
): Promise<DatabaseOp[]> {
  if (view.sorts?.length) throw Error("Cannot reorder a sorted board");
  if (movingId === target.id) return [];
  const start = Math.max(0, target.offset - 2);
  const window = await commands.window(databaseId, view, start, target.offset - start + 1, "foreground", group);
  const index = target.offset - start;
  const row = window.rows[index];
  if (row?.id !== target.id) throw Error("The group order changed. Try dragging again.");
  let previous = window.rows[index - 1];
  if (previous?.id === movingId) previous = window.rows[index - 2];
  const rank = await commands.rankBetween(previous?.rank ?? null, row.rank);
  return [{ type: "moveRow", rowId: movingId, rank }];
}
