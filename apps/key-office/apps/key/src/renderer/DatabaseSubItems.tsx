import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Checkbox, Input } from "@key/design-system";
import { toast } from "./item-actions";
import { displayCell } from "./database-cell-model";
import { databaseCommands, type DatabaseClient, type DatabaseWindowRow, type ResolvedDatabaseRef } from "./database-client";
import { openDatabaseReference } from "./DatabaseRelationChips";
import { prepareInsertDatabaseRow } from "./database-rows-model";
import type { Invoke } from "./library-api";

/** Direct children are queried by the host, independent of the current view's filter. */
export function DatabaseSubItems({ client, rowId, invoke, workspaceId, leave }: {
  client: DatabaseClient; rowId: string; invoke: Invoke; workspaceId: string; leave: (action: () => void | Promise<void>) => Promise<void>;
}) {
  const [page, setPage] = useState<{ rows: DatabaseWindowRow[]; refs: ResolvedDatabaseRef[]; total: number }>({ rows: [], refs: [], total: 0 });
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const writes = useRef(new Map<string, { confirmed: boolean; pending: { value: boolean }[] }>());
  const commands = useCallback(() => databaseCommands(invoke, workspaceId), [invoke, workspaceId]);
  const load = useCallback(async (offset = 0) => {
    const result = await commands().window(client.databaseId, { filter: { kind: "condition", column: "$parent", op: "is", value: rowId } }, offset, 50);
    const rows = result.rows.map(row => {
      const column = client.schema?.doneColumn;
      const state = column ? writes.current.get(JSON.stringify([row.id, column])) : undefined;
      return state && column && state.pending.length ? { ...row, cells: { ...row.cells, [column]: state.pending[state.pending.length - 1].value } } : row;
    });
    setPage(previous => offset ? { rows: [...previous.rows, ...rows], refs: [...previous.refs, ...result.resolvedRefs], total: result.total } : { rows, refs: result.resolvedRefs, total: result.total });
  }, [client, commands, rowId]);
  useEffect(() => { let active = true; setPage({ rows: [], refs: [], total: 0 });
    const run = async () => {
      const result = await commands().window(client.databaseId, { filter: { kind: "condition", column: "$parent", op: "is", value: rowId } }, 0, 50);
      if (active) setPage({ rows: result.rows, refs: result.resolvedRefs, total: result.total });
    };
    void run().catch(() => { if (active) toast("Could not load sub-items. Try again."); });
    return () => { active = false; writes.current.clear(); };
  }, [client, commands, rowId]);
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
    {page.rows.length < page.total && <Button type="button" onClick={() => void load(page.rows.length).catch(() => toast("Could not load sub-items. Try again."))}>Show more</Button>}
    <form onSubmit={event => { event.preventDefault(); void add(); }}><Input aria-label="New sub-item title" value={title} onChange={event => setTitle(event.target.value)} placeholder="New sub-item" /><Button type="submit" disabled={busy || !title.trim()}>Add</Button></form>
  </section>;
}
