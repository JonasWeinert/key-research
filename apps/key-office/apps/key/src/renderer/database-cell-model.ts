import type { DatabaseColumn, DatabaseRow, ResolvedDatabaseRef } from "./database-client";

export interface CellPosition { row: number; column: number }
/** Grid movement never sorts or filters the host's row order. */
export function moveCell(position: CellPosition, key: string, shift: boolean, rows: number, columns: number): CellPosition {
  if (!rows || !columns) return position;
  let { row, column } = position;
  if (key === "ArrowLeft") column--;
  if (key === "ArrowRight") column++;
  if (key === "ArrowUp") row--;
  if (key === "ArrowDown") row++;
  if (key === "Tab") {
    const index = Math.max(0, Math.min(rows * columns - 1, row * columns + column + (shift ? -1 : 1)));
    row = Math.floor(index / columns);
    column = index % columns;
  }
  return { row: Math.max(0, Math.min(rows - 1, row)), column: Math.max(0, Math.min(columns - 1, column)) };
}
export function cellEditable(column: DatabaseColumn, row: DatabaseRow): boolean {
  return !["lookup", "createdAt", "updatedAt"].includes(column.type) && !(column.type === "title" && row.subject != null);
}
export interface CellOption { id: string; name: string; color?: string }
export function cellOptions(column: DatabaseColumn): CellOption[] {
  const config = column.config as { options?: unknown } | null;
  return Array.isArray(config?.options) ? config.options.filter((option): option is CellOption =>
    option && typeof option.id === "string" && (typeof option.name === "string" || typeof option.label === "string"))
    .map(option => ({ ...option, name: option.name ?? (option as unknown as { label: string }).label })) : [];
}
export function dateParts(value: unknown): { start: string; end: string } {
  if (typeof value === "string") return { start: value, end: "" };
  if (value && typeof value === "object") {
    const object = value as { start?: unknown; end?: unknown };
    return { start: typeof object.start === "string" ? object.start : "", end: typeof object.end === "string" ? object.end : "" };
  }
  return { start: "", end: "" };
}
/** Parse the editor's value; the store remains responsible for validating all types. */
export function parseCellDraft(type: string, draft: string, end = ""): unknown {
  if (type === "number") {
    if (!draft.trim()) return null;
    const value = Number(draft);
    if (!Number.isFinite(value)) throw new Error("Enter a valid number.");
    return value;
  }
  if (type === "date") {
    const start = draft.trim(), finish = end.trim();
    if (!start && finish) throw new Error("Enter a start date first.");
    return !start ? null : finish ? { start, end: finish } : start;
  }
  if (type === "url") return draft.trim() || null;
  return draft;
}
export function displayCell(column: DatabaseColumn, row: DatabaseRow, refs: ResolvedDatabaseRef[] = []): string {
  const label = (item: { kind: string; id: string; anchor?: string | null }) => {
    const end = refs.find(ref => ref.kind === item.kind && ref.id === item.id && (ref.anchor ?? null) === (item.anchor ?? null));
    return end ? [end.title, end.anchorLabel].filter(Boolean).join(" · ") : item.id;
  };
  if (column.type === "title" && row.subject) return label(row.subject);
  const value = column.type === "createdAt" ? row.createdAt : column.type === "updatedAt" ? row.updatedAt : row.cells[column.id];
  if (value == null) return "";
  if (column.type === "createdAt" || column.type === "updatedAt") return new Date(Number(value)).toLocaleString();
  if (column.type === "date") { const { start, end } = dateParts(value); return end ? `${start} – ${end}` : start; }
  if (column.type === "select" || column.type === "multiSelect") {
    const labels = new Map(cellOptions(column).map(option => [option.id, option.name]));
    return (Array.isArray(value) ? value : [value]).map(id => labels.get(String(id)) ?? String(id)).join(", ");
  }
  if (column.type === "checkbox") return value ? "Checked" : "Unchecked";
  if (column.type === "relation" && Array.isArray(value)) return value
    .filter((item): item is { kind: string; id: string; anchor?: string | null } => !!item && typeof item === "object" && typeof item.kind === "string" && typeof item.id === "string")
    .map(label).join(", ");
  return typeof value === "string" ? value : JSON.stringify(value);
}
