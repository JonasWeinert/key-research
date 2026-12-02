import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Checkbox, Input } from "@key/design-system";
import { toast } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import { displayCell } from "./database-cell-model";
import { databaseCommands, type DatabaseClient, type DatabaseWindowRow, type ResolvedDatabaseRef } from "../../../apps/key-office/apps/key/src/renderer/database-client";
import { openDatabaseReference } from "./DatabaseRelationChips";
import { prepareInsertDatabaseRow } from "./database-rows-model";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { subscribeDatabaseRefresh } from "./database-events";

/** Direct children are queried by the host, independent of the current view's filter. */
export function DatabaseSubItems({ client, rowId, invoke, workspaceId, on, leave }: {
  client: DatabaseClient; rowId: string; invoke: Invoke; workspaceId: string; leave: (action: () => void | Promise<void>) => Promise<void>;
  on?: (event: string, callback: (value: unknown) => void) => () => void;
}) {
  const [page, setPage] = useState<{ rows: DatabaseWindowRow[]; refs: ResolvedDatabaseRef[]; total: number; offset: number }>({ rows: [], refs: [], total: 0, offset: 0 });
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const writes = useRef(new Map<string, { confirmed: boolean; pending: { value: boolean }[] }>());
  const request = useRef(0);
  const pageOffset = useRef(0);
  const commands = useCallback(() => databaseCommands(workspaceId), [invoke, workspaceId]);
  const load: (offset?: number) => Promise<void> = useCallback(async (offset = 0): Promise<void> => {
    const currentRequest = ++request.current;
    // Later pages use the cell-ref command for labels; the row window also supplies
    // checkbox and title-column values needed by this editable child list.
    const links = offset > 0 ? await commands().cellRefs(client.databaseId, rowId, "$subitems", offset, 50) : undefined;
    const result = await commands().window(client.databaseId, { filter: { kind: "condition", column: "$parent", op: "is", value: rowId } }, offset, 50);
    if (currentRequest !== request.current) return;
    if (offset > 0 && offset >= result.total) return load(result.total ? Math.floor((result.total - 1) / 50) * 50 : 0);
    const rows = result.rows.map(row => {
      const column = client.schema?.doneColumn;
      const state = column ? writes.current.get(JSON.stringify([row.id, column])) : undefined;
      return state && column && state.pending.length ? { ...row, cells: { ...row.cells, [column]: state.pending[state.pending.length - 1].value } } : row;
    });
    pageOffset.current = offset;
    setPage({ rows, refs: links?.resolvedRefs ?? result.resolvedRefs, total: result.total, offset });
  }, [client, commands, rowId]);
  useEffect(() => { let active = true; pageOffset.current = 0; setPage({ rows: [], refs: [], total: 0, offset: 0 });
    void load().catch(() => { if (active) toast("Could not load sub-items. Try again."); });
    return () => { active = false; request.current++; writes.current.clear(); };
  }, [load]);
  useEffect(() => {
    if (!on) return;
    let active = true;
    const refresh = () => { void client.whenSettled().then(() => active ? load(pageOffset.current) : undefined).catch(() => { if (active) toast("Could not load sub-items. Try again."); }); };
    const off = subscribeDatabaseRefresh(on, workspaceId, client.databaseId, refresh);
    return () => { active = false; off(); };
  }, [on, client, workspaceId, load]);
  const titleColumn = client.schema?.columns.find(column => column.id === client.schema?.titleColumn);
  const checkColumn = client.schema?.columns.find(column => column.id === client.schema?.doneColumn && column.type === "checkbox");
  const add = async () => {
    if (!title.trim() || !titleColumn || busy) return;
    setBusy(true);
    try {
      const ops = await prepareInsertDatabaseRow(commands(), client);
      const op = ops[0];
      if (op?.type !== "addRow") throw Error("Could not prepare sub-item");
      await client.apply([{ ...op, parentId: rowId, cells: { [titleColumn.id]: title.trim() } }]);
      setTitle(""); await load();
    } catch { toast("Could not add the sub-item. Try again."); }
    finally { setBusy(false); }
  };
  return <section className="key-db-subitems" aria-label="Sub-items">
    <h3>Sub-items{page.total ? ` (${page.total})` : ""}</h3>
    {page.rows.map(row => <div className="key-db-subitem" key={row.id}>
      {checkColumn && <Checkbox label={`Check ${titleColumn ? displayCell(titleColumn, row, page.refs) || "Untitled row" : "sub-item"}`} checked={row.cells[checkColumn.id] === true} onChange={value => {
        const key = JSON.stringify([row.id, checkColumn.id]);
        let state = writes.current.get(key);
        if (!state) { state = { confirmed: row.cells[checkColumn.id] === true, pending: [] }; writes.current.set(key, state); }
        const edit = { value };
        state.pending.push(edit);
        setPage(previous => ({ ...previous, rows: previous.rows.map(item => item.id === row.id ? { ...item, cells: { ...item.cells, [checkColumn.id]: value } } : item) }));
        void client.apply([{ type: "setCell", rowId: row.id, columnId: checkColumn.id, value }]).then(result => {
          const saved = result.rows.find(item => item.id === row.id);
          state.confirmed = saved && Object.prototype.hasOwnProperty.call(saved.cells, checkColumn.id) ? saved.cells[checkColumn.id] === true : value;
        }).catch(() => toast("Could not update the sub-item. Try again.")).finally(() => {
          state.pending = state.pending.filter(item => item !== edit);
          if (writes.current.get(key) !== state) return;
          const displayed = state.pending.length ? state.pending[state.pending.length - 1].value : state.confirmed;
          if (!state.pending.length) writes.current.delete(key);
          setPage(previous => ({ ...previous, rows: previous.rows.map(item => item.id === row.id ? { ...item, cells: { ...item.cells, [checkColumn.id]: displayed } } : item) }));
        });
      }} />}
      <Button type="button" onClick={() => void leave(() => openDatabaseReference({ kind: "record", id: client.databaseId, anchor: `row:${row.id}` }, [], invoke, workspaceId))}>{titleColumn ? displayCell(titleColumn, row, page.refs) || "Untitled row" : "Untitled row"}</Button>
    </div>)}
    {(page.offset > 0 || page.offset + page.rows.length < page.total) && <div className="key-db-layout-pages">
      <span>Sub-items {page.offset + 1}–{page.offset + page.rows.length} of {page.total}</span>
      <Button type="button" disabled={!page.offset} onClick={() => void load(Math.max(0, page.offset - 50)).catch(() => toast("Could not load sub-items. Try again."))}>Previous</Button>
      <Button type="button" disabled={page.offset + page.rows.length >= page.total} onClick={() => void load(page.offset + page.rows.length).catch(() => toast("Could not load sub-items. Try again."))}>{page.offset + page.rows.length < page.total ? `+${page.total - page.offset - page.rows.length} more` : "Next"}</Button>
    </div>}
    <form onSubmit={event => { event.preventDefault(); void add(); }}><Input aria-label="New sub-item title" value={title} onChange={event => setTitle(event.target.value)} placeholder="New sub-item" /><Button type="submit" disabled={busy || !title.trim()}>Add</Button></form>
  </section>;
}
