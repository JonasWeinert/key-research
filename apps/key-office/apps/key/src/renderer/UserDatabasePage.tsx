import { useEffect, useRef, useState } from "react";
import { DatabaseView, DatabaseColumnMenu, DatabaseSortMenu, DatabaseGroupMenu, type DatabaseColumn, type DatabaseViewHandle } from "./DatabaseView";
import { DatabaseClient, databaseCommands, type DatabaseRow, type ResolvedDatabaseRef } from "./database-client";
import { DatabaseCell } from "./DatabaseCell";
import { moveCell, type CellPosition } from "./database-cell-model";
import { deleteDatabaseRows, insertBoundDatabaseRows, insertDatabaseRow, moveDatabaseRow, selectDatabaseRow, undoDatabaseChange } from "./database-rows-model";
import { columnViewState, newColumn } from "./database-column-model";
import { applyViewPatch, groupLabel, viewSpec } from "./database-view-spec";
import { DatabaseViewNameSheet } from "./DatabaseViewNameSheet";
import { DatabaseFilterSheet } from "./DatabaseFilterSheet";
import { DatabaseBoundSheet } from "./DatabaseBoundSheet";
import { DatabaseRowPeek } from "./DatabaseRowPeek";
import type { DatabaseFilter } from "./database-client";
import { DatabaseColumnSheet } from "./DatabaseColumnSheet";
import type { DatabaseColumn as StoredColumn } from "./database-client";
import type { DatabaseViewState } from "./database-view-model";
import { resolveColumns } from "./database-view-model";
import type { Invoke } from "./library-api";
import type { RecordItem } from "./WorkspaceContent";
import "./user-database.css";

/** Table records have a host schema; legacy saved views stay in WorkspaceContent. */
export default function UserDatabasePage({ record, workspaceId, invoke, on, visible, focused = visible, reveal }: {
  record: RecordItem;
  workspaceId: string;
  invoke: Invoke;
  on: (event: string, callback: (value: unknown) => void) => () => void;
  visible: boolean;
  focused?: boolean;
  reveal?: { rowId: string; token: string };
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
  const [viewId, setViewId] = useState<string>();
  const [viewDialog, setViewDialog] = useState<"add" | "rename" | "duplicate">();
  const [deleteView, setDeleteView] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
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
    void databaseCommands(invoke, workspaceId).operators(types).then(value => { if (active) setOperators(value); }).catch(error => { if (active) setEditError(error); });
    return () => { active = false; };
  }, [client?.schema, invoke, workspaceId]);
  useEffect(() => {
    if (!focus.current) return;
    const target = page.current?.querySelector<HTMLElement>(`[data-db-row="${focus.current.row}"][data-db-column="${focus.current.column}"]`);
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
  const spec = revealAll ? {} : viewSpec(savedView, search);
  const specKey = JSON.stringify(spec);
  useEffect(() => {
    if (!client) return;
    client.setViewport(spec, 0, 40, focused ? "foreground" : "visible");
    view.current?.scrollToIndex(0);
    setSelected(new Map());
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
      if (index === null) { setEditError("This database row no longer exists."); return; }
      setHighlighted(reveal.rowId);
      setPosition({ row: index, column: 0 });
      client.setViewport(spec, index, 40, focused ? "foreground" : "visible");
      setRevealScroll(index);
    }).catch(error => { if (active) setEditError(error); });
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
    void client.apply([{ type: "updateView", view: next }]).catch(error => setEditError(error)).finally(() => {
      viewWrites.current--;
      if (!viewWrites.current) void client.open().catch(error => setEditError(error));
    });
  };
  const updateView = (patch: Partial<DatabaseViewState>) => {
    setRevealAll(false);
    if (viewRef.current) saveView(applyViewPatch(viewRef.current, patch));
  };
  const saveViewName = async (name: string) => {
    if (!client?.schema || !viewDialog) return;
    if (viewDialog === "rename" && viewRef.current) {
      await client.apply([{ type: "updateView", view: { ...viewRef.current, name } }]);
      await client.open();
      return;
    }
    const id = `v_${crypto.randomUUID()}`;
    const next = viewDialog === "duplicate" && viewRef.current
      ? { ...viewRef.current, id, name }
      : { id, name, layout: "table", filter: null, sorts: [], group: null, columns: client.schema.columns.map(column => ({ id: column.id, width: 180, hidden: false, pinned: false })) };
    await client.apply([{ type: "addView", view: next }]);
    await client.open();
    setViewId(id);
  };
  type IndexedRow = DatabaseRow & { index: number; refs: ResolvedDatabaseRef[] };
  const columnList = client?.schema?.columns ?? [];
  const visibleColumns = resolveColumns(columnList.map(column => ({ id: column.id, width: 180 })), viewState.columns).filter(column => !column.hidden).map(column => column.column.id);
  const columns: DatabaseColumn<IndexedRow>[] = columnList.map(column => {
    const index = visibleColumns.indexOf(column.id);
    return ({
    id: column.id, label: column.name, width: 180, sortField: column.id,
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
    <div className="key-db-view-tabs" role="tablist" aria-label="Database views">
      {client?.schema?.views.map(item => <button type="button" role="tab" key={String(item.id)} aria-selected={item.id === viewId} onClick={() => { setRevealAll(false); setHighlighted(undefined); setViewId(String(item.id)); setSearch(""); setDeleteView(false); }}>{String(item.name ?? "View")}</button>)}
      <button type="button" onClick={() => setViewDialog("add")}>Add view</button>
      {savedView && <><button type="button" onClick={() => setViewDialog("rename")}>Rename</button><button type="button" onClick={() => setViewDialog("duplicate")}>Duplicate</button>
        {!deleteView ? <button type="button" disabled={(client?.schema?.views.length ?? 0) <= 1} onClick={() => setDeleteView(true)}>Delete view…</button> : <><button type="button" onClick={() => client && void rowAction(async () => { await client.apply([{ type: "deleteView", viewId: String(savedView.id) }]); await client.open(); setViewId(undefined); setDeleteView(false); })}>Confirm delete</button><button type="button" onClick={() => setDeleteView(false)}>Cancel</button></>}
      </>}
    </div>
    {viewDialog && <DatabaseViewNameSheet key={`${viewDialog}:${viewId ?? ""}`} title={viewDialog === "add" ? "Add view" : viewDialog === "rename" ? "Rename view" : "Duplicate view"} initial={viewDialog === "add" ? "" : `${String(savedView?.name ?? "View")}${viewDialog === "duplicate" ? " copy" : ""}`} onSave={saveViewName} onClose={() => setViewDialog(undefined)} />}
    <div className="key-db-row-actions">
      <button type="button" disabled={!client || busy} onClick={() => client && void rowAction(() => insertDatabaseRow(commands, client))}>Add row</button>
      <button type="button" disabled={!client?.schema || busy} onClick={() => setBoundOpen(true)}>Add from library…</button>
      <button type="button" disabled={!client || busy || !selectedRow || !manualOrder} onClick={() => client && selectedRow && void rowAction(() => insertDatabaseRow(commands, client, { id: selectedRow[0], index: selectedRow[1] }))}>Add row below</button>
      <button type="button" disabled={!selectedRow} onClick={() => selectedRow && setPeek({ id: selectedRow[0], index: selectedRow[1] })}>Open row</button>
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
    {boundOpen && client && <DatabaseBoundSheet invoke={invoke} workspaceId={workspaceId} onSave={async subjects => { await insertBoundDatabaseRows(commands, client, subjects); }} onClose={() => setBoundOpen(false)} />}
    {peek && client && <DatabaseRowPeek key={peek.id} client={client} rowId={peek.id} index={peek.index} spec={spec} invoke={invoke} workspaceId={workspaceId} onClose={() => setPeek(undefined)} />}
    <div className="key-db-row-actions">
      <button type="button" disabled={!client?.schema} onClick={() => setColumnEditor({ column: newColumn(`c_${crypto.randomUUID()}`), creating: true })}>Add column</button>
      {savedView && <DatabaseColumnMenu columns={columns} settings={viewState} onChange={updateView} />}
      {savedView && <DatabaseSortMenu sorts={viewState.sorts} fields={columnList.map(column => [column.id, column.name])} allowEmpty onChange={sorts => updateView({ sorts })} />}
      {savedView && <DatabaseGroupMenu group={viewState.group} fields={columnList.map(column => [column.id, column.name])} onChange={group => updateView({ group })} />}
      <button type="button" disabled={!savedView || !Object.keys(operators).length} onClick={() => setFilterOpen(true)}>Filter</button>
      <input aria-label="Search database" placeholder="Search" value={search} onChange={event => { setRevealAll(false); setSearch(event.target.value); }} />
    </div>
    {filterOpen && savedView && <DatabaseFilterSheet initial={(savedView.filter ?? null) as DatabaseFilter | null} columns={columnList} operators={operators} invoke={invoke} workspaceId={workspaceId} onClose={() => setFilterOpen(false)} onSave={filter => { saveView({ ...savedView, filter }); setFilterOpen(false); }} />}
    {columnEditor && client?.schema && <DatabaseColumnSheet key={columnEditor.column.id} initial={columnEditor.column} creating={columnEditor.creating} titleColumn={client.schema.titleColumn}
      onSave={async column => { await client.apply([columnEditor.creating ? { type: "addColumn", column } : { type: "updateColumn", column }]); }}
      onDelete={async column => { await client.apply([{ type: "deleteColumn", columnId: column.id }]); }} onClose={() => setColumnEditor(undefined)} />}
    {revealAll && <p>Showing all rows to reveal the linked row. <button type="button" onClick={() => { setRevealAll(false); setHighlighted(undefined); }}>Return to view</button></p>}
    {client?.error != null && <p role="alert">{String(client.error)}</p>}
    {editError != null && <p role="alert">{String(editError)}</p>}
    {total !== undefined && <>
      <p>{total} {total === 1 ? "row" : "rows"}</p>
      <DatabaseView ref={view} rows={[]} range={{ total, groups: client?.groups, renderGroup: group => groupLabel(group.value), rowAt: index => {
        const window = client?.getWindow(index);
        const row = window?.rows[index % 200];
        return row ? { ...row, index, refs: window!.resolvedRefs } : undefined;
      } }}
        rowId={row => row.id} rowAttrs={row => ({ "data-linked-row": row.id === highlighted ? "true" : undefined })} state={viewState}
        onChange={updateView} columns={columns} label="Database rows" empty={<p>No rows</p>}
        isSelected={row => selected.has(row.id)} isFocused={row => row.index === position.row}
        onPointer={(row, event) => setSelected(previous => selectDatabaseRow(previous, row.id, row.index, event.metaKey || event.ctrlKey))} onOpen={row => setPeek({ id: row.id, index: row.index })}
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
