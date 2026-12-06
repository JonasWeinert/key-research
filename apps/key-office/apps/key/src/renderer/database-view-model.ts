// State for the shared database view (grid, list and table over any kind of row):
// which layout, which columns in what order and width, and the sort levels.
export type DatabaseLayout = "grid" | "list" | "table";
export interface SortLevel {
  field: string;
  descending: boolean;
}
/** What the user changed about a column; anything left out uses the column's default. */
export interface ColumnSetting {
  id: string;
  width?: number;
  hidden?: boolean;
  pinned?: boolean;
  /** S5: its text wraps over two lines (the rows grow to fit). */
  wrap?: boolean;
  /** S5: resting the pointer on its cell previews the row (Quick Look). */
  preview?: boolean;
}
export interface DatabaseViewState {
  layout: DatabaseLayout;
  /** In display order; columns not listed keep their default place after these. */
  columns: ColumnSetting[];
  sorts: SortLevel[];
  /** A field the rows are grouped by (table and list layouts). */
  group?: string;
}
export interface ColumnDefaults {
  id: string;
  width: number;
  hidden?: boolean;
  pinned?: boolean;
}
export interface ResolvedColumn<C extends ColumnDefaults> {
  column: C;
  width: number;
  hidden: boolean;
  pinned: boolean;
  wrap?: boolean;
  preview?: boolean;
}

export const MIN_COLUMN = 56;
export const MAX_COLUMN = 900;
export const clampWidth = (width: number) => Math.round(Math.max(MIN_COLUMN, Math.min(MAX_COLUMN, width)));

/** Columns in display order with the user's settings applied; pinned ones lead. */
export function resolveColumns<C extends ColumnDefaults>(columns: C[], settings: ColumnSetting[]): ResolvedColumn<C>[] {
  const byId = new Map(columns.map((c) => [c.id, c]));
  const seen = new Set<string>();
  const ordered: ResolvedColumn<C>[] = [];
  const add = (column: C, setting?: ColumnSetting) => {
    seen.add(column.id);
    ordered.push({
      column,
      width: clampWidth(setting?.width ?? column.width),
      hidden: setting?.hidden ?? !!column.hidden,
      pinned: setting?.pinned ?? !!column.pinned,
      ...(setting?.wrap ? { wrap: true } : {}),
      ...(setting?.preview ? { preview: true } : {}),
    });
  };
  for (const setting of settings) {
    const column = byId.get(setting.id);
    if (column && !seen.has(column.id)) add(column, setting);
  }
  // New columns (a property defined later) go after their default neighbour.
  columns.forEach((column, index) => {
    if (seen.has(column.id)) return;
    const before = columns.slice(0, index).reverse().find((c) => seen.has(c.id));
    const at = before ? ordered.findIndex((r) => r.column.id === before.id) + 1 : 0;
    seen.add(column.id);
    ordered.splice(at, 0, { column, width: clampWidth(column.width), hidden: !!column.hidden, pinned: !!column.pinned });
  });
  return [...ordered.filter((c) => c.pinned), ...ordered.filter((c) => !c.pinned)];
}

/** The narrowest a column shrinks to when fitting the pane: the first (the title) keeps more. */
export const FIT_MIN_FIRST = 160;
export const FIT_MIN_COLUMN = 64;

/** Widths that fit `available` pixels: when the columns are wider than the pane, each gives
 *  up width in proportion to what it has above its minimum, so text ellipsizes instead of
 *  the table scrolling sideways. Only a pane too narrow for every minimum still scrolls. */
export function fitColumns<R extends { width: number }>(visible: R[], available: number, keep?: (r: R) => boolean): R[] {
  const total = visible.reduce((sum, r) => sum + r.width, 0);
  if (available <= 0 || total <= available) return visible;
  // A column just resized by hand keeps the width it was given; the others make room.
  const mins = visible.map((r, i) => (keep?.(r) ? r.width : Math.min(r.width, i === 0 ? FIT_MIN_FIRST : FIT_MIN_COLUMN)));
  const spare = visible.reduce((sum, r, i) => sum + r.width - mins[i], 0);
  if (spare <= 0) return visible;
  const factor = Math.min(1, (total - available) / spare);
  return visible.map((r, i) => ({ ...r, width: Math.floor(r.width - (r.width - mins[i]) * factor) }));
}

/** Settings for every column, so order survives columns being added later. */
export function toSettings<C extends ColumnDefaults>(resolved: ResolvedColumn<C>[]): ColumnSetting[] {
  return resolved.map((r) => ({ id: r.column.id, width: r.width, hidden: r.hidden, pinned: r.pinned, ...(r.wrap ? { wrap: true } : {}), ...(r.preview ? { preview: true } : {}) }));
}

export function updateColumn<C extends ColumnDefaults>(resolved: ResolvedColumn<C>[], id: string, patch: Partial<Omit<ColumnSetting, "id">>) {
  return toSettings(resolved.map((r) => (r.column.id === id ? { ...r, ...patch, width: patch.width !== undefined ? clampWidth(patch.width) : r.width } : r)));
}

/** Moves a column to sit before `to` (an index into the full order; length = last). */
export function moveColumn<C extends ColumnDefaults>(resolved: ResolvedColumn<C>[], id: string, to: number) {
  const list = [...resolved];
  const from = list.findIndex((r) => r.column.id === id);
  if (from < 0) return toSettings(list);
  const [moved] = list.splice(from, 1);
  const target = Math.max(0, Math.min(list.length, from < to ? to - 1 : to));
  // Crossing into the pinned group pins it, leaving it unpins it.
  const pinnedCount = list.filter((r) => r.pinned).length;
  list.splice(target, 0, { ...moved, pinned: target < pinnedCount || (moved.pinned && target === pinnedCount) });
  return toSettings(list);
}

/**
 * Header clicks: a plain click sorts by that field alone (again flips it);
 * with `additive` (Shift) it adds a level, flips an existing one, or a third click removes it.
 */
export function clickSort(sorts: SortLevel[], field: string, additive: boolean, defaultDescending = false): SortLevel[] {
  const existing = sorts.find((s) => s.field === field);
  if (!additive) {
    if (existing && sorts.length === 1) return [{ field, descending: !existing.descending }];
    return [{ field, descending: existing?.descending ?? defaultDescending }];
  }
  if (!existing) return [...sorts, { field, descending: defaultDescending }];
  if (existing.descending === defaultDescending) return sorts.map((s) => (s.field === field ? { ...s, descending: !s.descending } : s));
  const rest = sorts.filter((s) => s.field !== field);
  return rest.length ? rest : sorts;
}

export function readViewState(key: string, fallback: DatabaseViewState): DatabaseViewState {
  try {
    const saved = JSON.parse(localStorage.getItem(`key.view:${key}`) || "null") as Partial<DatabaseViewState> | null;
    if (!saved) return fallback;
    return {
      layout: saved.layout === "grid" || saved.layout === "list" || saved.layout === "table" ? saved.layout : fallback.layout,
      columns: Array.isArray(saved.columns) ? saved.columns.filter((c) => c && typeof c.id === "string") : fallback.columns,
      sorts: Array.isArray(saved.sorts) && saved.sorts.length ? saved.sorts.filter((s) => s && typeof s.field === "string") : fallback.sorts,
    };
  } catch {
    return fallback;
  }
}
export function writeViewState(key: string, state: DatabaseViewState) {
  try {
    localStorage.setItem(`key.view:${key}`, JSON.stringify(state));
  } catch {}
}

/** S5: how tall a row is when one of its shown columns wraps over two lines. */
export const wrappedRowHeight = (rowHeight: number) => rowHeight + 18;

/** A virtual slot of a list or table: a group's header, a row, or (L11) the open row's details. */
export type ViewSlot = { header: string; row: number; expand?: undefined } | { header?: undefined; row: number; expand?: boolean };

/** L11: list and table slots, a header before each group's first row and the details right after
 *  the open row (`expanded`, an index into `rows`; -1 when none is open). */
export function listSlots<T>(rows: readonly T[], groupOf: ((row: T) => string) | undefined, expanded: number): ViewSlot[] {
  const out: ViewSlot[] = [];
  let previous: string | undefined;
  rows.forEach((row, index) => {
    if (groupOf) {
      const key = groupOf(row);
      if (index === 0 || key !== previous) out.push({ header: key, row: index });
      previous = key;
    }
    out.push({ row: index });
    if (index === expanded) out.push({ row: index, expand: true });
  });
  return out;
}

/** L11: the grid's virtual lines, with the open item's details as a full-width band after the
 *  line of cards that holds it. `band` is the band's virtual index (-1 when none is open). */
export function gridBand(rowCount: number, perRow: number, expanded: number) {
  const lines = Math.ceil(rowCount / perRow);
  const after = expanded >= 0 && expanded < rowCount ? Math.floor(expanded / perRow) : -1;
  return {
    count: lines + (after >= 0 ? 1 : 0),
    band: after >= 0 ? after + 1 : -1,
    /** The line of cards at a virtual index other than the band. */
    line: (slot: number) => (after >= 0 && slot > after ? slot - 1 : slot),
    /** The virtual index of a line of cards. */
    slotOfLine: (line: number) => (after >= 0 && line > after ? line + 1 : line),
    /** The open card's column, where the band's notch points. */
    column: after >= 0 ? expanded % perRow : 0,
  };
}
