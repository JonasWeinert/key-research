import { useNavigation } from "./commands/useNavigation";
import { sendNavigationKey, boundedIndex } from "./commands/navigation";
import { isEditable } from "./commands/dispatcher";
import { Button, Input, Select } from "@key/design-system";
// A database view over any kind of row (sources now; notes and records later):
// virtualized grid, list and table layouts, a toolbar to switch between them, and
// table columns the user can show, hide, reorder, resize and pin, sorted on several levels
// and (in table and list layouts) grouped under headers.
import { useVirtualizer } from "@tanstack/react-virtual";
import { createPortal } from "react-dom";
import { useDismiss } from "@key-reader/ui/dismiss";
import { useAnchoredOverlay } from "@key/design-system/anchored";
import { OverflowItem, OverflowToolbar } from "@key/design-system/overflow";
import { useTokenPx } from "./theme/token-px";
import {
  createContext,
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { Icon, type IconName } from "./icons";
import {
  clickSort,
  moveColumn,
  readViewState,
  fitColumns,
  resolveColumns,
  updateColumn,
  wrappedRowHeight,
  listSlots,
  gridBand,
  type ViewSlot,
  writeViewState,
  type DatabaseLayout,
  type DatabaseViewState,
  type ResolvedColumn,
  type SortLevel,
} from "./database-view-model";
import "./database-view.css";
import { ContextMenu } from "./context-menu";
import { reportUserBusy } from "./user-busy";
import { virtualA11y } from "./a11y";
// The shell's menu at a point (context-menu.tsx), still reachable here for existing callers.
export { ContextMenu };
import { rangeGroupKey, rangeLayout, type RangeGroup } from "./database-range-model";

export type { DatabaseLayout, SortLevel } from "./database-view-model";

export interface DatabaseColumn<T> {
  id: string;
  label: string;
  /** Default width in pixels. */
  width: number;
  hidden?: boolean;
  pinned?: boolean;
  /** The sort field this column sorts by; unsortable without one. */
  sortField?: string;
  numeric?: boolean;
  /** Shown before the label. */
  mark?: string;
  /** An icon before the label (a formula's). */
  icon?: IconName;
  render: (row: T) => ReactNode;
  /** S5: its menu offers "Wrap text" (two lines; text to clamp is marked `kx-wrap-text`). */
  wrappable?: boolean;
  /** S5: its menu offers "Preview on hover", which calls this after the pointer rests on a cell. */
  preview?: (row: T, from: HTMLElement) => void;
  /** Adds "Edit property…" to the column's menu. */
  onEdit?: () => void;
  editLabel?: string;
  onRename?: (name: string) => void;
  onType?: (position: { x: number; y: number }) => void;
  onFilter?: () => void;
  onLookup?: (position: { x: number; y: number }) => void;
  onDelete?: () => void;
}

const LAYOUTS: [DatabaseLayout, string, IconName][] = [
  ["grid", "Grid", "grid"],
  ["list", "List", "list"],
  ["table", "Table", "table"],
];

/** The view's layout, column settings and sort levels, remembered under `key`. */
export function useDatabaseViewState(key: string, fallback: DatabaseViewState) {
  const [state, setState] = useState(() => readViewState(key, fallback));
  const loaded = useRef(key);
  useEffect(() => {
    if (loaded.current === key) return;
    loaded.current = key;
    setState(readViewState(key, fallback));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const update = useCallback(
    (patch: Partial<DatabaseViewState>) =>
      setState((previous) => {
        const next = { ...previous, ...patch };
        writeViewState(key, next);
        return next;
      }),
    [key],
  );
  return [state, update] as const;
}

/** Layout switch, sort menu and (in table layout) column menu. */
export function DatabaseToolbar<T>({
  state,
  onChange,
  columns,
  sortFields,
  layouts = ["grid", "list", "table"],
  columnFooter,
  groupFields,
}: {
  state: DatabaseViewState;
  onChange: (patch: Partial<DatabaseViewState>) => void;
  columns: DatabaseColumn<T>[];
  /** Everything the rows can be sorted by, including fields without a column. */
  sortFields: [string, string][];
  layouts?: DatabaseLayout[];
  /** Extra items under the column list, like "New property…". */
  columnFooter?: ReactNode;
  /** What the rows can be grouped by; no Group menu without. */
  groupFields?: [string, string][];
}) {
  const shownLayouts = LAYOUTS.filter(([id]) => layouts.includes(id));
  // One line at any pane width: labels go first, then Columns, Group and Sort move into the
  // More menu; the layout switch is the last to go, and lists its choices there.
  return (
    <OverflowToolbar label="View options" className="kx-view-controls">
      {groupFields && state.layout !== "grid" && (
        <OverflowItem id="group" priority={3} collapse="icon" label="Group…" icon={<Icon name="layers" size={13} />}>
          <DatabaseGroupMenu group={state.group} fields={groupFields} onChange={(group) => onChange({ group })} />
        </OverflowItem>
      )}
      <OverflowItem id="sort" priority={2} collapse="icon" label="Sort…" icon={<Icon name="sort" size={13} />}>
        <DatabaseSortMenu sorts={state.sorts} fields={sortFields} onChange={(sorts) => onChange({ sorts })} />
      </OverflowItem>
      {state.layout === "table" && (
        <OverflowItem id="columns" priority={4} collapse="icon" label="Columns…" icon={<Icon name="columns" size={13} />}>
          <DatabaseColumnMenu columns={columns} settings={state} onChange={onChange} footer={columnFooter} />
        </OverflowItem>
      )}
      <OverflowItem
        id="layout"
        priority={1}
        label="View as"
        menu={shownLayouts.map(([id, label, icon]) => ({ id: `layout-${id}`, label, icon: <Icon name={icon} size={13} />, checked: state.layout === id, onSelect: () => onChange({ layout: id }), section: "View as" }))}
      >
        <div className="kx-segmented" role="group" aria-label="Layout">
          {shownLayouts.map(([id, label, icon]) => (
            <Button key={id} aria-pressed={state.layout === id} aria-label={label} title={label} onClick={() => onChange({ layout: id })}>
              <Icon name={icon} size={15} />
            </Button>
          ))}
        </div>
      </OverflowItem>
    </OverflowToolbar>
  );
}

/** A popover that closes on outside clicks, scrolling away and Escape (ui/dismiss). */
function Popover({
  label,
  summary,
  className,
  active,
  children,
}: {
  label: string;
  summary: ReactNode;
  className?: string;
  active?: boolean;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  useDismiss(open, { refs: [ref], anchor: trigger, onDismiss: () => setOpen(false) });
  useAnchoredOverlay(open, panel, trigger);
  return (
    <div className="kx-menu" ref={ref}>
      <Button ref={trigger} className="kx-control" data-active={active || undefined} aria-label={label} aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen(!open)}>
        {summary}
      </Button>
      {open && (
        <div ref={panel} className={`kx-menu-popover ${className ?? ""}`} role="dialog" aria-label={label}>
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

/** Group by: none or one field; rows then come under a header per value. */
export function DatabaseGroupMenu({ group, fields, onChange }: { group?: string; fields: [string, string][]; onChange: (group: string | undefined) => void }) {
  const current = fields.find(([id]) => id === group);
  return (
    <Popover
      label="Group"
      className="kx-group-popover"
      active={!!current}
      summary={
        <>
          <Icon name="layers" size={14} />
          <span data-ovf-label>{current ? current[1] : "Group"}</span>
        </>
      }
    >
      {(close) => (
        <>
          <Button role="menuitemradio" aria-checked={!current} onClick={() => (onChange(undefined), close())}>
            <Icon name="check" size={12} style={{ visibility: current ? "hidden" : undefined }} /> No grouping
          </Button>
          <hr />
          {fields.map(([id, name]) => (
            <Button key={id} role="menuitemradio" aria-checked={id === group} onClick={() => (onChange(id), close())}>
              <Icon name="check" size={12} style={{ visibility: id === group ? undefined : "hidden" }} /> {name}
            </Button>
          ))}
        </>
      )}
    </Popover>
  );
}

export function DatabaseSortMenu({ sorts, fields, onChange, allowEmpty = false }: { sorts: SortLevel[]; fields: [string, string][]; onChange: (sorts: SortLevel[]) => void; allowEmpty?: boolean }) {
  const label = (field: string) => fields.find(([id]) => id === field)?.[1] ?? field;
  const unused = fields.filter(([id]) => !sorts.some((s) => s.field === id));
  return (
    <Popover
      label="Sort"
      className="kx-sort-popover"
      active={sorts.length > 0}
      summary={
        <>
          <Icon name="sort" size={14} />
          <span data-ovf-label>{sorts.length ? label(sorts[0].field) : "Sort"}</span>
          {sorts.length > 1 && <span className="kx-count" data-ovf-label>+{sorts.length - 1}</span>}
        </>
      }
    >
      {() => (
        <>
          <div className="kx-sort-levels">
            {sorts.map((level, index) => (
              <div key={level.field} className="kx-sort-level" aria-label={`Sort level ${index + 1}`}>
                <span className="kx-sort-ordinal">{index === 0 ? "Sort by" : "then by"}</span>
                <Select
                  aria-label={`Sort field ${index + 1}`}
                  value={level.field}
                  onChange={(e) => onChange(sorts.map((s, i) => (i === index ? { ...s, field: e.target.value } : s)))}
                >
                  {fields
                    .filter(([id]) => id === level.field || !sorts.some((s) => s.field === id))
                    .map(([id, name]) => (
                      <option key={id} value={id}>
                        {name}
                      </option>
                    ))}
                </Select>
                <Button
                  className="kx-sort-direction"
                  aria-label={`${level.descending ? "Descending" : "Ascending"}, switch direction of ${label(level.field)}`}
                  title={level.descending ? "Descending" : "Ascending"}
                  onClick={() => onChange(sorts.map((s, i) => (i === index ? { ...s, descending: !s.descending } : s)))}
                >
                  <Icon name="chevronDown" size={12} style={{ transform: level.descending ? undefined : "rotate(180deg)" }} />
                  {level.descending ? "Desc" : "Asc"}
                </Button>
                <Button
                  className="kx-sort-remove"
                  aria-label={`Remove sort by ${label(level.field)}`}
                  disabled={!allowEmpty && sorts.length === 1}
                  onClick={() => onChange(sorts.filter((_, i) => i !== index))}
                >
                  <Icon name="close" size={11} />
                </Button>
              </div>
            ))}
          </div>
          <hr />
          <Button disabled={!unused.length} onClick={() => onChange([...sorts, { field: unused[0][0], descending: false }])}>
            <Icon name="plus" size={13} /> Add sort level
          </Button>
          <p className="kx-menu-hint">Shift-click a column header to sort within a sort.</p>
        </>
      )}
    </Popover>
  );
}

export function DatabaseColumnMenu<T>({
  columns,
  settings,
  onChange,
  footer,
  indicateChanges = false,
}: {
  columns: DatabaseColumn<T>[];
  settings: DatabaseViewState;
  onChange: (patch: Partial<DatabaseViewState>) => void;
  footer?: ReactNode;
  indicateChanges?: boolean;
}) {
  const resolved = resolveColumns(columns, settings.columns);
  const changed = resolved.filter(column => column.hidden || column.pinned).length;
  const [dragging, setDragging] = useState<string>();
  const [over, setOver] = useState<number>();
  return (
    <Popover
      label="Columns"
      className="kx-columns-popover"
      active={indicateChanges && changed > 0}
      summary={
        <>
          <Icon name="columns" size={14} />
          <span data-ovf-label>Columns</span>
          {indicateChanges && changed > 0 && <span className="kx-count">{changed}</span>}
        </>
      }
    >
      {() => (
        <>
          {resolved.map((r, index) => (
            <label
              key={r.column.id}
              data-drop={dragging && over === index ? true : undefined}
              data-dragging={dragging === r.column.id || undefined}
              draggable
              onDragStart={(e) => {
                e.dataTransfer.effectAllowed = "move";
                e.dataTransfer.setData("text/plain", r.column.id);
                setDragging(r.column.id);
              }}
              onDragOver={(e) => {
                if (!dragging) return;
                e.preventDefault();
                const rect = e.currentTarget.getBoundingClientRect();
                setOver(e.clientY < rect.top + rect.height / 2 ? index : index + 1);
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (dragging && over !== undefined) onChange({ columns: moveColumn(resolved, dragging, over) });
                setDragging(undefined);
                setOver(undefined);
              }}
              onDragEnd={() => {
                setDragging(undefined);
                setOver(undefined);
              }}
            >
              <span className="kx-column-grip" aria-hidden="true">
                <Icon name="grip" size={12} />
              </span>
              <Input
                type="checkbox"
                aria-label={`Show ${r.column.label}`}
                checked={!r.hidden}
                onChange={(e) => onChange({ columns: updateColumn(resolved, r.column.id, { hidden: !e.target.checked }) })}
              />
              <span>{r.column.label}</span>
              <Button
                className="kx-column-pin"
                aria-label={`${r.pinned ? "Unpin" : "Pin"} ${r.column.label}`}
                aria-pressed={r.pinned}
                title={r.pinned ? "Unpin" : "Pin to the left"}
                onClick={(e) => {
                  e.preventDefault();
                  onChange({ columns: updateColumn(resolved, r.column.id, { pinned: !r.pinned }) });
                }}
              >
                <Icon name="pin" size={12} filled={r.pinned} />
              </Button>
              {r.column.onEdit && (
                <Button
                  title="Edit property"
                  aria-label={`Edit ${r.column.label} property`}
                  onClick={(e) => {
                    e.preventDefault();
                    r.column.onEdit?.();
                  }}
                >
                  <Icon name="chevronRight" size={11} />
                </Button>
              )}
            </label>
          ))}
          {footer && <hr />}
          {footer}
        </>
      )}
    </Popover>
  );
}

export interface DatabaseViewHandle {
  scrollToIndex: (index: number) => void;
  focus: () => void;
}
export interface RowState {
  selected: boolean;
  focused: boolean;
}

interface Props<T> {
  rows: T[];
  /** A host-backed view: row positions are virtual and only nearby rows are resident. */
  range?: { total: number; rowAt: (index: number) => T | undefined; groups?: RangeGroup[]; renderGroup?: (group: RangeGroup) => ReactNode; collapsedGroups?: ReadonlySet<string>; onToggleGroup?: (group: RangeGroup) => void };
  rowId: (row: T) => string;
  state: DatabaseViewState;
  onChange: (patch: Partial<DatabaseViewState>) => void;
  columns: DatabaseColumn<T>[];
  label: string;
  className?: string;
  /** Shown instead of rows when there are none. */
  empty?: ReactNode;
  isSelected: (row: T) => boolean;
  isFocused: (row: T) => boolean;
  onPointer: (row: T, event: React.MouseEvent) => void;
  onOpen: (row: T) => void;
  onDragStart?: (row: T, event: React.DragEvent) => void;
  onDrop?: (row: T, event: React.DragEvent) => void;
  onRowDragOver?: (row: T, event: React.DragEvent) => void;
  onDragEnd?: () => void;
  onRowContextMenu?: (row: T, event: React.MouseEvent) => void;
  dragHandleOnly?: boolean;
  tableFooter?: ReactNode;
  tableHeaderEnd?: ReactNode;
  /** Columns keep their widths and the table scrolls sideways, its first column pinned
   *  (user databases); otherwise columns give up width to fit the pane. */
  fixedColumns?: boolean;
  renameColumnId?: string;
  onColumnRenameStarted?: () => void;
  /** Extra attributes on each row or card (the item it shows, for previews and menus). */
  rowAttrs?: (row: T) => Record<string, string | undefined>;
  /** List layout: the row element itself, absolutely placed at `top`. */
  renderListRow: (row: T, top: number, state: RowState) => ReactNode;
  /** Let the shared view position and attach row interactions to list content. */
  managedListRows?: boolean;
  listRowHeight?: number;
  /** Grid layout: the card's cover and caption. */
  renderCard: (row: T, state: RowState) => ReactNode;
  cardSize?: { minWidth: number; height: number };
  /** The visible range changed (indices into `rows`), for paging and prefetch. */
  onRange?: (first: number, last: number) => void;
  /** Disjoint visible row spans, used when groups hide intervening rows. */
  onRanges?: (ranges: { offset: number; count: number }[]) => void;
  /** Grouped rows (they arrive ordered by group): each row's group, and its header. */
  groupOf?: (row: T) => string;
  renderGroup?: (key: string, row: T) => ReactNode;
  /** L11: one row's details open under it (list, table) or in a band after its line of cards
   *  (grid). Set it, with no `rowId`, to mark rows as expandable while none is open. Not with `range`. */
  expansion?: { rowId?: string; id: string; label?: string; render: (row: T) => ReactNode };
}

type Slot = ViewSlot;
const EXPANSION_ESTIMATE = 360;
// Table rows and group heads follow the mode's table row (--kx-row-h-table); these are fallbacks.

const TABLE_ROW = 34;
const CARD_MIN = 158;
const CARD_GAP = 20;
const CARD_HEIGHT = 286;
const GRID_PAD = 20;

function DatabaseViewInner<T>(
  {
    rows,
    range,
    rowId,
    state,
    onChange,
    columns,
    label,
    className = "kx-list",
    empty,
    isSelected,
    isFocused,
    onPointer,
    onOpen,
    onDragStart,
    onRowDragOver,
    onDrop,
    onDragEnd,
    onRowContextMenu,
    dragHandleOnly,
    tableFooter,
    tableHeaderEnd,
    fixedColumns = false,
    renameColumnId,
    onColumnRenameStarted,
    rowAttrs,
    renderListRow,
    managedListRows,
    listRowHeight: listRowHeightProp,
    renderCard,
    cardSize,
    onRange,
    onRanges,
    groupOf,
    renderGroup,
    expansion,
  }: Props<T>,
  ref: React.Ref<DatabaseViewHandle>,
) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const observer = new ResizeObserver(() => setWidth(el.clientWidth));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const layout = state.layout;
  const rowCount = range?.total ?? rows.length;
  const rowAt = (index: number) => range ? range.rowAt(index) : rows[index];
  const perRow = layout === "grid" ? Math.max(1, Math.floor((width - GRID_PAD * 2 + CARD_GAP) / ((cardSize?.minWidth ?? CARD_MIN) + CARD_GAP))) : 1;
  // L11: the open row (an index into `rows`), whose details follow it.
  const expandedId = expansion?.rowId;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const expanded = useMemo(() => (range || expandedId === undefined ? -1 : rows.findIndex((row) => rowId(row) === expandedId)), [rows, range, expandedId]);
  // With groups, a header slot goes before the first row of each; the open row's details after it.
  const slots = useMemo<Slot[] | undefined>(() => {
    if (range || (!groupOf && expanded < 0) || layout === "grid") return undefined;
    return listSlots(rows, groupOf, expanded);
  }, [rows, range, groupOf, layout, expanded]);
  const grid = useMemo(() => gridBand(rowCount, perRow, layout === "grid" ? expanded : -1), [rowCount, perRow, layout, expanded]);
  const rangeGroups = layout !== "grid" ? range?.groups ?? [] : [];
  const groupedLayout = useMemo(() => rangeLayout(rangeGroups, range?.collapsedGroups), [rangeGroups, range?.collapsedGroups]);
  const count = slots ? slots.length : layout === "grid" ? grid.count : rangeGroups.length ? groupedLayout.count : rowCount;
  // List rows default to the library row height of the theme's mode (--kx-row-h-library).
  const libraryRow = useTokenPx("--kx-row-h-library", 56);
  const listRowHeight = listRowHeightProp ?? libraryRow;
  const tableRow = useTokenPx("--kx-row-h-table", TABLE_ROW);
  const groupHead = tableRow;
  // S5: a shown column that wraps makes the table's rows tall enough for two lines.
  const wrapping = useMemo(() => resolveColumns(columns, state.columns).some((r) => !r.hidden && r.wrap && r.column.wrappable), [columns, state.columns]);
  const tableRowHeight = wrapping ? wrappedRowHeight(tableRow) : tableRow;
  const size = layout === "grid" ? (cardSize?.height ?? CARD_HEIGHT) : layout === "table" ? tableRowHeight : listRowHeight;
  const virtualizer = useVirtualizer({
    count,
    getScrollElement: () => scrollRef.current,
    estimateSize: (index) => slots?.[index]?.expand || (layout === "grid" && index === grid.band) ? EXPANSION_ESTIMATE : (slots?.[index]?.header !== undefined || (rangeGroups.length > 0 && groupedLayout.slotAt(index).kind === "group") ? groupHead : size),
    overscan: layout === "grid" ? 3 : 12,
    paddingStart: layout === "grid" ? 14 : 0,
    scrollMargin: 0,
  });
  useEffect(() => {
    virtualizer.measure();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout, perRow, size, groupHead, slots, grid, range?.groups, range?.collapsedGroups]);
  const slotOf = (index: number) => (slots ? Math.max(0, slots.findIndex((s) => s.header === undefined && !s.expand && s.row === index)) : rangeGroups.length ? groupedLayout.slotFor(index) : grid.slotOfLine(Math.floor(index / perRow)));
  useImperativeHandle(
    ref,
    () => ({
      scrollToIndex: (index) => virtualizer.scrollToIndex(slotOf(index), { align: "auto" }),
      focus: () => scrollRef.current?.focus(),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [virtualizer, perRow, slots, groupedLayout, grid],
  );
  const items = virtualizer.getVirtualItems();
  const rangeRow = (slot: number) => {
    const result = groupedLayout.slotAt(slot);
    return result.kind === "row" ? result.index : result.group.offset;
  };
  const first = !items.length ? 0 : slots ? (slots[items[0].index]?.row ?? 0) : rangeGroups.length ? rangeRow(items[0].index) : grid.line(items[0].index) * perRow;
  const last = !items.length ? -1 : slots ? (slots[items[items.length - 1].index]?.row ?? -1) : rangeGroups.length ? Math.min(rowCount - 1, rangeRow(items[items.length - 1].index)) : Math.min(rowCount - 1, (grid.line(items[items.length - 1].index) + 1) * perRow - 1);
  const visibleRanges: { offset: number; count: number }[] = [];
  if (rangeGroups.length) for (const item of items) {
    const entry = groupedLayout.slotAt(item.index);
    if (entry.kind !== "row") continue;
    const previous = visibleRanges.at(-1);
    if (previous && previous.offset + previous.count === entry.index) previous.count++;
    else visibleRanges.push({ offset: entry.index, count: 1 });
  }
  const rangesKey = JSON.stringify(visibleRanges);
  const latestRange = useRef({ onRange, onRanges });
  latestRange.current = { onRange, onRanges };
  useEffect(() => {
    if (rangeGroups.length && latestRange.current.onRanges) latestRange.current.onRanges(JSON.parse(rangesKey));
    else latestRange.current.onRange?.(first, last);
  }, [first, last, rangesKey, rangeGroups.length]);

  const resolved = useMemo(() => resolveColumns(columns, state.columns), [columns, state.columns]);
  const table = layout === "table";
  // In a table the columns give up width to fit the pane rather than scroll it sideways.
  const [resized, setResized] = useState<string>();
  const visible = useMemo(
    () => fixedColumns
      ? resolved.filter((r) => !r.hidden).map((r, index) => (index === 0 ? { ...r, pinned: true, held: !r.pinned } : r))
      : fitColumns(resolved.filter((r) => !r.hidden), table ? Math.max(0, width - (tableHeaderEnd ? 34 : 0)) : 0, (r) => r.column.id === resized),
    // A fixed table does not depend on the pane's width: resizing the window never moves a column.
    [resolved, table, fixedColumns ? 0 : width, resized, tableHeaderEnd, fixedColumns],
  );
  const tableWidth = visible.reduce((sum, r) => sum + r.width, 0) + (tableHeaderEnd ? 34 : 0);

  const keyboardRow = useRef(0);
  const pendingKeyboard = useRef<{ index: number; extend: boolean } | undefined>(undefined);
  const selectKeyboardRow = (index: number, extend: boolean) => {
    const row = rowAt(index);
    keyboardRow.current = index;
    virtualizer.scrollToIndex(slotOf(index), { align: "auto" });
    if (!row) { pendingKeyboard.current = { index, extend }; return; }
    pendingKeyboard.current = undefined;
    onPointer(row, { shiftKey: extend, metaKey: false, ctrlKey: false, preventDefault() {}, stopPropagation() {} } as React.MouseEvent);
  };
  useEffect(() => {
    const pending = pendingKeyboard.current;
    if (pending && scrollRef.current?.contains(document.activeElement) && rowAt(pending.index)) selectKeyboardRow(pending.index, pending.extend);
  });
  useNavigation(scrollRef, { perform(intent) {
    const root = scrollRef.current;
    if (!root) return false;
    if (intent.type === "move") return sendNavigationKey(root, ({ up: "ArrowUp", down: "ArrowDown", left: "ArrowLeft", right: "ArrowRight" })[intent.direction], { count: intent.count, shiftKey: intent.extend });
    if (intent.type === "edge") return sendNavigationKey(root, intent.end ? "End" : "Home", { shiftKey: intent.extend });
    if (intent.type === "open") { const row = rowAt(keyboardRow.current); if (row) onOpen(row); return true; }
    return false;
  } });
  const rowProps = (row: T, navigationIndex: number) => ({
    "data-navigation-index": navigationIndex,
    role: "option" as const,
    "aria-selected": isSelected(row),
    // X1: only rows in view are drawn; each says where it is among all of them.
    ...virtualA11y(navigationIndex, rowCount),
    "data-focused": isFocused(row),
    onMouseDown: (e: React.MouseEvent) => { keyboardRow.current = navigationIndex; onPointer(row, e); },
    onDoubleClick: () => onOpen(row),
    draggable: !!onDragStart && !dragHandleOnly,
    onContextMenu: onRowContextMenu ? (e: React.MouseEvent) => onRowContextMenu(row, e) : undefined,
    onDragStart: onDragStart ? (e: React.DragEvent) => onDragStart(row, e) : undefined,
    onDragEnd: onDragEnd ? () => onDragEnd() : undefined,
    onDragOver: onDrop ? (e: React.DragEvent) => { e.preventDefault(); onRowDragOver?.(row, e); } : undefined,
    onDrop: onDrop ? (e: React.DragEvent) => onDrop(row, e) : undefined,
    ...rowAttrs?.(row),
    ...expandAttrs(row),
  });
  // L11: an expandable row says whether its details are open and which region holds them.
  const expandAttrs = (row: T): Record<string, string | undefined> => {
    if (!expansion) return {};
    const open = rowId(row) === expansion.rowId;
    return { "aria-expanded": String(open), "aria-controls": open ? expansion.id : undefined };
  };
  const details = (row: T, start: number, index: number, extra?: { className?: string; notch?: number }) => expansion && (
    <div
      key={`expansion:${rowId(row)}`}
      id={expansion.id}
      className={`kx-db-expansion${extra?.className ? ` ${extra.className}` : ""}`}
      role="region"
      aria-label={expansion.label}
      data-index={index}
      ref={virtualizer.measureElement}
      style={{ transform: `translateY(${start}px)`, width: table ? tableWidth : undefined, ...(extra?.notch !== undefined ? ({ "--kx-notch": extra.notch } as CSSProperties) : {}) }}
    >
      <div className="kx-db-expansion-inner">{expansion.render(row)}</div>
    </div>
  );

  // Table rows are memoised (scrolling redraws only the rows that came into view); their
  // handlers reach the latest props through this ref.
  const latestRow = useRef<RowHandlers<T>>(null as unknown as RowHandlers<T>);
  latestRow.current = { onPointer, onOpen, onDragStart, onDragEnd, onDrop, onRowDragOver, onRowContextMenu, keyboardRow };
  const template = gridTemplate(visible, !!tableHeaderEnd);
  const rowFlags = { draggable: !!onDragStart && !dragHandleOnly, drag: !!onDragStart, dragEnd: !!onDragEnd, drop: !!onDrop, menu: !!onRowContextMenu };

  return (
    <div
      className={className}
      ref={scrollRef}
      tabIndex={0}
      role="listbox"
      aria-label={label}
      aria-multiselectable
      onKeyDown={event => {
        // Moving through rows or typing in a cell: background work gives way (throttled).
        reportUserBusy();
        if (event.defaultPrevented || isEditable(event.target) || event.metaKey || event.ctrlKey || event.altKey) return;
        const row = (event.target as HTMLElement).closest<HTMLElement>("[data-navigation-index]");
        const current = row ? Number(row.dataset.navigationIndex) : keyboardRow.current;
        const count = (event.nativeEvent as KeyboardEvent & { navigationCount?: number }).navigationCount ?? 1;
        const delta = event.key === "ArrowDown" ? count : event.key === "ArrowUp" ? -count : 0;
        if (delta || event.key === "Home" || event.key === "End") {
          event.preventDefault();
          const next = event.key === "Home" ? 0 : event.key === "End" ? rowCount - 1 : boundedIndex(current, delta, rowCount);
          if (rowCount) selectKeyboardRow(next, event.shiftKey);
        } else if (event.key === "Enter" && (event.target === event.currentTarget || event.target === row)) {
          const value = rowAt(current); if (value) { event.preventDefault(); onOpen(value); }
        }
      }}
      data-layout={layout}
      // Scrolled sideways: the pinned columns draw their edge over what passes under them.
      onScroll={(event) => {
        reportUserBusy();
        event.currentTarget.toggleAttribute("data-scrolled-x", event.currentTarget.scrollLeft > 0);
      }}
    >
      {!rowCount && empty && !(range && (table || (layout === "list" && managedListRows))) ? (
        empty
      ) : (
        <>
          {table && <TableHead resolved={resolved} visible={visible} width={tableWidth} sorts={state.sorts} onChange={onChange} onResized={setResized} headerEnd={tableHeaderEnd} renameColumnId={renameColumnId} onRenameStarted={onColumnRenameStarted} />}
          {!rowCount && empty}
          <div className="kx-db-body" style={{ height: virtualizer.getTotalSize(), width: table ? tableWidth : undefined, ...(table && wrapping ? ({ "--kx-row-h-table": `${tableRowHeight}px` } as CSSProperties) : {}) }}>
            {items.map((item) => {
              if (layout === "grid") {
                if (item.index === grid.band) {
                  const row = rowAt(expanded);
                  return row ? details(row, item.start, item.index, { className: "is-band", notch: (grid.column + 0.5) / perRow }) : null;
                }
                const line = grid.line(item.index);
                const slice = Array.from({ length: perRow }, (_, i) => rowAt(line * perRow + i)).filter((row): row is T => row !== undefined);
                return (
                  <div
                    key={item.key}
                    className="kx-db-grid-row"
                    style={{ transform: `translateY(${item.start}px)`, gridTemplateColumns: `repeat(${perRow}, minmax(0, 1fr))`, height: cardSize ? size - CARD_GAP : undefined }}
                  >
                    {slice.map((row, index) => (
                      <div key={rowId(row)} className="kx-db-card" {...rowProps(row, line * perRow + index)}>
                        {renderCard(row, { selected: isSelected(row), focused: isFocused(row) })}
                      </div>
                    ))}
                  </div>
                );
              }
              if (rangeGroups.length) {
                const entry = groupedLayout.slotAt(item.index);
                if (entry.kind === "group") return <div key={`group:${item.index}`} className="kx-db-group-head" role="presentation" style={{ transform: `translateY(${item.start}px)`, height: groupHead, width: table ? tableWidth : undefined }}>
                  {range?.onToggleGroup ? <Button type="button" className="kx-db-group-toggle" aria-expanded={!range.collapsedGroups?.has(rangeGroupKey(entry.group.value))} onClick={() => range.onToggleGroup?.(entry.group)}>
                    <Icon name={range.collapsedGroups?.has(rangeGroupKey(entry.group.value)) ? "chevronRight" : "chevronDown"} size={14} />
                    {range.renderGroup ? range.renderGroup(entry.group) : String(entry.group.value ?? "Empty")}
                    <span className="kx-count">{entry.group.count}</span>
                  </Button> : <>{range?.renderGroup ? range.renderGroup(entry.group) : String(entry.group.value ?? "Empty")} <span className="kx-count">{entry.group.count}</span></>}
                </div>;
              }
              const slot = slots?.[item.index];
              const navigationIndex = slot ? slot.row : rangeGroups.length ? rangeRow(item.index) : item.index;
              const row = rowAt(navigationIndex);
              if (!row) return null;
              if (slot?.expand) return details(row, item.start, item.index);
              if (slot?.header !== undefined)
                return (
                  <div key={`group:${slot.header}`} className="kx-db-group-head" role="presentation" style={{ transform: `translateY(${item.start}px)`, height: groupHead, width: table ? tableWidth : undefined }}>
                    {renderGroup ? renderGroup(slot.header, row) : slot.header}
                  </div>
                );
              if (layout === "list") return managedListRows
                ? <div key={rowId(row)} className="kx-table-row key-db-list-row" {...rowProps(row, navigationIndex)} style={{ transform: `translateY(${item.start}px)`, height: listRowHeight }}>{renderListRow(row, item.start, { selected: isSelected(row), focused: isFocused(row) })}</div>
                : <ListSlot key={rowId(row)}>{renderListRow(row, item.start, { selected: isSelected(row), focused: isFocused(row) })}</ListSlot>;
              return (
                <TableRow<T>
                  key={rowId(row)}
                  row={row}
                  navigationIndex={navigationIndex}
                  setSize={rowCount}
                  start={item.start}
                  selected={isSelected(row)}
                  focused={isFocused(row)}
                  attrs={expansion ? { ...rowAttrs?.(row), ...expandAttrs(row) } : rowAttrs?.(row)}
                  visible={visible}
                  template={template}
                  flags={rowFlags}
                  latest={latestRow}
                />
              );
            })}
          </div>
          {(table || (layout === "list" && managedListRows)) && tableFooter}
        </>
      )}
    </div>
  );
}

const ListSlot = ({ children }: { children: ReactNode }) => <>{children}</>;

interface RowHandlers<T> {
  onPointer: (row: T, event: React.MouseEvent) => void;
  onOpen: (row: T) => void;
  onDragStart?: (row: T, event: React.DragEvent) => void;
  onDragEnd?: () => void;
  onDrop?: (row: T, event: React.DragEvent) => void;
  onRowDragOver?: (row: T, event: React.DragEvent) => void;
  onRowContextMenu?: (row: T, event: React.MouseEvent) => void;
  keyboardRow: React.MutableRefObject<number>;
}
interface TableRowProps<T> {
  row: T;
  navigationIndex: number;
  /** X1: how many rows there are, drawn or not. */
  setSize: number;
  start: number;
  selected: boolean;
  focused: boolean;
  attrs?: Record<string, string | undefined>;
  visible: ResolvedColumn<DatabaseColumn<T>>[];
  template: string;
  flags: { draggable: boolean; drag: boolean; dragEnd: boolean; drop: boolean; menu: boolean };
  latest: React.MutableRefObject<RowHandlers<T>>;
}
const sameAttrs = (a?: Record<string, string | undefined>, b?: Record<string, string | undefined>) => {
  if (a === b) return true;
  const ka = Object.keys(a ?? {}), kb = Object.keys(b ?? {});
  return ka.length === kb.length && ka.every((k) => a?.[k] === b?.[k]);
};
/** One table row. It redraws only when its row, place, state or columns change, so a scroll
 *  frame draws just the rows that came into view. */
/** Whether the pointer or focus is in this table row. Cells draw their hover-only controls (the
 *  row's grip and open buttons, each cell's link button) only then: a scrolled-in row is a quarter
 *  fewer elements to style. Outside a table (no row) it is always true. */
export const RowHot = createContext(true);

/** S5: how long the pointer rests on a cell before its preview opens. */
export const HOVER_PREVIEW_MS = 700;
let hoverTimer: ReturnType<typeof setTimeout> | undefined;
/** Pointer handlers that run `open` once the pointer has rested on the element (a button press
 *  or leaving cancels it). */
export function hoverPreview(open: (el: HTMLElement) => void) {
  const cancel = () => {
    if (hoverTimer) clearTimeout(hoverTimer);
    hoverTimer = undefined;
  };
  return {
    onPointerEnter: (e: { currentTarget: HTMLElement; pointerType?: string }) => {
      cancel();
      if (e.pointerType && e.pointerType !== "mouse") return;
      const el = e.currentTarget;
      hoverTimer = setTimeout(() => {
        hoverTimer = undefined;
        if (el.isConnected) open(el);
      }, HOVER_PREVIEW_MS);
    },
    onPointerLeave: cancel,
    onPointerDown: cancel,
  };
}

const TableRow = memo(function TableRow<T>({ row, navigationIndex, setSize, start, selected, focused, attrs, visible, template, flags, latest }: TableRowProps<T>) {
  const on = () => latest.current;
  const [pointer, setPointer] = useState(false);
  const [focusIn, setFocusIn] = useState(false);
  const hot = pointer || focusIn || focused;
  return (
    <RowHot.Provider value={hot}>
    <div
      onPointerEnter={() => setPointer(true)}
      onPointerLeave={() => setPointer(false)}
      onFocus={() => setFocusIn(true)}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocusIn(false); }}
      className="kx-table-row"
      data-navigation-index={navigationIndex}
      role="option"
      aria-selected={selected}
      {...virtualA11y(navigationIndex, setSize)}
      data-focused={focused}
      onMouseDown={(e) => { on().keyboardRow.current = navigationIndex; on().onPointer(row, e); }}
      onDoubleClick={() => on().onOpen(row)}
      draggable={flags.draggable}
      onContextMenu={flags.menu ? (e) => on().onRowContextMenu?.(row, e) : undefined}
      onDragStart={flags.drag ? (e) => on().onDragStart?.(row, e) : undefined}
      onDragEnd={flags.dragEnd ? () => on().onDragEnd?.() : undefined}
      onDragOver={flags.drop ? (e) => { e.preventDefault(); on().onRowDragOver?.(row, e); } : undefined}
      onDrop={flags.drop ? (e) => on().onDrop?.(row, e) : undefined}
      {...attrs}
      style={{ transform: `translateY(${start}px)`, gridTemplateColumns: template }}
    >
      {visible.map((r) => (
        <span
          key={r.column.id}
          className={`kx-db-cell${r.column.numeric ? " kx-cell-number" : ""}${r.wrap && r.column.wrappable ? " is-wrapped" : ""}`}
          data-pinned={r.pinned || undefined}
          data-column={r.column.id}
          style={r.pinned ? { left: pinnedLeft(visible, r) } : undefined}
          {...(r.preview && r.column.preview ? hoverPreview((el) => r.column.preview!(row, el)) : {})}
        >
          {r.column.render(row)}
        </span>
      ))}
    </div>
    </RowHot.Provider>
  );
}, (a, b) =>
  a.row === b.row && a.navigationIndex === b.navigationIndex && a.start === b.start && a.selected === b.selected && a.focused === b.focused &&
  a.visible === b.visible && a.template === b.template && a.latest === b.latest && sameAttrs(a.attrs, b.attrs) &&
  a.flags.draggable === b.flags.draggable && a.flags.drag === b.flags.drag && a.flags.dragEnd === b.flags.dragEnd && a.flags.drop === b.flags.drop && a.flags.menu === b.flags.menu,
) as <T>(props: TableRowProps<T>) => ReactNode;

export const DatabaseView = forwardRef(DatabaseViewInner) as <T>(
  props: Props<T> & { ref?: React.Ref<DatabaseViewHandle> },
) => ReturnType<typeof DatabaseViewInner>;

const gridTemplate = <C,>(visible: ResolvedColumn<DatabaseColumn<C>>[], headerEnd = false) => `${visible.map((r) => `${r.width}px`).join(" ")} ${headerEnd ? "34px" : "minmax(0, 1fr)"}`;
const pinnedLeft = <C,>(visible: ResolvedColumn<DatabaseColumn<C>>[], column: ResolvedColumn<DatabaseColumn<C>>) =>
  visible.slice(0, visible.indexOf(column)).reduce((sum, r) => sum + (r.pinned ? r.width : 0), 0);

/** Header cells: click to sort (Shift adds a level), drag to reorder, drag the edge to resize. */
function TableHead<T>({
  resolved,
  visible,
  width,
  sorts,
  onChange,
  onResized,
  headerEnd,
  renameColumnId,
  onRenameStarted,
}: {
  resolved: ResolvedColumn<DatabaseColumn<T>>[];
  visible: ResolvedColumn<DatabaseColumn<T>>[];
  width: number;
  sorts: SortLevel[];
  onChange: (patch: Partial<DatabaseViewState>) => void;
  /** A column resized by hand: fitting the pane leaves its width as set. */
  onResized?: (id: string) => void;
  headerEnd?: ReactNode;
  renameColumnId?: string;
  onRenameStarted?: () => void;
}) {
  const cells = useRef<Record<string, HTMLElement | null>>({});
  const [drag, setDrag] = useState<{ id: string; drop: number; offset: number }>();
  const [resizing, setResizing] = useState<{ id: string; width: number }>();
  const [menu, setMenu] = useState<{ id: string; x: number; y: number; anchor?: Element }>();
  const [renaming, setRenaming] = useState<string>();
  const [name, setName] = useState("");
  const renameInput = useRef<HTMLInputElement>(null);
  const cancelledRename = useRef(false);
  const startRename = (column: DatabaseColumn<T>) => {
    cancelledRename.current = false;
    setName(column.label);
    setRenaming(column.id);
  };
  useEffect(() => {
    if (!renameColumnId) return;
    const column = resolved.find(item => item.column.id === renameColumnId)?.column;
    if (column?.onRename) { startRename(column); onRenameStarted?.(); }
  }, [renameColumnId, resolved]);
  useEffect(() => { if (renaming) { renameInput.current?.focus(); renameInput.current?.select(); } }, [renaming]);
  const finishRename = (column: DatabaseColumn<T>) => {
    if (!cancelledRename.current && name.trim() && name.trim() !== column.label) column.onRename?.(name.trim());
    setRenaming(undefined);
  };
  const live = resizing ? visible.map((r) => (r.column.id === resizing.id ? { ...r, width: resizing.width } : r)) : visible;

  // Index into `resolved` (the full order) that a drop at x lands before.
  const dropIndex = (x: number) => {
    for (const r of visible) {
      const rect = cells.current[r.column.id]?.getBoundingClientRect();
      if (rect && x < rect.left + rect.width / 2) return resolved.findIndex((c) => c.column.id === r.column.id);
    }
    return resolved.length;
  };

  // The whole gesture runs on window listeners and ends however the pointer is released
  // (outside the window, lost capture, blur), so a header never stays pressed or dragged.
  const startDrag = (r: ResolvedColumn<DatabaseColumn<T>>, e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest(".kx-db-resize, .kx-db-head-menu")) return;
    const startX = e.clientX;
    const shift = e.shiftKey;
    let moved = false;
    const finish = (commit: boolean, x?: number) => {
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", cancel, true);
      window.removeEventListener("blur", cancel);
      window.removeEventListener("keydown", escape, true);
      setDrag(undefined);
      if (!commit) return;
      if (moved && x !== undefined) onChange({ columns: moveColumn(resolved, r.column.id, dropIndex(x)) });
      else if (!moved && r.column.sortField) onChange({ sorts: clickSort(sorts, r.column.sortField, shift, r.column.sortField === "added") });
    };
    const move = (ev: PointerEvent) => {
      // A release we never saw (outside the window) ends the drag on the next move, moving nothing.
      if (!(ev.buttons & 1)) return finish(false);
      if (!moved && Math.abs(ev.clientX - startX) < 4) return;
      moved = true;
      setDrag({ id: r.column.id, drop: dropIndex(ev.clientX), offset: ev.clientX - startX });
    };
    const up = (ev: PointerEvent) => finish(true, ev.clientX);
    const cancel = () => finish(false);
    const escape = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") finish(false);
    };
    window.addEventListener("pointermove", move, true);
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", cancel, true);
    window.addEventListener("blur", cancel);
    window.addEventListener("keydown", escape, true);
  };

  const startResize = (r: ResolvedColumn<DatabaseColumn<T>>, e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    let next = r.width;
    const move = (ev: PointerEvent) => {
      if (!(ev.buttons & 1)) return end();
      next = Math.max(56, Math.min(900, r.width + ev.clientX - startX));
      setResizing({ id: r.column.id, width: next });
    };
    const end = () => {
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerup", end, true);
      window.removeEventListener("pointercancel", end, true);
      window.removeEventListener("blur", end);
      setResizing(undefined);
      if (next !== r.width) {
        onResized?.(r.column.id);
        onChange({ columns: updateColumn(resolved, r.column.id, { width: next }) });
      }
    };
    window.addEventListener("pointermove", move, true);
    window.addEventListener("pointerup", end, true);
    window.addEventListener("pointercancel", end, true);
    window.addEventListener("blur", end);
  };

  const menuColumn = menu && resolved.find((r) => r.column.id === menu.id);
  const set = (id: string, patch: Parameters<typeof updateColumn>[2]) => onChange({ columns: updateColumn(resolved, id, patch) });
  const sortBy = (field: string, descending: boolean, additive: boolean) =>
    onChange({ sorts: additive ? [...sorts.filter((s) => s.field !== field), { field, descending }] : [{ field, descending }] });

  return (
    <div className="kx-table-head" role="row" style={{ gridTemplateColumns: gridTemplate(live, !!headerEnd), width }} data-dragging={drag ? true : undefined}>
      {live.map((r) => {
        const level = r.column.sortField ? sorts.findIndex((s) => s.field === r.column.sortField) : -1;
        const index = resolved.findIndex((c) => c.column.id === r.column.id);
        return (
          <div
            key={r.column.id}
            ref={(el) => {
              cells.current[r.column.id] = el;
            }}
            role="columnheader"
            className="kx-db-head-cell"
            aria-sort={level === 0 ? (sorts[0].descending ? "descending" : "ascending") : undefined}
            data-sorted={level >= 0 || undefined}
            data-pinned={r.pinned || undefined}
            data-dragging={drag?.id === r.column.id || undefined}
            data-drop-before={drag && drag.id !== r.column.id && drag.drop === index ? true : undefined}
            style={{
              left: r.pinned ? pinnedLeft(live, r) : undefined,
              transform: drag?.id === r.column.id ? `translateX(${drag.offset}px)` : undefined,
            }}
            title={r.column.sortField ? `Sort by ${r.column.label} · Shift-click to sort within the current sort · drag to move` : "Drag to move"}
            onPointerDown={(e) => startDrag(r, e)}
            onContextMenu={(e) => {
              e.preventDefault();
              setMenu({ id: r.column.id, x: e.clientX, y: e.clientY });
            }}
          >
            {r.pinned && !(r as { held?: boolean }).held && <Icon name="pin" size={10} filled className="kx-db-pin-mark" />}
            <span className="kx-db-head-label">
              {r.column.icon && <Icon name={r.column.icon} size={11} className="kx-db-head-icon" />}
              {r.column.mark}
              {renaming === r.column.id ? <Input ref={renameInput} aria-label={`Rename ${r.column.label}`} value={name}
                onPointerDown={event => event.stopPropagation()} onChange={event => setName(event.target.value)} onBlur={() => finishRename(r.column)}
                onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); finishRename(r.column); } else if (event.key === "Escape") { event.preventDefault(); cancelledRename.current = true; setRenaming(undefined); } }} /> : r.column.label}
            </span>
            {level >= 0 && (
              <span className="kx-db-sort-mark">
                <Icon name="chevronDown" size={10} style={{ transform: sorts[level].descending ? undefined : "rotate(180deg)" }} />
                {sorts.length > 1 && <small>{level + 1}</small>}
              </span>
            )}
            <Button
              className="kx-db-head-menu"
              aria-label={`${r.column.label} column options`}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                setMenu(menu?.id === r.column.id ? undefined : { id: r.column.id, x: rect.left, y: rect.bottom + 4, anchor: e.currentTarget });
              }}
            >
              <Icon name="chevronDown" size={10} />
            </Button>
            <span
              className="kx-db-resize"
              role="separator"
              aria-orientation="vertical"
              aria-label={`Resize ${r.column.label} column`}
              aria-valuenow={r.width}
              tabIndex={0}
              onPointerDown={(e) => startResize(r, e)}
              onDoubleClick={() => set(r.column.id, { width: r.column.width })}
              onKeyDown={(e) => {
                if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
                  e.preventDefault();
                  set(r.column.id, { width: r.width + (e.key === "ArrowLeft" ? -20 : 20) });
                }
              }}
            />
          </div>
        );
      })}
      {headerEnd}
      {drag && drag.drop === resolved.length && <span className="kx-db-drop-end" />}
      {menu && menuColumn && (
        <ContextMenu x={menu.x} y={menu.y} anchor={menu.anchor} onClose={() => setMenu(undefined)} label={`${menuColumn.column.label} column`}>
          {(close) => {
            const field = menuColumn.column.sortField;
            const item = (text: string, icon: IconName, run: () => void, disabled = false) => (
              <Button
                key={text}
                role="menuitem"
                disabled={disabled}
                onClick={() => {
                  run();
                  close();
                }}
              >
                <Icon name={icon} size={13} />
                {text}
              </Button>
            );
            return [
              menuColumn.column.onRename && item("Rename", "text", () => startRename(menuColumn.column)),
              menuColumn.column.onType && item("Type", "list", () => menuColumn.column.onType?.({ x: menu.x, y: menu.y })),
              field && item("Sort ascending", "arrowUp", () => sortBy(field, false, false)),
              field && item("Sort descending", "arrowDown", () => sortBy(field, true, false)),
              field && sorts.length > 0 && !(sorts.length === 1 && sorts[0].field === field) && item("Then sort by this", "sort", () => sortBy(field, false, true)),
              menuColumn.column.onFilter && item("Filter", "filter", () => menuColumn.column.onFilter?.()),
              menuColumn.column.onLookup && item("Lookup field", "search", () => menuColumn.column.onLookup?.({ x: menu.x, y: menu.y })),
              field && <hr key="sort-rule" />,
              menuColumn.column.wrappable && item(menuColumn.wrap ? "Don't wrap text" : "Wrap text", "text", () => set(menuColumn.column.id, { wrap: !menuColumn.wrap })),
              menuColumn.column.preview && item(menuColumn.preview ? "Don't preview on hover" : "Preview on hover", "quickLook", () => set(menuColumn.column.id, { preview: !menuColumn.preview })),
              item(menuColumn.pinned ? "Unpin column" : "Pin column", "pin", () => set(menuColumn.column.id, { pinned: !menuColumn.pinned })),
              item("Hide column", "eyeOff", () => set(menuColumn.column.id, { hidden: true }), visible.length <= 1),
              item("Reset width", "columns", () => set(menuColumn.column.id, { width: menuColumn.column.width })),
              menuColumn.column.onEdit && item(menuColumn.column.editLabel ?? "Edit property…", "gear", () => menuColumn.column.onEdit?.()),
              menuColumn.column.onDelete && item("Delete", "trash", () => menuColumn.column.onDelete?.()),
            ];
          }}
        </ContextMenu>
      )}
    </div>
  );
}

