import { useEffect, useMemo, useState } from "react";
import { DatabaseCalendar } from "./DatabaseCalendar";
import { calendarRange, calendarViewSpec, moveCalendarDate } from "./database-calendar-model";
import { databaseCommands, type DatabaseClient, type DatabaseViewSpec, type DatabaseWindowRow } from "./database-client";
import { prepareInsertDatabaseRow } from "./database-rows-model";
import type { Invoke } from "./library-api";

const PAGE = 200;
function today() { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; }
/** The host evaluates the visible interval and the undated tray separately. */
export function DatabaseCalendarView({ client, invoke, workspaceId, spec, dateColumn, mode, focused, on, onMode, onConfigure, onCreateDate, onOpen, onError }: {
  client: DatabaseClient; invoke: Invoke; workspaceId: string; spec: DatabaseViewSpec; dateColumn: string; mode: "month" | "week"; focused: boolean;
  on: (event: string, callback: (value: unknown) => void) => () => void; onMode: (mode: "month" | "week") => void; onConfigure: () => void; onCreateDate: () => void; onOpen: (row: DatabaseWindowRow) => void; onError: () => void;
}) {
  const commands = useMemo(() => databaseCommands(invoke, workspaceId), [invoke, workspaceId]);
  const [anchor, setAnchor] = useState(today);
  const [generation, setGeneration] = useState(0);
  const [dated, setDated] = useState<{ rows: DatabaseWindowRow[]; total: number }>({ rows: [], total: 0 });
  const [undated, setUndated] = useState<{ rows: DatabaseWindowRow[]; total: number }>({ rows: [], total: 0 });
  const [datedLimit, setDatedLimit] = useState(PAGE), [undatedLimit, setUndatedLimit] = useState(PAGE);
  const range = calendarRange(anchor, mode);
  const specKey = JSON.stringify(spec);
  const valid = client.schema?.columns.some(column => column.id === dateColumn && column.type === "date");
  useEffect(() => { const refresh = () => setGeneration(n => n + 1); const offDb = on("database-changed", value => { const event = value as { databaseId?: string; workspaceId?: string }; if (event?.databaseId === client.databaseId && event.workspaceId === workspaceId) refresh(); }); const offLibrary = on("library-changed", refresh); return () => { offDb(); offLibrary(); }; }, [on, client, workspaceId]);
  useEffect(() => { setDatedLimit(PAGE); setUndatedLimit(PAGE); }, [specKey, range.start, range.end, dateColumn]);
  useEffect(() => {
    if (!valid) return;
    let active = true;
    const fetch = async (isDated: boolean, limit: number) => {
      const view = calendarViewSpec(JSON.parse(specKey), dateColumn, isDated ? range : null);
      const rows: DatabaseWindowRow[] = [];
      let total = 0, revision: number | undefined;
      for (let offset = 0; offset < limit; offset += PAGE) {
        const result = await commands.window(client.databaseId, view, offset, PAGE, focused ? "foreground" : "visible");
        if (revision !== undefined && result.revision !== revision) throw Error("The calendar changed while loading");
        revision = result.revision; total = result.total; rows.push(...result.rows);
        if (!result.rows.length || rows.length >= total) break;
      }
      if (active) (isDated ? setDated : setUndated)({ rows, total });
    };
    void Promise.all([fetch(true, datedLimit), fetch(false, undatedLimit)]).catch(() => { if (active) onError(); });
    return () => { active = false; };
  }, [commands, client, valid, dateColumn, specKey, range.start, range.end, focused, generation, client.revision, datedLimit, undatedLimit]);
  if (!valid) return <div className="key-db-layout-empty"><p>Choose a date column to use this calendar.</p><button type="button" onClick={onConfigure}>Choose date column</button> <button type="button" onClick={onCreateDate}>Create date column</button></div>;
  const add = async (date: string) => { try { const ops = await prepareInsertDatabaseRow(commands, client); const op = ops[0]; if (op?.type !== "addRow") throw Error("Could not prepare row"); await client.apply([{ ...op, cells: { [dateColumn]: date } }]); setGeneration(n => n + 1); } catch { onError(); } };
  const move = async (row: DatabaseWindowRow, date: string, source?: string) => { const value = moveCalendarDate(row.cells[dateColumn], date, source); if (value === row.cells[dateColumn]) return; try { await client.apply([{ type: "setCell", rowId: row.id, columnId: dateColumn, value }]); setGeneration(n => n + 1); } catch { onError(); } };
  return <><DatabaseCalendar anchor={anchor} mode={mode} dateColumn={dateColumn} titleColumn={client.schema!.titleColumn} rows={dated.rows} undated={undated.rows} onAnchor={setAnchor} onMode={onMode} onAdd={date => void add(date)} onMove={(row, date, source) => void move(row, date, source)} onOpen={onOpen} />
    {dated.rows.length < dated.total && <button type="button" onClick={() => setDatedLimit(n => n + PAGE)}>Load more calendar rows</button>}
    {undated.rows.length < undated.total && <button type="button" onClick={() => setUndatedLimit(n => n + PAGE)}>Load more undated rows</button>}
  </>;
}
