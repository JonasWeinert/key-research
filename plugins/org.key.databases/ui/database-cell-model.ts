import { relationItems, relationMore } from "./database-relation-model";
import type { DatabaseColumn, DatabaseRow, ResolvedDatabaseRef } from "../../../apps/key-office/apps/key/src/renderer/database-client";
import { pluginCellText } from "../../../apps/key-office/apps/key/src/renderer/contributions/column-types";
import { pluginFieldText } from "./database-plugin-fields";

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
  return !["lookup", "pluginField", "createdAt", "updatedAt", "formula", "rollup"].includes(column.type) && !(column.type === "title" && row.subject != null);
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
/** Present a number using the column's saved format and the user's locale. */
export function formatDatabaseNumber(value: number, config: unknown, locale?: string): string {
  const settings = config && typeof config === "object" && !Array.isArray(config) ? config as Record<string, unknown> : {};
  const format = typeof settings.format === "string" ? settings.format : "number";
  const decimals = typeof settings.decimals === "number" && Number.isInteger(settings.decimals) && settings.decimals >= 0 && settings.decimals <= 20 ? settings.decimals : undefined;
  const options: Intl.NumberFormatOptions = { maximumFractionDigits: decimals ?? 20, ...(decimals !== undefined ? { minimumFractionDigits: decimals } : {}) };
  if (format === "percent") options.style = "percent";
  if (format === "currency" && typeof settings.currency === "string" && /^[A-Za-z]{3}$/.test(settings.currency)) { options.style = "currency"; options.currency = settings.currency.toUpperCase(); }
  const key = `${locale ?? ""}|${JSON.stringify(options)}`;
  let formatter = numberFormats.get(key);
  if (!formatter) {
    try { formatter = new Intl.NumberFormat(locale, options); } catch { return String(value); }
    // A table shows a handful of formats; building one per cell made scrolling slow.
    if (numberFormats.size > 64) numberFormats.clear();
    numberFormats.set(key, formatter);
  }
  return formatter.format(value);
}
const numberFormats = new Map<string, Intl.NumberFormat>();
/** Date-only values are civil dates, not UTC instants; retain their calendar day. */
export function formatDatabaseDate(value: string, locale?: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (match) {
    const date = new Date(0);
    date.setFullYear(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    date.setHours(12, 0, 0, 0);
    if (date.getFullYear() !== Number(match[1]) || date.getMonth() !== Number(match[2]) - 1 || date.getDate() !== Number(match[3])) return value;
    return date.toLocaleDateString(locale);
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString(locale);
}
export function safeDatabaseUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try { const url = new URL(value); return ["http:", "https:", "mailto:"].includes(url.protocol) ? url.href : null; } catch { return null; }
}
/** Compact local timestamp, with time only for today. */
export function formatDatabaseTimestamp(value: number, now = new Date(), locale?: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const today = date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth() && date.getDate() === now.getDate();
  return today ? date.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" }) : date.toLocaleDateString(locale, { year: "numeric", month: "short", day: "numeric" });
}
export function displayCell(column: DatabaseColumn, row: DatabaseRow, refs: ResolvedDatabaseRef[] = []): string {
  const label = (item: { kind: string; id: string; anchor?: string | null }) => {
    const end = refs.find(ref => ref.kind === item.kind && ref.id === item.id && (ref.anchor ?? null) === (item.anchor ?? null));
    return end ? [end.title, end.anchorLabel].filter(Boolean).join(" · ") : item.id;
  };
  if (column.type === "title" && row.subject) return label(row.subject);
  const value = column.type === "createdAt" ? row.createdAt : column.type === "updatedAt" ? row.updatedAt : row.cells[column.id];
  if (value == null) return "";
  if (column.type === "createdAt" || column.type === "updatedAt") return formatDatabaseTimestamp(Number(value));
  if ((column.type === "formula" || column.type === "rollup") && typeof value === "object" && value !== null) {
    if ("error" in value && typeof value.error === "string") return value.error;
    if ("done" in value && "total" in value && typeof value.done === "number" && typeof value.total === "number") return `${value.done} / ${value.total} (${value.total ? Math.round(value.done / value.total * 100) : 0}%)`;
  }
  if (column.type === "formula" && column.resultType === "boolean" && typeof value === "boolean") return value ? "Checked" : "Unchecked";
  if ((column.type === "formula" && column.resultType === "date" || column.type === "rollup" && typeof column.config === "object" && column.config !== null && "fn" in column.config && ["earliest", "latest"].includes(String(column.config.fn))) && typeof value === "string") return formatDatabaseDate(value);
  if (column.type === "date") { const { start, end } = dateParts(value); return end ? `${formatDatabaseDate(start)} – ${formatDatabaseDate(end)}` : formatDatabaseDate(start); }
  if (column.type === "number" && typeof value === "number") return formatDatabaseNumber(value, column.config);
  if (column.type === "select" || column.type === "multiSelect") {
    const labels = new Map(cellOptions(column).map(option => [option.id, option.name]));
    return (Array.isArray(value) ? value : [value]).map(id => labels.get(String(id)) ?? String(id)).join(", ");
  }
  if (column.type === "checkbox") return value ? "Checked" : "Unchecked";
  if (column.type === "relation") return [...relationItems(value).map(label), ...(relationMore(value) ? [`+${relationMore(value)} more`] : [])].join(", ");
  if (column.type === "plugin") return pluginCellText(value, column.config);
  if (column.type === "pluginField") return pluginFieldText(value);
  return typeof value === "string" ? value : JSON.stringify(value);
}

/** Where a cell's popup goes: under the cell, or above it when there is more room there,
 *  always inside the window with an 8 px margin, and no taller than the room it has (a cell
 *  near the right edge or the bottom must not push its editor off screen or over itself). */
export function popupPosition(cell: { left: number; top: number; bottom: number }, size: { width: number; height: number }, viewport = { width: window.innerWidth, height: window.innerHeight }) {
  const margin = 8, gap = 4;
  const left = Math.max(margin, Math.min(cell.left, viewport.width - size.width - margin));
  const below = viewport.height - margin - (cell.bottom + gap);
  const above = cell.top - gap - margin;
  if (below >= size.height || below >= above) return { left, top: cell.bottom + gap, maxHeight: Math.max(0, Math.min(size.height, below)) };
  const height = Math.min(size.height, above);
  return { left, top: cell.top - gap - height, maxHeight: height };
}
