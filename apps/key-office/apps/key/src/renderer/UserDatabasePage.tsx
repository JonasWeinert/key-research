import { useEffect, useState } from "react";
import { DatabaseView, type DatabaseColumn } from "./DatabaseView";
import { DatabaseClient, databaseCommands, type DatabaseRow } from "./database-client";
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
  useEffect(() => {
    let active = true;
    const next = new DatabaseClient(databaseCommands(invoke, workspaceId), workspaceId, record.id, on);
    setClient(next);
    const off = next.subscribe(() => redraw(n => n + 1));
    next.setViewport({}, 0, 40, visible ? "foreground" : "visible");
    void next.open().catch(error => { if (active) { next.error = error; redraw(n => n + 1); } });
    return () => { active = false; off(); next.dispose(); };
  }, [invoke, workspaceId, record.id, on]);
  const total = client?.rowCount;
  const columns: DatabaseColumn<DatabaseRow>[] = (client?.schema?.columns ?? []).map(column => ({
    id: column.id, label: column.name, width: 180,
    render: row => {
      const value = row.cells[column.id];
      return value == null ? "" : typeof value === "string" ? value : JSON.stringify(value);
    },
  }));
  return <section className="key-user-database" aria-label="Database">
    <h1>{record.title || "Untitled database"}</h1>
    {client?.error != null && <p role="alert">{String(client.error)}</p>}
    {total !== undefined && <>
      <p>{total} {total === 1 ? "row" : "rows"}</p>
      <DatabaseView rows={[]} range={{ total, rowAt: index => client?.getWindow(index)?.rows[index % 200] }}
        rowId={row => row.id} state={{ layout: "table", columns: [], sorts: [] }}
        onChange={() => {}} columns={columns} label="Database rows" empty={<p>No rows</p>}
        isSelected={() => false} isFocused={() => false} onPointer={() => {}} onOpen={() => {}}
        onRange={(first, last) => { if (last >= first) client?.setViewport({}, first, last - first + 1, visible ? "foreground" : "visible"); }}
        renderListRow={() => null} renderCard={() => null} />
    </>}
  </section>;
}
