import { nestedDropZone, prepareNestedDrop, type NestedDrop } from "./database-nested-drag-model";
import { toast } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import { DatabaseProgress } from "./DatabaseProgress";
import { Button, EmptyState } from "@key/design-system";
import { useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ContextMenu, type DatabaseColumn, DatabaseView, RowHot } from "../../../apps/key-office/apps/key/src/renderer/DatabaseView";
import { type DatabaseClient, databaseCommands, type DatabaseRef, type DatabaseRow, type ResolvedDatabaseRef } from "../../../apps/key-office/apps/key/src/renderer/database-client";
import { DatabaseCell } from "./DatabaseCell";
import { DatabaseNewRow } from "./DatabaseNewRow";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { stepJournal } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
import { type CellPosition, moveCell } from "./database-cell-model";
import {
  prepareAdjacentDatabaseRow,
  prepareInsertDatabaseRow,
  prepareMoveDatabaseRow,
  selectDatabaseRow,
} from "./database-rows-model";
import { columnOfType, columnTypeIcon, createDatabaseOption, removeColumnFromView } from "./database-column-model";
import { groupLabel, setGroupCollapsed, setRowCollapsed, viewSpec } from "./database-view-spec";
import { rangeGroupKey } from "../../../apps/key-office/apps/key/src/renderer/database-range-model";
import { DatabaseViewTabs } from "./DatabaseViewTabs";
import { DatabaseTables, addTableBeside } from "./DatabaseTables";
import { DatabaseViewNameSheet } from "./DatabaseViewNameSheet";
import { DatabaseLayoutSheet } from "./DatabaseLayoutSheet";
import { DatabaseBoard } from "./DatabaseBoard";
import { DatabaseCalendarView } from "./DatabaseCalendarView";
import { DatabaseTimeline } from "./DatabaseTimeline";
import { UserDatabaseToolbar } from "./DatabaseToolbar";
import { useStatusItems } from "../../../apps/key-office/apps/key/src/renderer/status-bar";
import { DatabaseAutoAddSheet, DatabaseBoundSheet } from "./DatabaseBoundSheet";
import { AdoptTypeSheet } from "./SharedTypeSheets";
import { AddTemplateSheet } from "./TemplateSheets";
import { useCommands } from "../../../apps/key-office/apps/key/src/renderer/commands/useCommands";
import { DatabaseRowPeek } from "./DatabaseRowPeek";
import { ItemPeek, ItemViewDrawer } from "./DatabaseItemView";
import type { DatabaseFilter } from "../../../apps/key-office/apps/key/src/renderer/database-client";
import { DatabaseOptionsSheet, hasColumnSettings } from "./DatabaseOptionsSheet";
import { DatabaseColumnTypeMenu } from "./DatabaseColumnTypeMenu";
import { loadPluginFields, pluginFieldColumn } from "./database-plugin-fields";
import FormulaBuilder from "../../../apps/key-office/apps/key/src/renderer/FormulaBuilder";
import { GlobalDrawer } from "../../../apps/key-office/apps/key/src/renderer/GlobalDrawer";
import { DatabaseRollupSheet } from "./DatabaseRollupSheet";
import { DatabaseLookupMenu } from "./DatabaseLookupMenu";
import type { DatabaseColumn as StoredColumn } from "../../../apps/key-office/apps/key/src/renderer/database-client";
import { resolveColumns, updateColumn } from "../../../apps/key-office/apps/key/src/renderer/database-view-model";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import type { RecordItem } from "../../../apps/key-office/apps/key/src/renderer/WorkspaceContent";
import { useDatabaseTable } from "./useDatabaseTable";
import "./user-database.css";
import { useTokenPx } from "../../../apps/key-office/apps/key/src/renderer/theme/token-px";

/** A new column's width by what it holds (a view's saved widths win). */
function defaultColumnWidth(type: string, title: boolean) {
  if (title) return 280;
  return ({ checkbox: 96, number: 128, date: 144, createdAt: 160, updatedAt: 160, relation: 240, url: 200, text: 240 } as Record<string, number>)[type] ?? 176;
}

/** Table records have a host schema; legacy saved views stay in WorkspaceContent. */
export default function UserDatabasePage(
  { record, workspaceId, invoke, on, visible, focused = visible, reveal, viewId: paneId }: {
    record: RecordItem;
    workspaceId: string;
    invoke: Invoke;
    on: (event: string, callback: (value: unknown) => void) => () => void;
    visible: boolean;
    focused?: boolean;
    reveal?: { rowId: string; token: string };
    viewId?: string;
  },
) {
  const [position, setPosition] = useState<CellPosition>({ row: 0, column: 0 });
  // List rows are table rows of the mode (--kx-row-h-table).
  const tableRow = useTokenPx("--kx-row-h-table", 34);
  const reportError = (message = "Could not update the database. Try again.") => toast(message);
  const {
    client,
    selected,
    savedView,
    viewId,
    setViewId,
    operators,
    search,
    setSearch,
    revealAll,
    setRevealAll,
    viewRef,
    selectionAnchor,
    selectionTokens,
    selectionRequest,
    view,
    total,
    commands,
    viewState,
    spec,
    specKey,
    collapsed,
    replaceSelection,
    selectRange,
    saveView,
    updateView,
  } = useDatabaseTable({ databaseId: record.id, workspaceId, invoke, on, focused, visible, reportError });
  const [nestedDrop, setNestedDrop] = useState<{ id: string; zone: NestedDrop; depth: number }>();
  const [newRow, setNewRow] = useState<string>();
  const [rowMenu, setRowMenu] = useState<
    { id: string; token: ReturnType<DatabaseClient["watchToken"]>; x: number; y: number }
  >();
  const [columnEditor, setColumnEditor] = useState<StoredColumn>();
  const [columnPicker, setColumnPicker] = useState<{ x: number; y: number; column?: StoredColumn }>();
  // The column picker's "Plugin fields": the installed plugins' queryable fields.
  const pluginFields = useMemo(() => () => loadPluginFields(workspaceId), [workspaceId]);
  const [computedEditor, setComputedEditor] = useState<{ column: StoredColumn; creating: boolean }>();
  const formulaDatabase = useMemo(() => computedEditor && client?.schema ? { id: record.id, columnId: computedEditor.creating ? undefined : computedEditor.column.id, columns: client.schema.columns } : undefined, [computedEditor, client?.schema, record.id]);
  const [lookupPicker, setLookupPicker] = useState<{ x: number; y: number; column: StoredColumn }>();
  const [renameColumnId, setRenameColumnId] = useState<string>();
  const [filterRequest, setFilterRequest] = useState<{ columnId: string; token: number }>();
  const [viewDialog, setViewDialog] = useState(false);
  const [layoutView, setLayoutView] = useState<Record<string, unknown>>();
  const [boundOpen, setBoundOpen] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  // B3: the shared type this database adopts, and its columns for each field.
  const [adoptOpen, setAdoptOpen] = useState(false);
  // B4: the template each new row makes.
  const [ruleOpen, setRuleOpen] = useState(false);
  const [peek, setPeek] = useState<{ id: string; index: number }>();
  // The database's settings sheets: its options menu, and Library › Shared Type… while it is in front.
  const databaseSettings = useMemo(() => [{ label: "Shared Type…", run: () => setAdoptOpen(true) }, { label: "When a Row Is Added…", run: () => setRuleOpen(true) }], []);
  useCommands([
    { id: "database.adopt-type", title: "This database’s shared type…", category: "Database", keywords: "adopt shared type fields columns map", run: () => setAdoptOpen(true) },
    { id: "database.add-template-rule", title: "When a row is added to this database…", category: "Database", keywords: "template new row rule make tasks automatically", run: () => setRuleOpen(true) },
  ]);
  const [itemView, setItemView] = useState<DatabaseRef>();
  const [highlighted, setHighlighted] = useState<string>();
  const [revealScroll, setRevealScroll] = useState<number>();
  const filterRequestSequence = useRef(0);
  const dragging = useRef<
    {
      id: string;
      token: ReturnType<DatabaseClient["watchToken"]>;
      fallback?: { row: DatabaseRow; refs: ResolvedDatabaseRef[] };
    } | null
  >(null);
  const page = useRef<HTMLElement>(null);
  const indexedRows = useRef(new WeakMap<DatabaseRow, DatabaseRow & { index: number; refs: ResolvedDatabaseRef[] }>());
  const focus = useRef<CellPosition | null>(null);
  const lastInserted = useRef<string | undefined>(undefined);
  const handledReveal = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (visible) return;
    if (client && rowMenu) client.unwatchToken(rowMenu.token);
    if (client && dragging.current) client.unwatchToken(dragging.current.token);
    dragging.current = null;
    setRowMenu(undefined);
    setNestedDrop(undefined);
  }, [visible, client]);
  useEffect(() => {
    if (!focus.current) return;
    const target = page.current?.querySelector<HTMLElement>(
      `[data-db-row="${focus.current.row}"][data-db-column="${focus.current.column}"]`,
    );
    if (target) {
      target.focus();
      focus.current = null;
    }
  });
  useStatusItems(
    paneId,
    total === undefined ? [] : [{
      id: "database-rows",
      label: `${total.toLocaleString()} ${total === 1 ? "row" : "rows"}`,
      text: true,
      priority: 35,
    }],
  );
  const rowAction = async (operation: () => Promise<unknown>) => {
    try {
      await operation();
    } catch {
      reportError();
    }
  };
  useEffect(() => {
    if (!visible || !client?.schema || total === undefined || !reveal || handledReveal.current === reveal.token) return;
    if (client.schema.views.length && (!savedView || savedView.id !== viewId)) return;
    let active = true;
    void databaseCommands(workspaceId).rowPosition(record.id, reveal.rowId, spec).then((index) => {
      if (!active) return;
      if (index === null && !revealAll && specKey !== "{}") {
        setRevealAll(true);
        return;
      }
      handledReveal.current = reveal.token;
      if (index === null) {
        reportError("This database row no longer exists.");
        return;
      }
      setHighlighted(reveal.rowId);
      setPosition({ row: index, column: 0 });
      client.setViewport(spec, index, 40, focused ? "foreground" : "visible");
      setRevealScroll(index);
    }).catch(() => {
      if (active) reportError();
    });
    return () => {
      active = false;
    };
  }, [
    client,
    client?.schema,
    total === undefined,
    reveal?.token,
    specKey,
    savedView?.id,
    viewId,
    invoke,
    workspaceId,
    record.id,
    visible,
  ]);
  useEffect(() => {
    if (!visible || revealScroll === undefined || !client) return;
    const group = client.groups.find((group) =>
      revealScroll >= group.offset && revealScroll < group.offset + group.count
    );
    const key = group && rangeGroupKey(group.value);
    if (key && spec.group && collapsed.has(key) && viewRef.current) {
      saveView(setGroupCollapsed(viewRef.current, spec.group, key, false));
      return;
    }
    if (client.rowAt(revealScroll) && view.current) {
      view.current.scrollToIndex(revealScroll);
      setRevealScroll(undefined);
    }
  });
  const manualOrder = !spec.filter && !(spec.sorts?.length) && !spec.group && !spec.search?.trim();
  const saveViewName = async (name: string, layout: "table" | "board" | "list" | "gallery" | "calendar" | "timeline" = "table") => {
    if (!client?.schema) return;
    const id = `v_${crypto.randomUUID()}`;
    const next = {
      id,
      name,
      layout,
      filter: null,
      sorts: [],
      group: null,
      ...(layout === "board" ? { options: { board: { groupColumn: client.schema.columns.find(column => ["select", "checkbox", "relation"].includes(column.type))?.id ?? "", hiddenGroups: [], collapsedGroups: [], properties: [] } } } : {}),
      ...(layout === "calendar" ? { options: { calendar: { dateColumn: client.schema.columns.find(column => column.type === "date")?.id ?? "", mode: "month" } } } : {}),
      ...(layout === "timeline" ? { options: { timeline: { startColumn: client.schema.columns.find(column => column.type === "date")?.id ?? "", zoom: "week", properties: [] } } } : {}),
      // The title column stays in view while the table scrolls sideways.
      columns: client.schema.columns.map((column) => ({ id: column.id, width: 180, hidden: false, pinned: column.id === client.schema?.titleColumn })),
    };
    const saved = client.apply([{ type: "addView", view: next }]);
    setViewId(id);
    await saved;
  };
  const duplicateView = async (target: Record<string, unknown>) => {
    if (!client) return;
    const id = `v_${crypto.randomUUID()}`;
    const saved = client.apply([{
      type: "addView",
      view: { ...target, id, name: `${String(target.name ?? "View")} copy` },
    }]);
    setViewId(id);
    await saved;
  };
  const showTitleColumn = () => {
    if (!client?.schema) return;
    const resolved = resolveColumns(
      client.schema.columns.map((column) => ({ id: column.id, width: 180 })),
      viewState.columns,
    );
    if (resolved.find((column) => column.column.id === client.schema!.titleColumn)?.hidden) {
      updateView({ columns: updateColumn(resolved, client.schema.titleColumn, { hidden: false }) });
    }
  };
  const addRow = (
    relative?: { id: string; index: number; below: boolean; copy?: { cells: Record<string, unknown>; body: string } },
    initialTitle?: string,
  ) => {
    if (!client) return Promise.resolve(false);
    showTitleColumn();
    const targetSpec = manualOrder ? spec : {};
    if (!manualOrder) {
      setRevealAll(true);
      client.setViewport(targetSpec, 0, 40, focused ? "foreground" : "visible");
    }
    const id = `r_${crypto.randomUUID()}`;
    lastInserted.current = id;
    const index = relative && manualOrder ? relative.index + (relative.below ? 1 : 0) : client.rowCount ?? 0;
    const before = client.tokenAt(index) ?? null;
    const now = Date.now();
    const cells = relative?.copy?.cells ??
      (initialTitle && client.schema ? { [client.schema.titleColumn]: initialTitle } : {});
    const row: DatabaseRow = { id, rank: "", subject: null, cells, revision: 0, createdAt: now, updatedAt: now };
    const operation = client.stageRow({ kind: "insert", before, row }, async () => {
      if (relative) {
        return prepareAdjacentDatabaseRow(
          commands,
          client,
          relative.id,
          relative.below,
          id,
          relative.copy,
          manualOrder ? undefined : (index) => {
            const aligned = client.alignStagedInsertion(id, index);
            if (aligned !== undefined && lastInserted.current === id) {
              setPosition({ row: aligned, column: 0 });
              client.setViewport(targetSpec, aligned, 40, focused ? "foreground" : "visible");
              setRevealScroll(aligned);
            }
          },
        );
      }
      const ops = await prepareInsertDatabaseRow(commands, client, id);
      if (initialTitle && ops[0]?.type === "addRow") ops[0] = { ...ops[0], cells };
      return ops;
    });
    setNewRow(id);
    setPosition({ row: index, column: 0 });
    client.setViewport(targetSpec, index, 40, focused ? "foreground" : "visible");
    setRevealScroll(index);
    return operation.then(() => true, () => {
      setNewRow((current) => current === id ? undefined : current);
      reportError("Could not add the row. Try again.");
      return false;
    });
  };
  const removeRows = (rows: Map<string, number>) => {
    if (!client || !rows.size) return;
    const pairs = [...rows].flatMap(([id, index]) => {
      const watched = selectionTokens.current.get(id);
      const token = watched ? watched.token : client.tokenAt(index);
      return token && client.indexOfToken(token) !== undefined ? [{ id, token }] : [];
    });
    if (pairs.length !== rows.size) {
      replaceSelection(new Map());
      reportError("The view changed. Select the rows again.");
      return;
    }
    const ops = pairs.map(({ id }) => ({ type: "deleteRow" as const, rowId: id }));
    if (!ops.length) return;
    replaceSelection(new Map());
    void client.stageRow({ kind: "delete", rows: pairs.map((pair) => pair.token) }, async () => ops).catch(() =>
      reportError("Could not delete the rows. Try again.")
    );
  };
  const addSubItem = (parentId: string) => {
    if (!client) return;
    const id = `r_${crypto.randomUUID()}`;
    const expanded = viewRef.current && setRowCollapsed({ ...viewRef.current, nested: true }, parentId, false);
    if (expanded) saveView(expanded);
    void rowAction(async () => {
      const ops = await prepareInsertDatabaseRow(commands, client, id);
      const add = ops[0];
      if (add?.type !== "addRow") throw new Error("Could not prepare the sub-item");
      await client.apply([{ ...add, parentId }]);
      setNewRow(id);
      const nextSpec = expanded ? viewSpec(expanded, search) : spec;
      const index = await commands.rowPosition(client.databaseId, id, nextSpec);
      if (index !== null) {
        setPosition({ row: index, column: 0 });
        client.setViewport(nextSpec, index, 40, focused ? "foreground" : "visible");
        setRevealScroll(index);
      }
    });
  };
  const removeSelected = () => removeRows(selected);
  const changeHistory = async (undo: boolean) => {
    try {
      let message: string | undefined;
      const action = async () => {
        message = await stepJournal(invoke, workspaceId, undo);
      };
      if (client) await client.afterPending(action);
      else await action();
      toast(message ?? "Done");
      client?.refresh();
    } catch {
      reportError("Could not change the last action. Try again.");
    }
  };
  useEffect(() => {
    if (!focused) return;
    return on("database-history", (value) => {
      if (typeof value !== "boolean") return;
      const target = document.activeElement as HTMLElement | null;
      if (
        (!page.current?.contains(target) && target !== document.body) ||
        target?.closest("input, textarea, select, [contenteditable='true'], [contenteditable=''], .ProseMirror") ||
        document.querySelector(".key-global-drawer")
      ) {
        (window as unknown as { key?: { nativeEditHistory?: (undo: boolean) => void } }).key?.nativeEditHistory?.(
          value,
        );
        return;
      }
      void changeHistory(value);
    });
  }, [focused, on, invoke, workspaceId, client]);
  useEffect(() => {
    if (!focused) return;
    const keydown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        (!page.current?.contains(target) && target !== document.body) ||
        target?.closest("input, textarea, select, [contenteditable='true'], [contenteditable=''], .ProseMirror") ||
        document.querySelector(".key-global-drawer")
      ) return;
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "z") {
        event.preventDefault();
        void changeHistory(!event.shiftKey);
      } else if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "a") {
        event.preventDefault();
        if (total) selectRange(0, total - 1, true);
      } else if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key === "Enter") {
        event.preventDefault();
        addRow();
      } else if ((event.key === "Delete" || event.key === "Backspace") && selected.size) {
        event.preventDefault();
        removeSelected();
      }
    };
    document.addEventListener("keydown", keydown, true);
    return () => document.removeEventListener("keydown", keydown, true);
  });
  const viewsWithoutColumn = (id: string, deleting: boolean) =>
    (client?.schema?.views ?? []).map((view) => {
      const current = viewRef.current && viewRef.current.id === view.id ? viewRef.current : view;
      return removeColumnFromView(current, id, deleting);
    }).filter((view, index) => JSON.stringify(view) !== JSON.stringify(client?.schema?.views[index]));
  type IndexedRow = DatabaseRow & { index: number; refs: ResolvedDatabaseRef[]; parentId?: string | null; depth?: number; childCount?: number; childDone?: number; context?: boolean };
  const columnList = client?.schema?.columns ?? [];
  const layoutOptions = savedView?.options as { board?: { groupColumn?: string; hiddenGroups?: string[]; collapsedGroups?: string[]; properties?: string[] }; calendar?: { dateColumn?: string; mode?: "month" | "week" }; timeline?: { startColumn?: string; endColumn?: string; zoom?: "day" | "week" | "month" | "quarter"; properties?: string[] }; list?: { properties?: unknown }; gallery?: { properties?: unknown; size?: unknown } } | undefined;
  const properties = viewState.layout === "grid" ? layoutOptions?.gallery?.properties : layoutOptions?.list?.properties;
  const layoutProperties = Array.isArray(properties) ? properties.filter((id): id is string => typeof id === "string") : [];
  const visibleColumns = viewState.layout !== "table"
    ? [...new Set([client?.schema?.titleColumn, ...layoutProperties])].filter((id): id is string => !!id && columnList.some(column => column.id === id))
    : resolveColumns(columnList.map((column) => ({ id: column.id, width: 180 })), viewState.columns)
      .filter((column) => !column.hidden).map((column) => column.column.id);
  const columns: DatabaseColumn<IndexedRow>[] = columnList.map((column) => {
    const index = visibleColumns.indexOf(column.id);
    return ({
      id: column.id,
      label: column.name,
      width: defaultColumnWidth(column.type, column.id === client?.schema?.titleColumn),
      // Pinned unless the view unpins it: a narrow pane scrolls the table under its titles.
      pinned: column.id === client?.schema?.titleColumn,
      sortField: column.id,
      icon: columnTypeIcon(column.type),
      numeric: column.type === "number",
      onRename: (name) =>
        client && void rowAction(async () => {
          await client.apply([{ type: "updateColumn", column: { ...column, name } }]);
        }),
      onType: column.id === client?.schema?.titleColumn ? undefined : (point) => setColumnPicker({ ...point, column }),
      onFilter: savedView && Object.keys(operators).length
        ? () => setFilterRequest({ columnId: column.id, token: ++filterRequestSequence.current })
        : undefined,
      onLookup: column.type === "lookup" ? (point) => setLookupPicker({ ...point, column }) : undefined,
      onDelete: column.id === client?.schema?.titleColumn ? undefined : () =>
        client && void rowAction(async () => {
          const views = viewsWithoutColumn(column.id, true);
          await client.apply([...views.map((view) => ({ type: "updateView" as const, view })), {
            type: "deleteColumn",
            columnId: column.id,
          }]);
        }),
      onEdit: ["formula", "rollup"].includes(column.type) ? () => setComputedEditor({ column, creating: false }) : hasColumnSettings(column.type) ? () => setColumnEditor(column) : undefined,
      editLabel: column.type === "formula" ? "Edit formula…" : column.type === "rollup" ? "Edit rollup…" : ["select", "multiSelect"].includes(column.type) ? "Edit options…" : "Column settings…",
      render: (row) => (
        <>
          {column.id === client?.schema?.titleColumn && (
            <RowAffordances>
              {manualOrder && (
                <Button
                  type="button"
                  className="key-db-row-grip"
                  draggable
                  aria-label="Drag row"
                  title="Drag row"
                  onMouseDown={(event) => event.stopPropagation()}
                >
                  <Icon name="grip" size={12} />
                </Button>
              )}
              <Button
                type="button"
                className="key-db-row-open"
                aria-label="Open row"
                title="Open row"
                onMouseDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation();
                  setPeek({ id: row.id, index: row.index });
                }}
              >
                <Icon name="expand" size={12} />
              </Button>
            </RowAffordances>
          )}
          <span className={spec.nested && column.id === client?.schema?.titleColumn ? "key-db-nested-title" : "key-db-cell-content"}>
          {spec.nested && column.id === client?.schema?.titleColumn && nestedDrop?.id === row.id && <span className={`key-db-nested-drop key-db-nested-drop-${nestedDrop.zone}`} style={{ left: `${nestedDrop.depth * 18 + 26}px` }} />}
          {spec.nested && column.id === client?.schema?.titleColumn && <>
            <span className="key-db-row-indent" style={{ width: `${(row.depth ?? 0) * 18}px` }} />
            {(row.childCount ?? 0) > 0 ? <Button type="button" className="key-db-row-disclosure"
              aria-label={`${(spec.collapsedRows ?? []).includes(row.id) ? "Expand" : "Collapse"} sub-items`}
              aria-expanded={!(spec.collapsedRows ?? []).includes(row.id)}
              onMouseDown={event => event.stopPropagation()}
              onClick={event => { event.stopPropagation(); if (viewRef.current) saveView(setRowCollapsed(viewRef.current, row.id, !(spec.collapsedRows ?? []).includes(row.id))); }}>
              <Icon name={(spec.collapsedRows ?? []).includes(row.id) ? "chevronRight" : "chevronDown"} size={14} />
            </Button> : <span className="key-db-row-disclosure-space" />}
          </>}
          <DatabaseCell
            databaseId={client?.databaseId}
            column={column}
            row={row}
            position={{ row: row.index, column: index }}
            refs={row.refs}
            invoke={invoke}
            workspaceId={workspaceId}
            onCreateOption={(name, selected) => createDatabaseOption(client!, column, row.id, name, selected)}
            editOnMount={row.id === newRow && column.id === client?.schema?.titleColumn}
            onEditStarted={() => setNewRow(undefined)}
            onSelect={() => setPosition({ row: row.index, column: index })}
            onIndent={spec.nested && column.id === client?.schema?.titleColumn ? (outdent) => {
              if (client) void client.apply([{ type: outdent ? "outdent" : "indent", rowId: row.id }]).catch(() => reportError("Could not move the row. Try again."));
            } : undefined}
            onReturn={() => {
              focus.current = { row: row.index, column: index };
              setPosition({ row: row.index, column: index });
            }}
            onMove={(key, shift) => {
              const next = moveCell({ row: row.index, column: index }, key, shift, total ?? 0, visibleColumns.length);
              focus.current = next;
              setPosition(next);
              view.current?.scrollToIndex(next.row);
            }}
            onCommit={async (value) => {
              return client!.apply([{ type: "setCell", rowId: row.id, columnId: column.id, value }]);
            }}
            onLinks={column.type === "relation" ? undefined : (refs) => client!.apply([{ type: "setCellLinks", rowId: row.id, columnId: column.id, refs }])}
          />
          </span>
        </>
      ),
    });
  });
  const createLayoutDateColumn = (layout: "calendar" | "timeline") => {
    if (!client || !savedView) return;
    const column = columnOfType(`c_${crypto.randomUUID()}`, "date");
    const options = savedView.options as Record<string, unknown> | undefined;
    const settings = layout === "calendar" ? { ...layoutOptions?.calendar, dateColumn: column.id, mode: layoutOptions?.calendar?.mode ?? "month" } : { ...layoutOptions?.timeline, startColumn: column.id, endColumn: undefined, zoom: layoutOptions?.timeline?.zoom ?? "week", properties: layoutOptions?.timeline?.properties ?? [] };
    void rowAction(async () => { await client.apply([{ type: "addColumn", column }, { type: "updateView", view: { ...savedView, options: { ...options, [layout]: settings } } }]); await client.open(); });
  };
  if (!visible) return null;
  return (
    <ItemPeek.Provider value={setItemView}>
    <section ref={page} className="key-user-database" aria-label="Database">
      {itemView && <ItemViewDrawer key={JSON.stringify(itemView)} root={itemView} invoke={invoke} workspaceId={workspaceId} onClose={() => setItemView(undefined)} />}
      {client?.schema?.container && <DatabaseTables workspaceId={workspaceId} recordId={record.id} containerId={client.schema.container} revision={client.revision} />}
      <DatabaseViewTabs
        views={client?.schema?.views ?? []}
        selectedId={viewId}
        onSelect={(id) => {
          setRevealAll(false);
          setHighlighted(undefined);
          setViewId(id);
          setSearch("");
        }}
        onAdd={() => setViewDialog(true)}
        onRename={(target, name) =>
          client && void rowAction(async () => {
            await client.apply([{ type: "updateView", view: { ...target, name } }]);
            await client.open();
          })}
        onLayout={setLayoutView}
        onDuplicate={(target) => void rowAction(() => duplicateView(target))}
        onDelete={(target) =>
          client && void rowAction(async () => {
            await client.apply([{ type: "deleteView", viewId: String(target.id) }]);
          })}
      />
      {layoutView && client?.schema && <DatabaseLayoutSheet key={String(layoutView.id)} view={layoutView} columns={client.schema.columns} titleColumn={client.schema.titleColumn}
        onClose={() => setLayoutView(undefined)} onSave={async (next) => { await client.apply([{ type: "updateView", view: next }]); await client.open(); }} />}
      {viewDialog && (
        <DatabaseViewNameSheet
          title="Add view"
          initial=""
          onSave={saveViewName}
          onClose={() => setViewDialog(false)}
        />
      )}
      {boundOpen && client && (
        <DatabaseBoundSheet
          invoke={invoke}
          workspaceId={workspaceId}
          databaseId={record.id}
          onAdded={() => { void client.open(); }}
          onSave={async (subjects) => {
            if (!manualOrder) {
              setRevealAll(true);
              client.setViewport({}, 0, 40, focused ? "foreground" : "visible");
            }
            const now = Date.now();
            const writes = subjects.map((subject) => {
              const id = `r_${crypto.randomUUID()}`;
              const row: DatabaseRow = {
                id,
                rank: "",
                subject,
                cells: {},
                revision: 0,
                createdAt: now,
                updatedAt: now,
              };
              return client.stageRow({ kind: "insert", before: null, row }, async () => {
                const [operation] = await prepareInsertDatabaseRow(commands, client, id);
                return [{ ...operation, subject } as typeof operation];
              });
            });
            await Promise.all(writes);
          }}
          onClose={() => setBoundOpen(false)}
        />
      )}
      {rulesOpen && <DatabaseAutoAddSheet workspaceId={workspaceId} databaseId={record.id} onClose={() => setRulesOpen(false)} />}
      {adoptOpen && client?.schema && (
        <AdoptTypeSheet
          workspaceId={workspaceId}
          databaseTitle={record.title || "This database"}
          columns={client.schema.columns}
          adopts={client.schema.adopts}
          onApply={async (ops) => { await client.apply(ops); await client.open(); }}
          onClose={() => setAdoptOpen(false)}
        />
      )}
      {ruleOpen && client?.schema && (
        <AddTemplateSheet
          workspaceId={workspaceId}
          databaseId={record.id}
          databaseTitle={record.title || "This Database"}
          current={client.schema.addTemplate}
          onApply={async (ops) => { await client.apply(ops); await client.open(); }}
          onClose={() => setRuleOpen(false)}
        />
      )}
      {peek && client && (
        <DatabaseRowPeek
          key={peek.id}
          client={client}
          rowId={peek.id}
          index={peek.index}
          total={total ?? 0}
          spec={spec}
          invoke={invoke}
          on={on}
          workspaceId={workspaceId}
          onClose={() => setPeek(undefined)}
          onNavigate={async (direction) => {
            await client.whenSettled();
            const current = await commands.rowPosition(record.id, peek.id, spec);
            if (current === null) throw new Error("The row is no longer in this view");
            const target = current + direction;
            if (target < 0) return;
            const window = await commands.window(record.id, spec, target, 1);
            const row = window.rows[0];
            if (row) setPeek({ id: row.id, index: target });
          }}
        />
      )}
      {savedView && client?.schema && (
        <UserDatabaseToolbar
          columns={columns}
          storedColumns={columnList}
          viewState={viewState}
          customLayout={["board", "calendar", "timeline"].includes(String(savedView.layout))}
          filter={(savedView.filter ?? null) as DatabaseFilter | null}
          operators={operators}
          invoke={invoke}
          workspaceId={workspaceId}
          search={search}
          onSearch={(value) => {
            setRevealAll(false);
            setSearch(value);
          }}
          onViewChange={updateView}
          onFilter={(filter) => saveView({ ...savedView, filter })}
          filterRequest={filterRequest}
          onAddFromLibrary={() => setBoundOpen(true)}
          onAutoAddRules={() => setRulesOpen(true)}
          more={databaseSettings}
          onAddTable={client?.schema && !client.schema.container && record.properties.table === true ? () => void addTableBeside(workspaceId, record).catch(() => toast("Could not add the table. Try again.")) : undefined}
        />
      )}
      {columnEditor && client && (
        <DatabaseOptionsSheet
          key={columnEditor.id}
          column={columnEditor}
          workspaceId={workspaceId}
          databaseId={record.id}
          containerId={client.schema?.container}
          onSave={async (column) => {
            await client.apply([{ type: "updateColumn", column }]);
          }}
          onClose={() => setColumnEditor(undefined)}
        />
      )}
      {columnPicker && client && (
        <DatabaseColumnTypeMenu
          x={columnPicker.x}
          y={columnPicker.y}
          onClose={() => setColumnPicker(undefined)}
          pluginFields={pluginFields}
          onChoosePluginField={(field) =>
            void rowAction(async () => {
              // A plugin's queryable field on each row's item: read-only, filled by the store.
              if (columnPicker.column) {
                const column = columnPicker.column;
                const views = column.type === "pluginField" ? [] : viewsWithoutColumn(column.id, false);
                await client.apply([...views.map((view) => ({ type: "updateView" as const, view })), { type: "updateColumn", column: { ...column, type: "pluginField", config: { key: field.key } } }]);
              } else {
                const column = pluginFieldColumn(`c_${crypto.randomUUID()}`, field);
                await client.apply([{ type: "addColumn", column }]);
              }
            })}
          onChoose={(type, pluginConfig) =>
            void rowAction(async () => {
              // A plugin's column type: a `plugin` column whose config names it and its value shape.
              if (type === "plugin" && pluginConfig) {
                if (columnPicker.column) {
                  const column = columnPicker.column;
                  const views = column.type === "plugin" ? [] : viewsWithoutColumn(column.id, false);
                  await client.apply([...views.map((view) => ({ type: "updateView" as const, view })), { type: "updateColumn", column: { ...column, type, config: pluginConfig } }]);
                } else {
                  const column = { id: `c_${crypto.randomUUID()}`, name: pluginConfig.title, type, config: pluginConfig };
                  const saved = client.apply([{ type: "addColumn", column }]);
                  setRenameColumnId(column.id);
                  await saved;
                }
                return;
              }
              if (["formula", "rollup"].includes(type)) {
                const column = columnPicker.column ? { ...columnPicker.column, type, config: columnPicker.column.type === type ? columnPicker.column.config : {} } : columnOfType(`c_${crypto.randomUUID()}`, type);
                setComputedEditor({ column, creating: !columnPicker.column });
                return;
              }
              if (columnPicker.column) {
                const column = columnPicker.column;
                const config = column.config && typeof column.config === "object" && !Array.isArray(column.config)
                  ? column.config as Record<string, unknown>
                  : {};
                const views = type === column.type ? [] : viewsWithoutColumn(column.id, false);
                await client.apply([...views.map((view) => ({ type: "updateView" as const, view })), {
                  type: "updateColumn",
                  column: {
                    ...column,
                    type,
                    config: type === "lookup" && !config.field && !config.property
                      ? { ...config, field: "title" }
                      : config,
                  },
                }]);
              } else {
                const column = columnOfType(`c_${crypto.randomUUID()}`, type);
                const saved = client.apply([{ type: "addColumn", column }]);
                setRenameColumnId(column.id);
                await saved;
              }
            })}
        />
      )}
      {computedEditor && client && formulaDatabase && (computedEditor.column.type === "formula" ? (
        <GlobalDrawer presentation="window" label="Formula builder" onClose={() => setComputedEditor(undefined)}>
          <FormulaBuilder invoke={invoke} workspaceId={workspaceId} name={computedEditor.column.name}
            formula={typeof (computedEditor.column.config as { formula?: unknown })?.formula === "string" ? (computedEditor.column.config as { formula: string }).formula : ""}
            database={formulaDatabase} onCancel={() => setComputedEditor(undefined)} onDone={(formula) => {
              const { id, name, type } = computedEditor.column;
              const column = { id, name, type, config: { formula } };
              const views = computedEditor.creating || client.schema?.columns.find(item => item.id === id)?.type === type ? [] : viewsWithoutColumn(id, false);
              void rowAction(async () => { await client.apply([...views.map(view => ({ type: "updateView" as const, view })), computedEditor.creating ? { type: "addColumn", column } : { type: "updateColumn", column }]); setComputedEditor(undefined); if (computedEditor.creating) setRenameColumnId(column.id); });
            }} />
        </GlobalDrawer>
      ) : <DatabaseRollupSheet column={computedEditor.column} schema={client.schema!} databaseId={record.id} invoke={invoke} workspaceId={workspaceId}
        onClose={() => setComputedEditor(undefined)} onSave={(column) => void rowAction(async () => {
          const writable = { id: column.id, name: column.name, type: column.type, config: column.config };
          const views = computedEditor.creating || client.schema?.columns.find(item => item.id === column.id)?.type === column.type ? [] : viewsWithoutColumn(column.id, false);
          await client.apply([...views.map(view => ({ type: "updateView" as const, view })), computedEditor.creating ? { type: "addColumn", column: writable } : { type: "updateColumn", column: writable }]);
          setComputedEditor(undefined); if (computedEditor.creating) setRenameColumnId(column.id);
        })} />)}
      {lookupPicker && client && (
        <DatabaseLookupMenu
          x={lookupPicker.x}
          y={lookupPicker.y}
          onClose={() => setLookupPicker(undefined)}
          onChoose={(choice) =>
            void rowAction(async () => {
              const column = lookupPicker.column;
              const config = column.config && typeof column.config === "object" && !Array.isArray(column.config)
                ? { ...column.config as Record<string, unknown> }
                : {};
              delete config.field;
              delete config.property;
              await client.apply([{ type: "updateColumn", column: { ...column, config: { ...config, ...choice } } }]);
            })}
        />
      )}
      {revealAll && (
        <p>
          Showing all rows to reveal the row.{" "}
          <Button
            type="button"
            onClick={() => {
              setRevealAll(false);
              setHighlighted(undefined);
            }}
          >
            Return to view
          </Button>
        </p>
      )}
      {rowMenu && client && (
        <ContextMenu
          x={rowMenu.x}
          y={rowMenu.y}
          label="Row"
          onClose={() => {
            client.unwatchToken(rowMenu.token);
            setRowMenu(undefined);
          }}
        >
          {(close) => {
            const position = () => rowMenu.token.token && client.indexOfToken(rowMenu.token.token);
            const useRow = (action: (index: number) => void) => {
              const index = position();
              if (index === undefined || client.rowAt(index)?.row.id !== rowMenu.id) {
                reportError("The view changed. Select the row again.");
                close();
                return;
              }
              action(index);
              close();
            };
            return (
              <>
                <Button
                  type="button"
                  role="menuitem"
                  onClick={() => useRow((index) => setPeek({ id: rowMenu.id, index }))}
                >
                  Open
                </Button>
                <Button type="button" role="menuitem" onClick={() => useRow(() => addSubItem(rowMenu.id))}>
                  New sub-item
                </Button>
                <Button
                  type="button"
                  role="menuitem"
                  onClick={() => useRow((index) => addRow({ id: rowMenu.id, index, below: false }))}
                >
                  Insert Above
                </Button>
                <Button
                  type="button"
                  role="menuitem"
                  onClick={() => useRow((index) => addRow({ id: rowMenu.id, index, below: true }))}
                >
                  Insert Below
                </Button>
                <Button
                  type="button"
                  role="menuitem"
                  onClick={() =>
                    useRow((index) => {
                      const source = client.rowAt(index);
                      if (!source || source.row.id !== rowMenu.id) {
                        reportError("The view changed. Try again.");
                        return;
                      }
                      const id = rowMenu.id;
                      const cells = Object.fromEntries(
                        columnList.filter((column) => !["lookup", "pluginField", "createdAt", "updatedAt", "formula", "rollup"].includes(column.type)).map(
                          (column) => [column.id, source.row.cells[column.id] ?? null],
                        ),
                      );
                      if (source.row.subject && client.schema) {
                        cells[client.schema.titleColumn] = source.refs.find((ref) =>
                          ref.kind === source.row.subject?.kind && ref.id === source.row.subject?.id
                        )?.title ?? "";
                      }
                      const targetSpec = manualOrder ? spec : {};
                      if (!manualOrder) {
                        setRevealAll(true);
                        client.setViewport(targetSpec, 0, 40, focused ? "foreground" : "visible");
                      }
                      const newId = `r_${crypto.randomUUID()}`,
                        destination = manualOrder ? index + 1 : client.rowCount ?? 0;
                      lastInserted.current = newId;
                      const now = Date.now();
                      const copy: DatabaseRow = {
                        id: newId,
                        rank: "",
                        subject: null,
                        cells,
                        revision: 0,
                        createdAt: now,
                        updatedAt: now,
                      };
                      const operation = client.stageRow({
                        kind: "insert",
                        before: client.tokenAt(destination) ?? null,
                        row: copy,
                      }, async () => {
                        const full = await commands.row(client.databaseId, id);
                        if (!full) {
                          throw new Error("The row no longer exists.");
                        }
                        return prepareAdjacentDatabaseRow(
                          commands,
                          client,
                          id,
                          true,
                          newId,
                          { cells, body: full.body },
                          manualOrder ? undefined : (index) => {
                            const aligned = client.alignStagedInsertion(newId, index);
                            if (aligned !== undefined && lastInserted.current === newId) {
                              setPosition({ row: aligned, column: 0 });
                              client.setViewport(targetSpec, aligned, 40, focused ? "foreground" : "visible");
                              setRevealScroll(aligned);
                            }
                          },
                        );
                      });
                      showTitleColumn();
                      setNewRow(newId);
                      setPosition({ row: destination, column: 0 });
                      client.setViewport(targetSpec, destination, 40, focused ? "foreground" : "visible");
                      setRevealScroll(destination);
                      void operation.catch(() => {
                        setNewRow((current) =>
                          current === newId ? undefined : current
                        );
                        reportError("Could not duplicate the row. Try again.");
                      });
                    })}
                >
                  Duplicate
                </Button>
                <Button
                  type="button"
                  role="menuitem"
                  onClick={() => useRow((index) => removeRows(new Map([[rowMenu.id, index]])))}
                >
                  Delete
                </Button>
              </>
            );
          }}
        </ContextMenu>
      )}
      {total !== undefined && client && savedView?.layout === "board" && <DatabaseBoard client={client} invoke={invoke} workspaceId={workspaceId} spec={spec} nested={!!spec.nested} focused={focused} on={on}
        options={{ groupColumn: layoutOptions?.board?.groupColumn ?? "", hiddenGroups: layoutOptions?.board?.hiddenGroups ?? [], collapsedGroups: layoutOptions?.board?.collapsedGroups ?? [], properties: layoutOptions?.board?.properties }}
        onOptions={board => saveView({ ...savedView, options: { ...(savedView.options as object ?? {}), board } })}
        onConfigure={() => setLayoutView(savedView)}
        onOpen={row => { void commands.rowPosition(client.databaseId, row.id, spec).then(index => setPeek({ id: row.id, index: index ?? 0 })).catch(() => reportError()); }} onError={() => reportError()} />}
      {total !== undefined && client && savedView?.layout === "calendar" && <DatabaseCalendarView key={String(savedView.id)} client={client} invoke={invoke} workspaceId={workspaceId} spec={spec} dateColumn={layoutOptions?.calendar?.dateColumn ?? ""} mode={layoutOptions?.calendar?.mode === "week" ? "week" : "month"} focused={focused} on={on}
        onMode={mode => saveView({ ...savedView, options: { ...(savedView.options as object ?? {}), calendar: { dateColumn: layoutOptions?.calendar?.dateColumn ?? "", mode } } })}
        onConfigure={() => setLayoutView(savedView)} onCreateDate={() => createLayoutDateColumn("calendar")}
        onOpen={row => { void commands.rowPosition(client.databaseId, row.id, spec).then(index => setPeek({ id: row.id, index: index ?? 0 })).catch(() => reportError()); }} onError={() => reportError()} />}
      {total !== undefined && client && savedView?.layout === "timeline" && <DatabaseTimeline key={String(savedView.id)} client={client} invoke={invoke} workspaceId={workspaceId} spec={spec} startColumn={layoutOptions?.timeline?.startColumn ?? ""} endColumn={layoutOptions?.timeline?.endColumn} zoom={layoutOptions?.timeline?.zoom ?? "week"} properties={layoutOptions?.timeline?.properties ?? []} focused={focused} on={on}
        onZoom={zoom => saveView({ ...savedView, options: { ...(savedView.options as object ?? {}), timeline: { ...layoutOptions?.timeline, startColumn: layoutOptions?.timeline?.startColumn ?? "", properties: layoutOptions?.timeline?.properties ?? [], zoom } } })}
        onConfigure={() => setLayoutView(savedView)} onCreateDate={() => createLayoutDateColumn("timeline")}
        onCollapse={row => saveView(setRowCollapsed(savedView, row.id, !(spec.collapsedRows ?? []).includes(row.id)))}
        onOpen={row => { void commands.rowPosition(client.databaseId, row.id, spec).then(index => setPeek({ id: row.id, index: index ?? 0 })).catch(() => reportError()); }} onError={() => reportError()} />}
      {total !== undefined && !["board", "calendar", "timeline"].includes(String(savedView?.layout)) && (
        <>
          <DatabaseView<IndexedRow>
            fixedColumns
            ref={view}
            rows={[]}
            range={{
              total,
              groups: client?.groups,
              collapsedGroups: collapsed,
              onToggleGroup: (group) => {
                if (spec.group && viewRef.current) {
                  const key = rangeGroupKey(group.value);
                  saveView(setGroupCollapsed(viewRef.current, spec.group, key, !collapsed.has(key)));
                }
              },
              renderGroup: (group) => groupLabel(group.value, client?.groupRefs),
              rowAt: (index) => {
                const result = client?.rowAt(index);
                if (!result) return undefined;
                // The same row object while nothing about it changed: rows are memoised.
                const cached = indexedRows.current.get(result.row);
                if (cached && cached.index === index && cached.refs === result.refs) return cached;
                const value = { ...result.row, index, refs: result.refs };
                indexedRows.current.set(result.row, value);
                return value;
              },
            }}
            rowId={(row) => row.id}
            rowAttrs={(row) => ({ "data-linked-row": row.id === highlighted ? "true" : undefined, "data-nested-drop": nestedDrop?.id === row.id ? nestedDrop.zone : undefined })}
            state={viewState}
            onChange={updateView}
            columns={columns}
            label="Database rows"
            empty={(spec.filter || spec.search?.trim())
              ? (
                <EmptyState
                  title="No matching rows"
                  action={
                    <Button
                      type="button"
                      onClick={() => {
                        setSearch("");
                        if (viewRef.current) saveView({ ...viewRef.current, filter: null });
                      }}
                    >
                      Clear filter
                    </Button>
                  }
                />
              )
              : undefined}
            isSelected={(row) => selected.has(row.id)}
            isFocused={(row) => row.index === position.row}
            onPointer={(row, event) => {
              if (event.shiftKey && selectionAnchor.current !== undefined) {
                const anchor = selectionTokens.current.get(selectionAnchor.current.id)?.token;
                const index = anchor && client?.indexOfToken(anchor);
                selectRange(index ?? selectionAnchor.current.index, row.index);
              } else {
                selectionRequest.current++;
                selectionAnchor.current = { id: row.id, index: row.index };
                replaceSelection(selectDatabaseRow(selected, row.id, row.index, event.metaKey || event.ctrlKey));
              }
            }}
            onOpen={(row) => setPeek({ id: row.id, index: row.index })}
            onRowContextMenu={(row, event) => {
              if ((event.target as HTMLElement).closest("input, textarea, select, [contenteditable='true']")) return;
              event.preventDefault();
              if (!selected.has(row.id) || !selectionTokens.current.get(row.id)?.token) {
                replaceSelection(new Map([[row.id, row.index]]));
              }
              if (!client) return;
              if (rowMenu) client.unwatchToken(rowMenu.token);
              setRowMenu({ id: row.id, token: client.watchToken(row.index), x: event.clientX, y: event.clientY });
            }}
            renameColumnId={renameColumnId}
            onColumnRenameStarted={() => setRenameColumnId(undefined)}
            tableHeaderEnd={
              <Button
                type="button"
                className="key-db-add-column"
                aria-label="Add column"
                title="Add column"
                onClick={(event) => {
                  const rect = event.currentTarget.getBoundingClientRect();
                  setColumnPicker({ x: rect.left, y: rect.bottom });
                }}
              >
                <Icon name="plus" size={14} />
              </Button>
            }
            dragHandleOnly
            tableFooter={
              <DatabaseNewRow
                empty={client?.databaseRowCount === 0 && !(spec.filter || spec.search?.trim()) && total === 0}
                focused={focused}
                onCreate={(title) => addRow(undefined, title)}
                onAddFromLibrary={() => setBoundOpen(true)}
              />
            }
            onDragStart={manualOrder
              ? (row, event) => {
                if (!client) return;
                if (dragging.current) client.unwatchToken(dragging.current.token);
                dragging.current = {
                  id: row.id,
                  token: client.watchToken(row.index),
                  fallback: client.rowAt(row.index),
                };
                event.dataTransfer.effectAllowed = "move";
                event.dataTransfer.setData("text/plain", row.id);
              }
              : undefined}
            onRowDragOver={spec.nested ? (row, event) => {
              if (!dragging.current || dragging.current.id === row.id) return;
              const rect = event.currentTarget.getBoundingClientRect();
              const zone = nestedDropZone(event.clientY, rect.top, rect.height);
              setNestedDrop(current => current?.id === row.id && current.zone === zone ? current : { id: row.id, zone, depth: (row.depth ?? 0) + (zone === "inside" ? 1 : 0) });
            } : undefined}
            onDragEnd={() => {
              setNestedDrop(undefined);
              if (client && dragging.current) client.unwatchToken(dragging.current.token);
              dragging.current = null;
            }}
            onDrop={manualOrder
              ? (row, event) => {
                event.preventDefault();
                const moving = dragging.current;
                dragging.current = null;
                setNestedDrop(undefined);
                if (client && moving && moving.id !== row.id && spec.nested) {
                  client.unwatchToken(moving.token);
                  const rect = event.currentTarget.getBoundingClientRect();
                  const zone = nestedDropZone(event.clientY, rect.top, rect.height);
                  void prepareNestedDrop(commands, client.databaseId, moving.id, { id: row.id, parentId: row.parentId ?? null }, zone)
                    .then(ops => ops.length ? client.apply(ops) : undefined)
                    .catch(() => reportError("Could not move the row. Try again."));
                } else if (client && moving && moving.id !== row.id) {
                  const from = moving.token.token, before = client.tokenAt(row.index);
                  client.unwatchToken(moving.token);
                  if (!from || !before) return;
                  void client.stageRow({ kind: "move", row: from, before, fallback: moving.fallback }, async () => {
                    const [fromIndex, targetIndex] = await Promise.all([
                      commands.rowPosition(client.databaseId, moving.id, {}),
                      commands.rowPosition(client.databaseId, row.id, {}),
                    ]);
                    if (fromIndex === null || targetIndex === null) throw new Error("The row no longer exists.");
                    return prepareMoveDatabaseRow(commands, client, { id: moving.id, index: fromIndex }, {
                      id: row.id,
                      index: targetIndex,
                    });
                  }).catch(() => reportError("Could not move the row. Try again."));
                } else if (client && moving) client.unwatchToken(moving.token);
              }
              : undefined}
            onRange={(first, last) => {
              if (last >= first) {
                client?.setViewport(spec, first, last - first + 1, focused ? "foreground" : "visible");
              }
            }}
            onRanges={(ranges) => client?.setViewportRanges(spec, ranges, focused ? "foreground" : "visible")}
            managedListRows
            listRowHeight={tableRow}
            renderListRow={(row) => <>
              {visibleColumns.map((id, index) => {
                const column = columns.find(item => item.id === id);
                return column && <span key={id} className={`kx-db-cell ${index === 0 ? "key-db-list-title" : "key-db-list-property"}`}>{column.render(row)}</span>;
              })}
              {spec.nested && <span className="key-db-list-progress">{!!row.childCount && (client?.schema?.doneColumn ? <DatabaseProgress done={row.childDone ?? 0} total={row.childCount} label={`${row.childDone ?? 0} of ${row.childCount} sub-items done`} /> : <span aria-label={`${row.childCount} sub-items`}>{row.childCount}</span>)}</span>}
            </>}
            cardSize={layoutOptions?.gallery?.size === "small" ? { minWidth: 160, height: 150 } : layoutOptions?.gallery?.size === "large" ? { minWidth: 300, height: 250 } : { minWidth: 220, height: 200 }}
            renderCard={(row) => <div className="key-db-gallery-content">
              {visibleColumns.map((id, index) => {
                const column = columns.find(item => item.id === id);
                return column && <span key={id} className={`kx-db-cell ${index === 0 ? "key-db-gallery-title" : "key-db-gallery-property"}`}>{column.render(row)}</span>;
              })}
            </div>}
          />
        </>
      )}
    </section>
    </ItemPeek.Provider>
  );
}

/** A row's grip and open buttons, drawn once the row is pointed at or focused (RowHot); until
 *  then an empty holder keeps the title's room for them. */
function RowAffordances({ children }: { children: ReactNode }) {
  const hot = useContext(RowHot);
  return <span className="key-db-row-affordances">{hot ? children : null}</span>;
}
