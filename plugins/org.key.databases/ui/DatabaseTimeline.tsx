import { useEffect, useMemo, useRef, useState } from "react";
import { Button, Select } from "@key/design-system";
import { databaseCommands, type DatabaseClient, type DatabaseViewSpec, type DatabaseWindowRow } from "../../../apps/key-office/apps/key/src/renderer/database-client";
import { dayNumber, localDayNumber } from "./database-calendar-model";
import { cellOptions, dateParts, displayCell } from "./database-cell-model";
import { timelineBar, timelineDateOps, timelineTickLabel, timelineTicks, timelineViewSpec, type TimelineZoom } from "./database-timeline-model";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { subscribeDatabaseRefresh } from "./database-events";
import { useTokenPx } from "../../../apps/key-office/apps/key/src/renderer/theme/token-px";

const DAY = 86_400_000, DAYS = 366, PAGE = 200;
const dateString = (day: number) => new Date(day * DAY).toISOString().slice(0, 10);
const localToday = () => { const date = new Date(); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`; };
const widths: Record<TimelineZoom, number> = { day: 36, week: 16, month: 6, quarter: 3 };

/** Rows and their ordering are supplied by the host for the visible time interval. */
export function DatabaseTimeline({ client, invoke, workspaceId, spec, startColumn, endColumn, zoom, properties, focused, on, onZoom, onConfigure, onCreateDate, onCollapse, onOpen, onError }: {
  client: DatabaseClient; invoke: Invoke; workspaceId: string; spec: DatabaseViewSpec; startColumn: string; endColumn?: string; zoom: TimelineZoom; properties: string[]; focused: boolean;
  on: (event: string, callback: (value: unknown) => void) => () => void; onZoom: (zoom: TimelineZoom) => void; onConfigure: () => void; onCreateDate: () => void; onCollapse: (row: DatabaseWindowRow) => void; onOpen: (row: DatabaseWindowRow) => void; onError: () => void;
}) {
  const commands = useMemo(() => databaseCommands(workspaceId), [invoke, workspaceId]);
  // Rows and the axis head follow the mode's table metrics (40 and 32 px by default; Dense is tighter).
  const ROW = useTokenPx("--kx-row-h-table", 34) + 6, HEAD = useTokenPx("--kx-row-h-table-head", 30) + 2;
  const [axisStart, setAxisStart] = useState(() => dayNumber(localToday())! - Math.floor(DAYS / 2));
  const [viewport, setViewport] = useState({ left: Math.floor(DAYS / 2) * widths[zoom], width: 800 });
  const [result, setResult] = useState<{ rows: DatabaseWindowRow[]; total: number; refs: import("../../../apps/key-office/apps/key/src/renderer/database-client").ResolvedDatabaseRef[] }>({ rows: [], total: 0, refs: [] });
  const [offset, setOffset] = useState(0), [generation, setGeneration] = useState(0);
  const scroll = useRef<HTMLDivElement>(null);
  const gesture = useRef<{ row: DatabaseWindowRow; action: "move" | "start" | "end"; source: string; pointerDay: number } | null>(null);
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
  useEffect(() => subscribeDatabaseRefresh(on, workspaceId, client.databaseId, () => setGeneration(n => n + 1)), [on, client, workspaceId]);
  useEffect(() => { setOffset(0); }, [specKey, range.start, range.end, startColumn, endColumn]);
  useEffect(() => {
    if (!valid) return;
    let active = true;
    void (async () => {
      const view = timelineViewSpec(JSON.parse(specKey), startColumn, endColumn, range);
      const page = await commands.window(client.databaseId, view, offset, PAGE, focused ? "foreground" : "visible");
      if (active && offset > 0 && offset >= page.total) { setOffset(page.total ? Math.floor((page.total - 1) / PAGE) * PAGE : 0); return; }
      if (active) setResult({ rows: page.rows, total: page.total, refs: page.resolvedRefs });
    })().catch(() => { if (active) onError(); });
    return () => { active = false; };
  }, [commands, client, valid, specKey, startColumn, endColumn, range.start, range.end, focused, generation, client.revision, offset]);
  if (!valid) return <div className="key-db-layout-empty"><p>Choose a date column to use this timeline.</p><Button type="button" onClick={onConfigure}>Choose date column</Button> <Button type="button" onClick={onCreateDate}>Create date column</Button></div>;
  const axisRange = { start: dateString(axisStart), end: dateString(axisStart + DAYS - 1) };
  const title = columns.find(column => column.id === client.schema?.titleColumn)!;
  const propertyColumns = properties.flatMap(id => { const column = columns.find(item => item.id === id); return column ? [column] : []; });
  const dateAt = (clientX: number) => { const element = scroll.current!; const rect = element.getBoundingClientRect(); const day = Math.max(0, Math.min(DAYS - 1, Math.floor((clientX - rect.left + element.scrollLeft) / width))); return dateString(axisStart + day); };
  const begin = (event: React.PointerEvent, row: DatabaseWindowRow, action: "move" | "start" | "end") => {
    event.preventDefault(); event.stopPropagation();
    const pointerDay = dayNumber(dateAt(event.clientX))!;
    const start = dateParts(row.cells[startColumn]), end = endColumn ? dateParts(row.cells[endColumn]) : start;
    const first = localDayNumber(start.start), last = localDayNumber(endColumn ? end.start || start.start : start.end || start.start);
    const source = first === undefined || last === undefined ? dateString(pointerDay) : dateString(Math.max(first, Math.min(last, pointerDay)));
    gesture.current = { row, action, source, pointerDay };
    scroll.current?.setPointerCapture?.(event.pointerId);
  };
  const finish = (event: React.PointerEvent) => {
    const current = gesture.current; gesture.current = null; if (!current) return;
    const released = dayNumber(dateAt(event.clientX))!;
    const destination = current.action === "move" ? dateString(dayNumber(current.source)! + released - current.pointerDay) : dateString(released);
    const ops = timelineDateOps(current.row.id, startColumn, endColumn, current.row.cells[startColumn], endColumn ? current.row.cells[endColumn] : undefined, current.action, destination, current.source);
    if (ops.length) void client.apply(ops).then(() => setGeneration(n => n + 1)).catch(onError);
  };
  return <section className="key-db-timeline" aria-label="Timeline">
    <header className="key-db-timeline-toolbar"><Button type="button" aria-label="Earlier dates" onClick={() => setAxisStart(n => n - 180)}><Icon name="chevronLeft" size={14} aria-hidden /></Button><Button type="button" aria-label="Later dates" onClick={() => setAxisStart(n => n + 180)}><Icon name="chevronRight" size={14} aria-hidden /></Button><label>Zoom <Select aria-label="Timeline zoom" value={zoom} onChange={event => onZoom(event.target.value as TimelineZoom)}><option value="day">Day</option><option value="week">Week</option><option value="month">Month</option><option value="quarter">Quarter</option></Select></label></header>
    <div className="key-db-timeline-body"><div className="key-db-timeline-titles"><div className="key-db-timeline-title-head">Title</div>{result.rows.map(row => <div className="key-db-timeline-title" key={row.id} style={{ height: ROW, paddingLeft: 8 + row.depth * 18 }}>
      {spec.nested && (row.childCount > 0 ? <Button type="button" className="key-db-row-disclosure" aria-label={`${(spec.collapsedRows ?? []).includes(row.id) ? "Expand" : "Collapse"} sub-items`} onClick={() => onCollapse(row)}><Icon name={(spec.collapsedRows ?? []).includes(row.id) ? "chevronRight" : "chevronDown"} size={14} /></Button> : <span className="key-db-row-disclosure-space" />)}
      <Button type="button" className="key-db-timeline-row" onClick={() => onOpen(row)}><span className="key-db-timeline-row-name">{displayCell(title, row, result.refs) || "Untitled"}</span>{propertyColumns.map(column => {
        const option = column.type === "select" ? cellOptions(column).find(item => item.id === row.cells[column.id]) : undefined;
        return <span key={column.id} className={option ? "key-db-option-pill" : "key-db-timeline-property"} data-color={option?.color}>{displayCell(column, row, result.refs)}</span>;
      })}</Button></div>)}</div>
      <div className="key-db-timeline-scroll" ref={scroll} onScroll={event => setViewport({ left: event.currentTarget.scrollLeft, width: event.currentTarget.clientWidth || 800 })} onPointerUp={finish} onPointerCancel={() => { gesture.current = null; }}>
        <div className="key-db-timeline-axis" style={{ width: DAYS * width, height: HEAD + result.rows.length * ROW }}>
          <div className="key-db-timeline-ticks">{timelineTicks(axisRange, zoom).map((tick, index, ticks) => <span key={tick.start} style={{ left: tick.offset * width, width: tick.length * width }}>{timelineTickLabel(tick.start, ticks[index - 1]?.start)}</span>)}</div>
          {dayNumber(localToday())! >= axisStart && dayNumber(localToday())! < axisStart + DAYS && <div className="key-db-timeline-today" aria-label="Today" style={{ left: (dayNumber(localToday())! - axisStart) * width }} />}
          {result.rows.map((row, index) => { const bar = timelineBar(row.cells[startColumn], endColumn ? row.cells[endColumn] : undefined, axisRange); const text = displayCell(title, row, result.refs) || "Untitled"; const barWidth = bar ? Math.max(bar.length * width, 24) : 0; const outside = barWidth < text.length * 7 + 20; return bar && <div className={`key-db-timeline-bar${outside ? " has-outside-title" : ""}`} key={row.id} style={{ left: bar.offset * width, width: barWidth, top: HEAD + index * ROW + 6 }} onPointerDown={event => begin(event, row, "move")}>
            {!bar.clippedStart && <Button type="button" aria-label={`Resize start of ${displayCell(title, row, result.refs)}`} onPointerDown={event => begin(event, row, "start")} />}
            <span className="key-db-timeline-bar-label">{text}</span>
            {!bar.clippedEnd && <Button type="button" aria-label={`Resize end of ${displayCell(title, row, result.refs)}`} onPointerDown={event => begin(event, row, "end")} />}
          </div>; })}
        </div>
      </div></div>{(offset > 0 || offset + PAGE < result.total) && <div className="key-db-layout-pages"><span>Rows {offset + 1}–{Math.min(offset + PAGE, result.total)} of {result.total}</span><Button type="button" disabled={!offset} onClick={() => setOffset(n => Math.max(0, n - PAGE))}>Previous</Button><Button type="button" disabled={offset + PAGE >= result.total} onClick={() => setOffset(n => n + PAGE)}>Next</Button></div>}
  </section>;
}
