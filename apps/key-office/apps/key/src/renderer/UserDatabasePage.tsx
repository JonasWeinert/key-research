import { toast } from "./item-actions";
import { Button, Input } from "@key/design-system";
import { useEffect, useRef, useState } from "react";
import { DatabaseView, ContextMenu, type DatabaseColumn, type DatabaseViewHandle } from "./DatabaseView";
import { DatabaseClient, databaseCommands, type DatabaseRow, type ResolvedDatabaseRef } from "./database-client";
import { DatabaseCell } from "./DatabaseCell";
import { Icon } from "./icons";
import { stepJournal } from "./library-hygiene";
import { moveCell, type CellPosition } from "./database-cell-model";
import { deleteDatabaseRows, insertAdjacentDatabaseRow, insertBoundDatabaseRows, insertDatabaseRow, moveDatabaseRow, selectDatabaseRow } from "./database-rows-model";
import { columnOfType, columnTypeIcon, columnViewState, createDatabaseOption, removeColumnFromView } from "./database-column-model";
import { applyViewPatch, groupLabel, viewSpec } from "./database-view-spec";
import { DatabaseViewTabs } from "./DatabaseViewTabs";
import { DatabaseViewNameSheet } from "./DatabaseViewNameSheet";
import { UserDatabaseToolbar } from "./DatabaseToolbar";
import { useStatusItems } from "./status-bar";
import { DatabaseBoundSheet } from "./DatabaseBoundSheet";
import { DatabaseRowPeek } from "./DatabaseRowPeek";
import type { DatabaseFilter } from "./database-client";
import { DatabaseOptionsSheet } from "./DatabaseOptionsSheet";
import { DatabaseColumnTypeMenu } from "./DatabaseColumnTypeMenu";
import { DatabaseLookupMenu } from "./DatabaseLookupMenu";
import type { DatabaseColumn as StoredColumn } from "./database-client";
import type { DatabaseViewState } from "./database-view-model";
import { resolveColumns, updateColumn } from "./database-view-model";
import type { Invoke } from "./library-api";
import type { RecordItem } from "./WorkspaceContent";
import "./user-database.css";

/** Table records have a host schema; legacy saved views stay in WorkspaceContent. */
export default function UserDatabasePage({ record, workspaceId, invoke, on, visible, focused = visible, reveal, viewId: paneId }: {
  record: RecordItem;
  workspaceId: string;
  invoke: Invoke;
  on: (event: string, callback: (value: unknown) => void) => () => void;
  visible: boolean;
  focused?: boolean;
  reveal?: { rowId: string; token: string };
  viewId?: string;
}) {
  const [client, setClient] = useState<DatabaseClient>();
  const [, redraw] = useState(0);
  const [position, setPosition] = useState<CellPosition>({ row: 0, column: 0 });
  const reportError = (message = "Could not update the database. Try again.") => toast(message);
  const [selected, setSelected] = useState<Map<string, number>>(new Map());
  const [busy, setBusy] = useState(false);
  const [newRow, setNewRow] = useState<string>();
  const [pendingNewReveal, setPendingNewReveal] = useState<string>();
  const [rowMenu, setRowMenu] = useState<{ id: string; index: number; x: number; y: number }>();
  const [columnEditor, setColumnEditor] = useState<StoredColumn>();
  const [columnPicker, setColumnPicker] = useState<{ x: number; y: number; column?: StoredColumn }>();
  const [lookupPicker, setLookupPicker] = useState<{ x: number; y: number; column: StoredColumn }>();
  const [renameColumnId, setRenameColumnId] = useState<string>();
  const [filterRequest, setFilterRequest] = useState<{ columnId: string; token: number }>();
  const [savedView, setSavedView] = useState<Record<string, unknown>>();
  const [viewId, setViewId] = useState<string>();
  const [viewDialog, setViewDialog] = useState(false);
  const [boundOpen, setBoundOpen] = useState(false);
  const [peek, setPeek] = useState<{ id: string; index: number }>();
  const [operators, setOperators] = useState<Record<string, string[]>>({});
  const [search, setSearch] = useState("");
  const [revealAll, setRevealAll] = useState(false);
  const [highlighted, setHighlighted] = useState<string>();
  const [revealScroll, setRevealScroll] = useState<number>();
  const viewRef = useRef<Record<string, unknown> | undefined>(undefined);
  const viewWrites = useRef(0);
  const busyRef = useRef(false);
  const selectionAnchor = useRef<number | undefined>(undefined);
  const selectionRequest = useRef(0);
  const filterRequestSequence = useRef(0);
  const dragging = useRef<{ id: string; index: number } | null>(null);
  const view = useRef<DatabaseViewHandle>(null);
  const page = useRef<HTMLElement>(null);
  const focus = useRef<CellPosition | null>(null);
  const handledReveal = useRef<string | undefined>(undefined);
  useEffect(() => {
    let active = true;
    const next = new DatabaseClient(databaseCommands(invoke, workspaceId), workspaceId, record.id, on);
    setClient(next);
    const off = next.subscribe(() => redraw(n => n + 1));
    next.setViewport({}, 0, 40, focused ? "foreground" : "visible");
    void next.open().catch(error => { if (active) { next.error = error; redraw(n => n + 1); } });
    return () => { active = false; off(); next.dispose(); };
  }, [invoke, workspaceId, record.id, on]);
  useEffect(() => { client?.setPriority(focused ? "foreground" : "visible"); }, [client, focused]);
  useEffect(() => {
    if (viewWrites.current) return;
    const views = client?.schema?.views ?? [];
    const selected = views.find(item => item.id === viewId) ?? views[0];
    if (selected) { viewRef.current = selected; setSavedView(selected); if (selected.id !== viewId) setViewId(String(selected.id)); }
  }, [client?.schema, viewId]);
  useEffect(() => {
    if (!client?.schema) return;
    let active = true;
    const types = [...new Set(client.schema.columns.map(column => column.type))];
    void databaseCommands(invoke, workspaceId).operators(types).then(value => { if (active) setOperators(value); }).catch(error => { if (active) reportError(); });
    return () => { active = false; };
  }, [client?.schema, invoke, workspaceId]);
  useEffect(() => {
    if (!focus.current) return;
    const target = page.current?.querySelector<HTMLElement>(`[data-db-row="${focus.current.row}"][data-db-column="${focus.current.column}"]`);
    if (target) { target.focus(); focus.current = null; }
  });
  useEffect(() => {
    if (client?.error != null) toast("Could not load the database. Try again.");
  }, [client?.error]);
  const total = client?.rowCount;
  useStatusItems(paneId, total === undefined ? [] : [{ id: "database-rows", label: `${total.toLocaleString()} ${total === 1 ? "row" : "rows"}`, text: true, priority: 35 }]);
  const rowAction = async (operation: () => Promise<unknown>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try { await operation(); }
    catch { reportError(); }
    finally { busyRef.current = false; setBusy(false); }
  };
  const commands = databaseCommands(invoke, workspaceId);
  const viewState = columnViewState(savedView);
  const spec = revealAll ? {} : viewSpec(savedView, search);
  const specKey = JSON.stringify(spec);
  useEffect(() => {
    if (!client) return;
    client.setViewport(spec, 0, 40, focused ? "foreground" : "visible");
    view.current?.scrollToIndex(0);
    setSelected(new Map());
    selectionAnchor.current = undefined;
    selectionRequest.current++;
    // specKey captures the host view definition; changing it restarts at its first window.
  }, [client, specKey]);
  useEffect(() => {
    if (!client?.schema || total === undefined || !reveal || handledReveal.current === reveal.token) return;
    if (client.schema.views.length && (!savedView || savedView.id !== viewId)) return;
    let active = true;
    void databaseCommands(invoke, workspaceId).rowPosition(record.id, reveal.rowId, spec).then(index => {
      if (!active) return;
      if (index === null && !revealAll && specKey !== "{}") { setRevealAll(true); return; }
      handledReveal.current = reveal.token;
      if (index === null) { reportError("This database row no longer exists."); return; }
      setHighlighted(reveal.rowId);
      setPosition({ row: index, column: 0 });
      client.setViewport(spec, index, 40, focused ? "foreground" : "visible");
      setRevealScroll(index);
    }).catch(error => { if (active) reportError(); });
    return () => { active = false; };
  }, [client, client?.schema, total === undefined, reveal?.token, specKey, savedView?.id, viewId, invoke, workspaceId, record.id]);
  useEffect(() => {
    if (revealScroll !== undefined && client?.getWindow(revealScroll) && view.current) {
      view.current.scrollToIndex(revealScroll);
      setRevealScroll(undefined);
    }
  });
  const manualOrder = !spec.filter && !(spec.sorts?.length) && !spec.group && !spec.search?.trim();
  const saveView = (next: Record<string, unknown>) => {
    if (!client) return;
    viewRef.current = next;
    setSavedView(next);
    viewWrites.current++;
    void client.apply([{ type: "updateView", view: next }]).catch(() => reportError()).finally(() => {
      viewWrites.current--;
      if (!viewWrites.current) void client.open().catch(() => reportError());
    });
  };
  const updateView = (patch: Partial<DatabaseViewState>) => {
    setRevealAll(false);
    if (viewRef.current) saveView(applyViewPatch(viewRef.current, patch));
  };
  const saveViewName = async (name: string) => {
    if (!client?.schema) return;
    const id = `v_${crypto.randomUUID()}`;
    const next = { id, name, layout: "table", filter: null, sorts: [], group: null, columns: client.schema.columns.map(column => ({ id: column.id, width: 180, hidden: false, pinned: false })) };
    await client.apply([{ type: "addView", view: next }]);
    await client.open();
    setViewId(id);
  };
  const duplicateView = async (target: Record<string, unknown>) => {
    if (!client) return;
    const id = `v_${crypto.randomUUID()}`;
    await client.apply([{ type: "addView", view: { ...target, id, name: `${String(target.name ?? "View")} copy` } }]);
    await client.open();
    setViewId(id);
  };
  const revealNewRow = async (id: string) => {
    if (!client) return;
    const index = await commands.rowPosition(client.databaseId, id, spec);
    if (index === null) {
      if (specKey !== "{}") { setRevealAll(true); setPendingNewReveal(id); }
      else toast("Could not find the new row. Try again.");
      return;
    }
    setNewRow(id);
    setPosition({ row: index, column: 0 });
    client.setViewport(spec, index, 40, focused ? "foreground" : "visible");
    setRevealScroll(index);
  };
  useEffect(() => {
    if (!pendingNewReveal || !revealAll || !client) return;
    let active = true;
    void commands.rowPosition(client.databaseId, pendingNewReveal, {}).then(index => {
      if (!active) return;
      setPendingNewReveal(undefined);
      if (index === null) { toast("Could not find the new row. Try again."); return; }
      setNewRow(pendingNewReveal);
      setPosition({ row: index, column: 0 });
      client.setViewport({}, index, 40, focused ? "foreground" : "visible");
      setRevealScroll(index);
    }).catch(() => { if (active) { setPendingNewReveal(undefined); reportError("Could not find the new row. Try again."); } });
    return () => { active = false; };
  }, [pendingNewReveal, revealAll, client]);
  const showTitleColumn = () => {
    if (!client?.schema) return;
    const resolved = resolveColumns(client.schema.columns.map(column => ({ id: column.id, width: 180 })), viewState.columns);
    if (resolved.find(column => column.column.id === client.schema!.titleColumn)?.hidden) {
      updateView({ columns: updateColumn(resolved, client.schema.titleColumn, { hidden: false }) });
    }
  };
  const addRow = (relative?: { id: string; below: boolean; copy?: { cells: Record<string, unknown>; body: string } }) => {
    if (!client) return;
    showTitleColumn();
    void rowAction(async () => {
      const id = `r_${crypto.randomUUID()}`;
      if (relative) await insertAdjacentDatabaseRow(commands, client, relative.id, relative.below, id, relative.copy);
      else await insertDatabaseRow(commands, client, undefined, id);
      await revealNewRow(id);
    });
  };
  const removeSelected = () => {
    if (!client || !selected.size) return;
    void rowAction(async () => {
      await deleteDatabaseRows(client, selected);
      setSelected(new Map());
    });
  };
  const selectRange = (start: number, end: number) => {
    if (!client) return;
    const request = ++selectionRequest.current;
    const revision = client.revision;
    const first = Math.min(start, end), count = Math.abs(end - start) + 1;
    void commands.rowIds(client.databaseId, spec, first, count).then(ids => {
      if (request !== selectionRequest.current || revision !== client.revision) return;
      setSelected(new Map(ids.map((id, index) => [id, first + index])));
    }).catch(() => reportError("Could not select the rows. Try again."));
  };
  useEffect(() => {
    if (!focused) return;
    return on("database-history", value => {
      if (typeof value !== "boolean") return;
      const target = document.activeElement as HTMLElement | null;
      if ((!page.current?.contains(target) && target !== document.body) || target?.closest("input, textarea, select, [contenteditable='true'], [contenteditable=''], .ProseMirror") || document.querySelector(".key-global-drawer")) {
        (window as unknown as { key?: { nativeEditHistory?: (undo: boolean) => void } }).key?.nativeEditHistory?.(value);
        return;
      }
      void stepJournal(invoke, workspaceId, value).then(message => { toast(message ?? "Done"); client?.refresh(); }).catch(() => reportError("Could not change the last action. Try again."));
    });
  }, [focused, on, invoke, workspaceId, client]);
  useEffect(() => {
    if (!focused) return;
    const keydown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if ((!page.current?.contains(target) && target !== document.body) || target?.closest("input, textarea, select, [contenteditable='true'], [contenteditable=''], .ProseMirror") || document.querySelector(".key-global-drawer")) return;
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "z") {
        event.preventDefault();
        void stepJournal(invoke, workspaceId, !event.shiftKey).then(message => { toast(message ?? "Done"); client?.refresh(); }).catch(() => reportError("Could not undo this action. Try again."));
      } else if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "a") {
        event.preventDefault();
        if (total) selectRange(0, total - 1);
      } else if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key === "Enter") {
        event.preventDefault(); addRow();
      } else if ((event.key === "Delete" || event.key === "Backspace") && selected.size) {
        event.preventDefault(); removeSelected();
      }
    };
    document.addEventListener("keydown", keydown, true);
    return () => document.removeEventListener("keydown", keydown, true);
  });
  const viewsWithoutColumn = (id: string, deleting: boolean) => (client?.schema?.views ?? []).map(view => {
    const current = viewRef.current && viewRef.current.id === view.id ? viewRef.current : view;
    return removeColumnFromView(current, id, deleting);
  }).filter((view, index) => JSON.stringify(view) !== JSON.stringify(client?.schema?.views[index]));
  type IndexedRow = DatabaseRow & { index: number; refs: ResolvedDatabaseRef[] };
  const columnList = client?.schema?.columns ?? [];
  const visibleColumns = resolveColumns(columnList.map(column => ({ id: column.id, width: 180 })), viewState.columns).filter(column => !column.hidden).map(column => column.column.id);
  const columns: DatabaseColumn<IndexedRow>[] = columnList.map(column => {
    const index = visibleColumns.indexOf(column.id);
    return ({
    id: column.id, label: column.name, width: 180, sortField: column.id, icon: columnTypeIcon(column.type), numeric: column.type === "number",
    onRename: name => client && void rowAction(async () => { await client.apply([{ type: "updateColumn", column: { ...column, name } }]); }),
    onType: column.id === client?.schema?.titleColumn ? undefined : point => setColumnPicker({ ...point, column }),
    onFilter: savedView && Object.keys(operators).length ? () => setFilterRequest({ columnId: column.id, token: ++filterRequestSequence.current }) : undefined,
    onLookup: column.type === "lookup" ? point => setLookupPicker({ ...point, column }) : undefined,
    onDelete: column.id === client?.schema?.titleColumn ? undefined : () => client && void rowAction(async () => {
      const views = viewsWithoutColumn(column.id, true);
      await client.apply([...views.map(view => ({ type: "updateView" as const, view })), { type: "deleteColumn", columnId: column.id }]);
    }),
    onEdit: ["select", "multiSelect"].includes(column.type) ? () => setColumnEditor(column) : undefined, editLabel: "Edit options…",
    render: row => <>{column.id === client?.schema?.titleColumn && <span className="key-db-row-affordances">
      {manualOrder && <Button type="button" className="key-db-row-grip" draggable aria-label="Drag row" title="Drag row"
        onMouseDown={event => event.stopPropagation()} onDragStart={event => { dragging.current = { id: row.id, index: row.index }; event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", row.id); }}><Icon name="grip" size={12} /></Button>}
      <Button type="button" className="key-db-row-open" aria-label="Open row" title="Open row" onMouseDown={event => event.stopPropagation()} onClick={event => { event.stopPropagation(); setPeek({ id: row.id, index: row.index }); }}><Icon name="external" size={12} /></Button>
    </span>}<DatabaseCell column={column} row={row} position={{ row: row.index, column: index }} refs={row.refs} invoke={invoke} workspaceId={workspaceId}
      onCreateOption={(name, selected) => createDatabaseOption(client!, column, row.id, name, selected)}
      editOnMount={row.id === newRow && column.id === client?.schema?.titleColumn} onEditStarted={() => setNewRow(undefined)}
      onSelect={() => setPosition({ row: row.index, column: index })}
      onReturn={() => { focus.current = { row: row.index, column: index }; setPosition({ row: row.index, column: index }); }}
      onMove={(key, shift) => {
        const next = moveCell({ row: row.index, column: index }, key, shift, total ?? 0, visibleColumns.length);
        focus.current = next;
        setPosition(next);
        view.current?.scrollToIndex(next.row);
      }}
      onCommit={async value => {
        return client!.apply([{ type: "setCell", rowId: row.id, columnId: column.id, value }]);
      }} /></>,
  });
  });
  return <section ref={page} className="key-user-database" aria-label="Database">
    <DatabaseViewTabs views={client?.schema?.views ?? []} selectedId={viewId}
      onSelect={id => { setRevealAll(false); setHighlighted(undefined); setViewId(id); setSearch(""); }}
      onAdd={() => setViewDialog(true)}
      onRename={(target, name) => client && void rowAction(async () => {
        await client.apply([{ type: "updateView", view: { ...target, name } }]);
        await client.open();
      })}
      onDuplicate={target => void rowAction(() => duplicateView(target))}
      onDelete={target => client && void rowAction(async () => {
        await client.apply([{ type: "deleteView", viewId: String(target.id) }]);
        await client.open();
        if (target.id === viewId) setViewId(undefined);
      })} />
    {viewDialog && <DatabaseViewNameSheet title="Add view" initial="" onSave={saveViewName} onClose={() => setViewDialog(false)} />}
    <div className="key-db-row-actions">
      <Button type="button" disabled={!client?.schema || busy} onClick={() => setBoundOpen(true)}>Add from library…</Button>
    </div>
    {boundOpen && client && <DatabaseBoundSheet invoke={invoke} workspaceId={workspaceId} onSave={async subjects => { await insertBoundDatabaseRows(commands, client, subjects); }} onClose={() => setBoundOpen(false)} />}
    {peek && client && <DatabaseRowPeek key={peek.id} client={client} rowId={peek.id} index={peek.index} spec={spec} invoke={invoke} workspaceId={workspaceId} onClose={() => setPeek(undefined)} />}
    {savedView && client?.schema && <UserDatabaseToolbar columns={columns} storedColumns={columnList} viewState={viewState}
      filter={(savedView.filter ?? null) as DatabaseFilter | null} operators={operators} invoke={invoke} workspaceId={workspaceId} search={search}
      onSearch={value => { setRevealAll(false); setSearch(value); }} onViewChange={updateView}
      onFilter={filter => saveView({ ...savedView, filter })} filterRequest={filterRequest} />}
    {columnEditor && client && <DatabaseOptionsSheet key={columnEditor.id} column={columnEditor}
      onSave={async column => { await client.apply([{ type: "updateColumn", column }]); }} onClose={() => setColumnEditor(undefined)} />}
    {columnPicker && client && <DatabaseColumnTypeMenu x={columnPicker.x} y={columnPicker.y} onClose={() => setColumnPicker(undefined)} onChoose={type => void rowAction(async () => {
      if (columnPicker.column) {
        const column = columnPicker.column;
        const config = column.config && typeof column.config === "object" && !Array.isArray(column.config) ? column.config as Record<string, unknown> : {};
        const views = type === column.type ? [] : viewsWithoutColumn(column.id, false);
        await client.apply([...views.map(view => ({ type: "updateView" as const, view })), { type: "updateColumn", column: { ...column, type, config: type === "lookup" && !config.field && !config.property ? { ...config, field: "title" } : config } }]);
      } else {
        const column = columnOfType(`c_${crypto.randomUUID()}`, type);
        await client.apply([{ type: "addColumn", column }]);
        await client.open();
        setRenameColumnId(column.id);
      }
    })} />}
    {lookupPicker && client && <DatabaseLookupMenu x={lookupPicker.x} y={lookupPicker.y} onClose={() => setLookupPicker(undefined)} onChoose={choice => void rowAction(async () => {
      const column = lookupPicker.column;
      const config = column.config && typeof column.config === "object" && !Array.isArray(column.config) ? { ...column.config as Record<string, unknown> } : {};
      delete config.field; delete config.property;
      await client.apply([{ type: "updateColumn", column: { ...column, config: { ...config, ...choice } } }]);
    })} />}
    {revealAll && <p>Showing all rows to reveal the row. <Button type="button" onClick={() => { setRevealAll(false); setHighlighted(undefined); }}>Return to view</Button></p>}
    {rowMenu && <ContextMenu x={rowMenu.x} y={rowMenu.y} label="Row" onClose={() => setRowMenu(undefined)}>{close => <>
      <Button type="button" role="menuitem" onClick={() => { setPeek({ id: rowMenu.id, index: rowMenu.index }); close(); }}>Open</Button>
      <Button type="button" role="menuitem" onClick={() => { addRow({ id: rowMenu.id, below: false }); close(); }}>Insert Above</Button>
      <Button type="button" role="menuitem" onClick={() => { addRow({ id: rowMenu.id, below: true }); close(); }}>Insert Below</Button>
      <Button type="button" role="menuitem" onClick={() => { const id = rowMenu.id; close(); void rowAction(async () => {
        const source = await commands.row(client!.databaseId, id);
        if (!source) throw new Error("The row no longer exists.");
        const newId = `r_${crypto.randomUUID()}`;
        showTitleColumn();
        const cells = Object.fromEntries(columnList.filter(column => !["lookup", "createdAt", "updatedAt"].includes(column.type)).map(column => [column.id, source.cells[column.id] ?? null]));
        if (source.subject && client?.schema) {
          const [subject] = await commands.resolve([source.subject]);
          cells[client.schema.titleColumn] = subject?.title ?? "";
        }
        await insertAdjacentDatabaseRow(commands, client!, id, true, newId, { cells, body: source.body });
        await revealNewRow(newId);
      }); }}>Duplicate</Button>
      <Button type="button" role="menuitem" onClick={() => { close(); if (client) void rowAction(async () => { await client.apply([{ type: "deleteRow", rowId: rowMenu.id }]); setSelected(new Map()); }); }}>Delete</Button>
    </>}</ContextMenu>}
    {total !== undefined && <>
      <DatabaseView ref={view} rows={[]} range={{ total, groups: client?.groups, renderGroup: group => groupLabel(group.value), rowAt: index => {
        const window = client?.getWindow(index);
        const row = window?.rows[index % 200];
        return row ? { ...row, index, refs: window!.resolvedRefs } : undefined;
      } }}
        rowId={row => row.id} rowAttrs={row => ({ "data-linked-row": row.id === highlighted ? "true" : undefined })} state={viewState}
        onChange={updateView} columns={columns} label="Database rows" empty={<p>No rows</p>}
        isSelected={row => selected.has(row.id)} isFocused={row => row.index === position.row}
        onPointer={(row, event) => {
          if (event.shiftKey && selectionAnchor.current !== undefined) selectRange(selectionAnchor.current, row.index);
          else { selectionRequest.current++; selectionAnchor.current = row.index; setSelected(previous => selectDatabaseRow(previous, row.id, row.index, event.metaKey || event.ctrlKey)); }
        }} onOpen={row => setPeek({ id: row.id, index: row.index })}
        onRowContextMenu={(row, event) => { if ((event.target as HTMLElement).closest("input, textarea, select, [contenteditable='true']")) return; event.preventDefault(); setSelected(previous => previous.has(row.id) ? previous : new Map([[row.id, row.index]])); setRowMenu({ id: row.id, index: row.index, x: event.clientX, y: event.clientY }); }}
        renameColumnId={renameColumnId} onColumnRenameStarted={() => setRenameColumnId(undefined)}
        tableHeaderEnd={<Button type="button" className="key-db-add-column" aria-label="Add column" title="Add column" onClick={event => { const rect = event.currentTarget.getBoundingClientRect(); setColumnPicker({ x: rect.left, y: rect.bottom }); }}><Icon name="plus" size={14} /></Button>}
        dragHandleOnly tableFooter={<Button type="button" className="key-db-new-row" aria-keyshortcuts="Meta+Enter Control+Enter" onClick={() => addRow()}><Icon name="plus" size={13} /> New</Button>}
        onDragStart={manualOrder ? (row, event) => { dragging.current = { id: row.id, index: row.index }; event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", row.id); } : undefined}
        onDrop={manualOrder ? (row, event) => {
          event.preventDefault();
          const moving = dragging.current;
          dragging.current = null;
          if (client && moving) void rowAction(() => moveDatabaseRow(commands, client, moving, { id: row.id, index: row.index }));
        } : undefined}
        onRange={(first, last) => { if (last >= first) client?.setViewport(spec, first, last - first + 1, focused ? "foreground" : "visible"); }}
        renderListRow={() => null} renderCard={() => null} />
    </>}
  </section>;
}
