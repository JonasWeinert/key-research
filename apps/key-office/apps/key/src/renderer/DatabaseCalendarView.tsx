import { useEffect, useMemo, useState } from "react";
import { Button } from "@key/design-system";
import { DatabaseCalendar } from "./DatabaseCalendar";
import { calendarRange, calendarViewSpec, moveCalendarDate } from "./database-calendar-model";
import { databaseCommands, type DatabaseClient, type DatabaseViewSpec, type DatabaseWindowRow, type ResolvedDatabaseRef } from "./database-client";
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
  const [dated, setDated] = useState<{ rows: DatabaseWindowRow[]; total: number; refs: ResolvedDatabaseRef[] }>({ rows: [], total: 0, refs: [] });
  const [undated, setUndated] = useState<{ rows: DatabaseWindowRow[]; total: number; refs: ResolvedDatabaseRef[] }>({ rows: [], total: 0, refs: [] });
  const [datedOffset, setDatedOffset] = useState(0), [undatedOffset, setUndatedOffset] = useState(0);
  const range = calendarRange(anchor, mode);
  const specKey = JSON.stringify(spec);
  const valid = client.schema?.columns.some(column => column.id === dateColumn && column.type === "date");
  useEffect(() => { const refresh = () => setGeneration(n => n + 1); const offDb = on("database-changed", value => { const event = value as { databaseId?: string; workspaceId?: string }; if (event?.databaseId === client.databaseId && event.workspaceId === workspaceId) refresh(); }); const offLibrary = on("library-changed", refresh); return () => { offDb(); offLibrary(); }; }, [on, client, workspaceId]);
  useEffect(() => { setDatedOffset(0); setUndatedOffset(0); }, [specKey, range.start, range.end, dateColumn]);
  useEffect(() => {
    if (!valid) return;
    let active = true;
    const fetch = async (isDated: boolean, offset: number) => {
      const view = calendarViewSpec(JSON.parse(specKey), dateColumn, isDated ? range : null);
      const result = await commands.window(client.databaseId, view, offset, PAGE, focused ? "foreground" : "visible");
      if (active && offset > 0 && offset >= result.total) { (isDated ? setDatedOffset : setUndatedOffset)(result.total ? Math.floor((result.total - 1) / PAGE) * PAGE : 0); return; }
      if (active) (isDated ? setDated : setUndated)({ rows: result.rows, total: result.total, refs: result.resolvedRefs });
    };
    void Promise.all([fetch(true, datedOffset), fetch(false, undatedOffset)]).catch(() => { if (active) onError(); });
    return () => { active = false; };
  }, [commands, client, valid, dateColumn, specKey, range.start, range.end, focused, generation, client.revision, datedOffset, undatedOffset]);
  if (!valid) return <div className="key-db-layout-empty"><p>Choose a date column to use this calendar.</p><Button type="button" onClick={onConfigure}>Choose date column</Button> <Button type="button" onClick={onCreateDate}>Create date column</Button></div>;
  const add = async (date: string) => { try { const ops = await prepareInsertDatabaseRow(commands, client); const op = ops[0]; if (op?.type !== "addRow") throw Error("Could not prepare row"); await client.apply([{ ...op, cells: { [dateColumn]: date } }]); setGeneration(n => n + 1); } catch { onError(); } };
  const move = async (row: DatabaseWindowRow, date: string, source?: string) => { const value = moveCalendarDate(row.cells[dateColumn], date, source); if (value === row.cells[dateColumn]) return; try { await client.apply([{ type: "setCell", rowId: row.id, columnId: dateColumn, value }]); setGeneration(n => n + 1); } catch { onError(); } };
  return <><DatabaseCalendar anchor={anchor} mode={mode} dateColumn={dateColumn} titleColumn={client.schema!.titleColumn} rows={dated.rows} undated={undated.rows} datedRefs={dated.refs} undatedRefs={undated.refs} onAnchor={setAnchor} onMode={onMode} onAdd={date => void add(date)} onMove={(row, date, source) => void move(row, date, source)} onOpen={onOpen} />
    {(datedOffset > 0 || datedOffset + PAGE < dated.total) && <div className="key-db-layout-pages"><span>Calendar rows {datedOffset + 1}–{Math.min(datedOffset + PAGE, dated.total)} of {dated.total}</span><Button type="button" disabled={!datedOffset} onClick={() => setDatedOffset(n => Math.max(0, n - PAGE))}>Previous</Button><Button type="button" disabled={datedOffset + PAGE >= dated.total} onClick={() => setDatedOffset(n => n + PAGE)}>Next</Button></div>}
    {(undatedOffset > 0 || undatedOffset + PAGE < undated.total) && <div className="key-db-layout-pages"><span>Undated rows {undatedOffset + 1}–{Math.min(undatedOffset + PAGE, undated.total)} of {undated.total}</span><Button type="button" disabled={!undatedOffset} onClick={() => setUndatedOffset(n => Math.max(0, n - PAGE))}>Previous</Button><Button type="button" disabled={undatedOffset + PAGE >= undated.total} onClick={() => setUndatedOffset(n => n + PAGE)}>Next</Button></div>}
  </>;
}
