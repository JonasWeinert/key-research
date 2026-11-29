import { useEffect, useRef, useState } from "react";
import { DatabaseView, DatabaseColumnMenu, type DatabaseColumn, type DatabaseViewHandle } from "./DatabaseView";
import { DatabaseClient, databaseCommands, type DatabaseRow, type ResolvedDatabaseRef } from "./database-client";
import { DatabaseCell } from "./DatabaseCell";
import { moveCell, type CellPosition } from "./database-cell-model";
import { deleteDatabaseRows, insertDatabaseRow, moveDatabaseRow, selectDatabaseRow, undoDatabaseChange } from "./database-rows-model";
import { columnViewState, newColumn, withColumnSettings } from "./database-column-model";
import { DatabaseColumnSheet } from "./DatabaseColumnSheet";
import type { DatabaseColumn as StoredColumn } from "./database-client";
import type { DatabaseViewState } from "./database-view-model";
import { resolveColumns } from "./database-view-model";
import type { Invoke } from "./library-api";
import type { RecordItem } from "./WorkspaceContent";
import "./user-database.css";

/** Table records have a host schema; legacy saved views stay in WorkspaceContent. */
export default function UserDatabasePage({ record, workspaceId, invoke, on, visible }: {
  record: RecordItem;
  workspaceId: string;
  invoke: Invoke;
  on: (event: string, callback: (value: unknown) => void) => () => void;
  visible: boolean;
}) {
  const [client, setClient] = useState<DatabaseClient>();
  const [, redraw] = useState(0);
  const [position, setPosition] = useState<CellPosition>({ row: 0, column: 0 });
  const [editError, setEditError] = useState<unknown>(null);
  const [selected, setSelected] = useState<Map<string, number>>(new Map());
  const [busy, setBusy] = useState(false);
  const [canUndo, setCanUndo] = useState(false);
  const [columnEditor, setColumnEditor] = useState<{ column: StoredColumn; creating: boolean }>();
  const [savedView, setSavedView] = useState<Record<string, unknown>>();
  const viewRef = useRef<Record<string, unknown> | undefined>(undefined);
  const viewWrites = useRef(0);
  const busyRef = useRef(false);
  const dragging = useRef<{ id: string; index: number } | null>(null);
  const view = useRef<DatabaseViewHandle>(null);
  const page = useRef<HTMLElement>(null);
  const focus = useRef<CellPosition | null>(null);
  useEffect(() => {
    let active = true;
    const next = new DatabaseClient(databaseCommands(invoke, workspaceId), workspaceId, record.id, on);
    setClient(next);
    const off = next.subscribe(() => redraw(n => n + 1));
    next.setViewport({}, 0, 40, visible ? "foreground" : "visible");
    void next.open().catch(error => { if (active) { next.error = error; redraw(n => n + 1); } });
    return () => { active = false; off(); next.dispose(); };
  }, [invoke, workspaceId, record.id, on]);
  useEffect(() => {
    if (viewWrites.current) return;
    const first = client?.schema?.views[0];
    if (first) { viewRef.current = first; setSavedView(first); }
  }, [client?.schema]);
  useEffect(() => {
    if (!focus.current) return;
    const target = page.current?.querySelector<HTMLButtonElement>(`[data-db-row="${focus.current.row}"][data-db-column="${focus.current.column}"]`);
    if (target) { target.focus(); focus.current = null; }
  });
  const total = client?.rowCount;
  const rowAction = async (operation: () => Promise<unknown>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setEditError(null);
    try { await operation(); }
    catch (error) { setEditError(error); }
    finally { busyRef.current = false; setBusy(false); }
  };
  const commands = databaseCommands(invoke, workspaceId);
  const selectedRow = selected.size === 1 ? [...selected.entries()][0] : undefined;
  const viewState = columnViewState(savedView);
  const updateView = (patch: Partial<DatabaseViewState>) => {
    if (!client || !viewRef.current || !patch.columns) return;
    const next = withColumnSettings(viewRef.current, patch.columns);
    viewRef.current = next;
    setSavedView(next);
    viewWrites.current++;
    void client.apply([{ type: "updateView", view: next }]).catch(error => setEditError(error)).finally(() => {
      viewWrites.current--;
      if (!viewWrites.current) void client.open().catch(error => setEditError(error));
    });
  };
  type IndexedRow = DatabaseRow & { index: number; refs: ResolvedDatabaseRef[] };
  const columnList = client?.schema?.columns ?? [];
  const visibleColumns = resolveColumns(columnList.map(column => ({ id: column.id, width: 180 })), viewState.columns).filter(column => !column.hidden).map(column => column.column.id);
  const columns: DatabaseColumn<IndexedRow>[] = columnList.map(column => {
    const index = visibleColumns.indexOf(column.id);
    return ({
    id: column.id, label: column.name, width: 180,
    onEdit: () => setColumnEditor({ column, creating: false }), editLabel: "Edit column…",
    render: row => <DatabaseCell column={column} row={row} position={{ row: row.index, column: index }} refs={row.refs} invoke={invoke} workspaceId={workspaceId}
      onSelect={() => setPosition({ row: row.index, column: index })}
      onReturn={() => { focus.current = { row: row.index, column: index }; setPosition({ row: row.index, column: index }); }}
      onMove={(key, shift) => {
        const next = moveCell({ row: row.index, column: index }, key, shift, total ?? 0, visibleColumns.length);
        focus.current = next;
        setPosition(next);
        view.current?.scrollToIndex(next.row);
      }}
      onCommit={async value => {
        try { setEditError(null); return await client!.apply([{ type: "setCell", rowId: row.id, columnId: column.id, value }]); }
        catch (error) { setEditError(error); throw error; }
      }} />,
  });
  });
  return <section ref={page} className="key-user-database" aria-label="Database">
    <h1>{record.title || "Untitled database"}</h1>
    <div className="key-db-row-actions">
      <button type="button" disabled={!client || busy} onClick={() => client && void rowAction(() => insertDatabaseRow(commands, client))}>Add row</button>
      <button type="button" disabled={!client || busy || !selectedRow} onClick={() => client && selectedRow && void rowAction(() => insertDatabaseRow(commands, client, { id: selectedRow[0], index: selectedRow[1] }))}>Add row below</button>
      <button type="button" disabled={!client || busy || !selected.size} onClick={() => client && void rowAction(async () => {
        const result = await deleteDatabaseRows(client, selected);
        setSelected(new Map());
        setCanUndo(!!result.entry);
      })}>Delete {selected.size ? `(${selected.size})` : "rows"}</button>
      {canUndo && <button type="button" disabled={busy} title="Undo the latest library action" onClick={() => void rowAction(async () => {
        await undoDatabaseChange(invoke, workspaceId);
        setCanUndo(false);
        client?.refresh();
      })}>Undo last action</button>}
    </div>
    <div className="key-db-row-actions">
      <button type="button" disabled={!client?.schema} onClick={() => setColumnEditor({ column: newColumn(`c_${crypto.randomUUID()}`), creating: true })}>Add column</button>
      {savedView && <DatabaseColumnMenu columns={columns} settings={viewState} onChange={updateView} />}
    </div>
    {columnEditor && client?.schema && <DatabaseColumnSheet key={columnEditor.column.id} initial={columnEditor.column} creating={columnEditor.creating} titleColumn={client.schema.titleColumn}
      onSave={async column => { await client.apply([columnEditor.creating ? { type: "addColumn", column } : { type: "updateColumn", column }]); }}
      onDelete={async column => { await client.apply([{ type: "deleteColumn", columnId: column.id }]); }} onClose={() => setColumnEditor(undefined)} />}
    {client?.error != null && <p role="alert">{String(client.error)}</p>}
    {editError != null && <p role="alert">{String(editError)}</p>}
    {total !== undefined && <>
      <p>{total} {total === 1 ? "row" : "rows"}</p>
      <DatabaseView ref={view} rows={[]} range={{ total, rowAt: index => {
        const window = client?.getWindow(index);
        const row = window?.rows[index % 200];
        return row ? { ...row, index, refs: window!.resolvedRefs } : undefined;
      } }}
        rowId={row => row.id} state={viewState}
        onChange={updateView} columns={columns} label="Database rows" empty={<p>No rows</p>}
        isSelected={row => selected.has(row.id)} isFocused={row => row.index === position.row}
        onPointer={(row, event) => setSelected(previous => selectDatabaseRow(previous, row.id, row.index, event.metaKey || event.ctrlKey))} onOpen={() => {}}
        onDragStart={(row, event) => { dragging.current = { id: row.id, index: row.index }; event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", row.id); }}
        onDrop={(row, event) => {
          event.preventDefault();
          const moving = dragging.current;
          dragging.current = null;
          if (client && moving) void rowAction(() => moveDatabaseRow(commands, client, moving, { id: row.id, index: row.index }));
        }}
        onRange={(first, last) => { if (last >= first) client?.setViewport({}, first, last - first + 1, visible ? "foreground" : "visible"); }}
        renderListRow={() => null} renderCard={() => null} />
    </>}
  </section>;
}
