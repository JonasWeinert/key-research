import { useEffect, useMemo, useRef, useState } from "react";
import { databaseCommands, type DatabaseClient, type DatabaseViewSpec, type DatabaseWindowRow } from "./database-client";
import { dayNumber } from "./database-calendar-model";
import { displayCell } from "./database-cell-model";
import { timelineBar, timelineDateOps, timelineTicks, timelineViewSpec, type TimelineZoom } from "./database-timeline-model";
import type { Invoke } from "./library-api";

const DAY = 86_400_000, DAYS = 366, PAGE = 200, ROW = 40;
const dateString = (day: number) => new Date(day * DAY).toISOString().slice(0, 10);
const localToday = () => { const date = new Date(); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`; };
const widths: Record<TimelineZoom, number> = { day: 36, week: 16, month: 6, quarter: 3 };

/** Rows and their ordering are supplied by the host for the visible time interval. */
export function DatabaseTimeline({ client, invoke, workspaceId, spec, startColumn, endColumn, zoom, properties, focused, on, onZoom, onConfigure, onCreateDate, onCollapse, onOpen, onError }: {
  client: DatabaseClient; invoke: Invoke; workspaceId: string; spec: DatabaseViewSpec; startColumn: string; endColumn?: string; zoom: TimelineZoom; properties: string[]; focused: boolean;
  on: (event: string, callback: (value: unknown) => void) => () => void; onZoom: (zoom: TimelineZoom) => void; onConfigure: () => void; onCreateDate: () => void; onCollapse: (row: DatabaseWindowRow) => void; onOpen: (row: DatabaseWindowRow) => void; onError: () => void;
}) {
  const commands = useMemo(() => databaseCommands(invoke, workspaceId), [invoke, workspaceId]);
  const [axisStart, setAxisStart] = useState(() => dayNumber(localToday())! - Math.floor(DAYS / 2));
  const [viewport, setViewport] = useState({ left: Math.floor(DAYS / 2) * widths[zoom], width: 800 });
  const [result, setResult] = useState<{ rows: DatabaseWindowRow[]; total: number; refs: import("./database-client").ResolvedDatabaseRef[] }>({ rows: [], total: 0, refs: [] });
  const [limit, setLimit] = useState(PAGE), [generation, setGeneration] = useState(0);
  const scroll = useRef<HTMLDivElement>(null);
  const gesture = useRef<{ row: DatabaseWindowRow; action: "move" | "start" | "end"; source: string } | null>(null);
  const width = widths[zoom], first = Math.max(0, Math.floor(viewport.left / width)), last = Math.min(DAYS - 1, Math.ceil((viewport.left + viewport.width) / width));
  const range = { start: dateString(axisStart + first), end: dateString(axisStart + last) };
  const specKey = JSON.stringify(spec);
  const columns = client.schema?.columns ?? [];
  const valid = columns.some(column => column.id === startColumn && column.type === "date") && (!endColumn || columns.some(column => column.id === endColumn && column.type === "date"));
  useEffect(() => {
    const element = scroll.current; if (!element) return;
    element.scrollLeft = Math.floor(DAYS / 2) * width - element.clientWidth / 2;
    const update = () => setViewport({ left: element.scrollLeft, width: element.clientWidth || 800 });
    update(); const observer = new ResizeObserver(update); observer.observe(element); return () => observer.disconnect();
  }, [width, axisStart, valid]);
  useEffect(() => { const refresh = () => setGeneration(n => n + 1); const offDb = on("database-changed", value => { const event = value as { databaseId?: string; workspaceId?: string }; if (event?.databaseId === client.databaseId && event.workspaceId === workspaceId) refresh(); }); const offLibrary = on("library-changed", refresh); return () => { offDb(); offLibrary(); }; }, [on, client, workspaceId]);
  useEffect(() => { setLimit(PAGE); }, [specKey, range.start, range.end, startColumn, endColumn]);
  useEffect(() => {
    if (!valid) return;
    let active = true;
    void (async () => {
      const view = timelineViewSpec(JSON.parse(specKey), startColumn, endColumn, range);
      const rows: DatabaseWindowRow[] = [], refs: import("./database-client").ResolvedDatabaseRef[] = [];
      let total = 0, revision: number | undefined;
      for (let offset = 0; offset < limit; offset += PAGE) {
        const page = await commands.window(client.databaseId, view, offset, PAGE, focused ? "foreground" : "visible");
        if (revision !== undefined && revision !== page.revision) throw Error("The timeline changed while loading");
        revision = page.revision; total = page.total; rows.push(...page.rows); refs.push(...page.resolvedRefs);
        if (!page.rows.length || rows.length >= total) break;
      }
      if (active) setResult({ rows, total, refs });
    })().catch(() => { if (active) onError(); });
    return () => { active = false; };
  }, [commands, client, valid, specKey, startColumn, endColumn, range.start, range.end, focused, generation, client.revision, limit]);
  if (!valid) return <div className="key-db-layout-empty"><p>Choose a date column to use this timeline.</p><button type="button" onClick={onConfigure}>Choose date column</button> <button type="button" onClick={onCreateDate}>Create date column</button></div>;
  const axisRange = { start: dateString(axisStart), end: dateString(axisStart + DAYS - 1) };
  const title = columns.find(column => column.id === client.schema?.titleColumn)!;
  const propertyColumns = properties.flatMap(id => { const column = columns.find(item => item.id === id); return column ? [column] : []; });
  const dateAt = (clientX: number) => { const element = scroll.current!; const rect = element.getBoundingClientRect(); const day = Math.max(0, Math.min(DAYS - 1, Math.floor((clientX - rect.left + element.scrollLeft) / width))); return dateString(axisStart + day); };
  const begin = (event: React.PointerEvent, row: DatabaseWindowRow, action: "move" | "start" | "end") => { event.preventDefault(); event.stopPropagation(); gesture.current = { row, action, source: dateAt(event.clientX) }; scroll.current?.setPointerCapture?.(event.pointerId); };
  const finish = (event: React.PointerEvent) => { const current = gesture.current; gesture.current = null; if (!current) return; const ops = timelineDateOps(current.row.id, startColumn, endColumn, current.row.cells[startColumn], endColumn ? current.row.cells[endColumn] : undefined, current.action, dateAt(event.clientX), current.source); if (ops.length) void client.apply(ops).then(() => setGeneration(n => n + 1)).catch(onError); };
  return <section className="key-db-timeline" aria-label="Timeline">
    <header className="key-db-timeline-toolbar"><button type="button" aria-label="Earlier dates" onClick={() => setAxisStart(n => n - 180)}>‹</button><button type="button" aria-label="Later dates" onClick={() => setAxisStart(n => n + 180)}>›</button><label>Zoom <select aria-label="Timeline zoom" value={zoom} onChange={event => onZoom(event.target.value as TimelineZoom)}><option value="day">Day</option><option value="week">Week</option><option value="month">Month</option><option value="quarter">Quarter</option></select></label></header>
    <div className="key-db-timeline-body"><div className="key-db-timeline-titles"><div className="key-db-timeline-title-head">Title</div>{result.rows.map(row => <div className="key-db-timeline-title" key={row.id} style={{ height: ROW, paddingLeft: 8 + row.depth * 16 }}>{spec.nested && row.childCount > 0 && <button type="button" aria-label={`${(spec.collapsedRows ?? []).includes(row.id) ? "Expand" : "Collapse"} sub-items`} onClick={() => onCollapse(row)}>{(spec.collapsedRows ?? []).includes(row.id) ? "›" : "⌄"}</button>}<button type="button" onClick={() => onOpen(row)}><strong>{displayCell(title, row, result.refs) || "Untitled"}</strong>{propertyColumns.map(column => <span key={column.id}> {displayCell(column, row, result.refs)}</span>)}</button></div>)}</div>
      <div className="key-db-timeline-scroll" ref={scroll} onScroll={event => setViewport({ left: event.currentTarget.scrollLeft, width: event.currentTarget.clientWidth || 800 })} onPointerUp={finish} onPointerCancel={() => { gesture.current = null; }}>
        <div className="key-db-timeline-axis" style={{ width: DAYS * width, height: 32 + result.rows.length * ROW }}>
          <div className="key-db-timeline-ticks">{timelineTicks(axisRange, zoom).map(tick => <span key={tick.start} style={{ left: tick.offset * width, width: tick.length * width }}>{tick.start}</span>)}</div>
          {dayNumber(localToday())! >= axisStart && dayNumber(localToday())! < axisStart + DAYS && <div className="key-db-timeline-today" aria-label="Today" style={{ left: (dayNumber(localToday())! - axisStart) * width }} />}
          {result.rows.map((row, index) => { const bar = timelineBar(row.cells[startColumn], endColumn ? row.cells[endColumn] : undefined, axisRange); return bar && <div className="key-db-timeline-bar" key={row.id} style={{ left: bar.offset * width, width: Math.max(bar.length * width, 24), top: 32 + index * ROW + 6 }} onPointerDown={event => begin(event, row, "move")}>
            {!bar.clippedStart && <button type="button" aria-label={`Resize start of ${displayCell(title, row, result.refs)}`} onPointerDown={event => begin(event, row, "start")} />}
            <span>{displayCell(title, row, result.refs) || "Untitled"}</span>
            {!bar.clippedEnd && <button type="button" aria-label={`Resize end of ${displayCell(title, row, result.refs)}`} onPointerDown={event => begin(event, row, "end")} />}
          </div>; })}
        </div>
      </div></div>{result.rows.length < result.total && <button type="button" onClick={() => setLimit(n => n + PAGE)}>Load more timeline rows</button>}
  </section>;
}
