import { Button, Input, Select } from "@key/design-system";
import { useState } from "react";
import { DatabaseRelationEditor } from "./DatabaseRelationEditor";
import { cellOptions, dateParts } from "./database-cell-model";
import type { DatabaseColumn, DatabaseFilter } from "../../../apps/key-office/apps/key/src/renderer/database-client";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { SheetFooter, SheetHeader } from "../../../apps/key-office/apps/key/src/renderer/sheet";
import "./database-sheets.css";

const OP_LABELS: Record<string, string> = { is: "is", isNot: "is not", empty: "is empty", notEmpty: "is not empty", contains: "contains", greater: "is greater than", less: "is less than", onOrAfter: "is on or after", onOrBefore: "is on or before", between: "is between", relative: "is in" };
function initialValue(column: DatabaseColumn, op: string): unknown {
  if (op === "empty" || op === "notEmpty") return null;
  if (column.type === "date" && op === "relative") return "today";
  if (column.type === "date" && op === "between") return { start: "", end: "" };
  if (["number", "createdAt", "updatedAt"].includes(column.type)) return 0;
  if (column.type === "checkbox") return false;
  if (column.type === "relation" || (column.type === "multiSelect" && op !== "contains")) return [];
  if (column.type === "select" || column.type === "multiSelect") return cellOptions(column)[0]?.id ?? null;
  return "";
}
export function condition(column: DatabaseColumn, operators: Record<string, string[]>): DatabaseFilter {
  const op = operators[column.type]?.[0] ?? "is";
  return { kind: "condition", column: column.id, op, value: initialValue(column, op) };
}

export function DatabaseFilterSheet({ initial, columns, operators, invoke, workspaceId, onSave, onClose }: {
  initial: DatabaseFilter | null; columns: DatabaseColumn[]; operators: Record<string, string[]>; invoke: Invoke; workspaceId: string;
  onSave: (filter: DatabaseFilter | null) => void; onClose: () => void;
}) {
  const [filter, setFilter] = useState<DatabaseFilter>(initial ?? { kind: "all", filters: [] });
  const render = (node: DatabaseFilter, set: (filter: DatabaseFilter) => void, remove?: () => void): React.ReactNode => {
    if (node.kind === "not") return <div className="key-db-filter-group" role="group" aria-label="Not">
      <div className="key-db-filter-group-head"><strong>Not</strong><span className="kx-footer-spacer" />{remove && <Button type="button" variant="ghost" onClick={remove}>Remove not</Button>}</div>
      {render(node.filter, filter => set({ kind: "not", filter }))}
    </div>;
    if (node.kind === "all" || node.kind === "any") return <div className="key-db-filter-group" role="group" aria-label={node.kind === "all" ? "Match all" : "Match any"}>
      <div className="key-db-filter-group-head">
        <Select aria-label="Match conditions" value={node.kind} onChange={event => set({ ...node, kind: event.target.value as "all" | "any" })}><option value="all">Match all</option><option value="any">Match any</option></Select>
        <span>of these conditions</span><span className="kx-footer-spacer" />
        {remove && <Button type="button" variant="ghost" onClick={remove}>Remove group</Button>}
      </div>
      {!node.filters.length && <p className="key-db-filter-empty">No conditions yet.</p>}
      {node.filters.map((child, index) => <div key={index}>{render(child, filter => set({ ...node, filters: node.filters.map((old, i) => i === index ? filter : old) }), () => set({ ...node, filters: node.filters.filter((_, i) => i !== index) }))}</div>)}
      <div className="key-db-filter-adds">
        <Button type="button" variant="ghost" disabled={!columns.length} onClick={() => set({ ...node, filters: [...node.filters, condition(columns[0], operators)] })}><Icon name="plus" size={11} />Add condition</Button>
        <Button type="button" variant="ghost" onClick={() => set({ ...node, filters: [...node.filters, { kind: "any", filters: [] }] })}><Icon name="plus" size={11} />Add group</Button>
        <Button type="button" variant="ghost" disabled={!columns.length} onClick={() => set({ ...node, filters: [...node.filters, { kind: "not", filter: condition(columns[0], operators) }] })}><Icon name="plus" size={11} />Add not</Button>
      </div>
    </div>;
    if (node.kind !== "condition") return null;
    const column = columns.find(item => item.id === node.column);
    if (!column) return <div className="key-db-filter-condition"><span>Missing column</span>{remove && <RemoveButton onClick={remove} />}</div>;
    const options = cellOptions(column);
    const change = (value: unknown) => set({ ...node, value });
    let editor: React.ReactNode = null;
    if (node.op !== "empty" && node.op !== "notEmpty") {
      if (column.type === "checkbox") editor = <Select aria-label="Filter value" value={String(node.value)} onChange={event => change(event.target.value === "true")}><option value="true">Checked</option><option value="false">Unchecked</option></Select>;
      else if (column.type === "select" || (column.type === "multiSelect" && node.op === "contains")) editor = <Select aria-label="Filter value" value={String(node.value ?? "")} onChange={event => change(event.target.value || null)}><option value="">Choose…</option>{options.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</Select>;
      else if (column.type === "multiSelect") editor = <div className="key-db-filter-multi">{options.map(item => <label key={item.id}><Input type="checkbox" checked={Array.isArray(node.value) && node.value.includes(item.id)} onChange={event => { const current = Array.isArray(node.value) ? node.value as string[] : []; change(event.target.checked ? [...current, item.id] : current.filter(id => id !== item.id)); }} />{item.name}</label>)}</div>;
      else if (column.type === "relation") editor = <DatabaseRelationEditor column={column} value={node.value} invoke={invoke} workspaceId={workspaceId} commitOnTab={false} onSave={change} onCancel={() => {}} onMove={() => {}} />;
      else if (column.type === "date" && node.op === "relative") {
        const value = typeof node.value === "string" ? node.value : "today";
        const [rawKind, rawCount] = value.split(":");
        const kind = ["today", "thisWeek", "thisMonth", "nextDays", "pastDays"].includes(rawKind) ? rawKind : "today";
        const count = /^\d+$/.test(rawCount ?? "") && Number(rawCount) > 0 ? rawCount : "1";
        editor = <span className="key-db-filter-date">
          <Select aria-label="Relative date range" value={kind} onChange={event => change(["nextDays", "pastDays"].includes(event.target.value) ? `${event.target.value}:${count}` : event.target.value)}>
            <option value="today">Today</option><option value="thisWeek">This week</option><option value="thisMonth">This month</option><option value="nextDays">Next days</option><option value="pastDays">Past days</option>
          </Select>
          {(kind === "nextDays" || kind === "pastDays") && <Input aria-label="Number of days" type="number" min="1" step="1" value={count} onChange={event => { const next = Number(event.target.value); if (Number.isSafeInteger(next) && next > 0) change(`${kind}:${next}`); }} />}
        </span>;
      }
      else if (column.type === "date") {
        const parts = dateParts(node.value);
        const setDate = (start: string, end: string) => change(node.op === "between" ? { start, end } : start ? (end ? { start, end } : start) : null);
        const showEnd = ["is", "isNot", "between"].includes(node.op);
        editor = <span className="key-db-filter-date">
          <Input aria-label="Filter date" placeholder="Date or date-time" value={parts.start} onChange={event => setDate(event.target.value, parts.end)} />
          <Input type="date" aria-label="Filter date picker" value={/^\d{4}-\d{2}-\d{2}/.test(parts.start) ? parts.start.slice(0, 10) : ""} onChange={event => setDate(event.target.value ? event.target.value + parts.start.slice(10) : "", parts.end)} />
          {showEnd && <Input aria-label="Filter end date" placeholder={node.op === "between" ? "End" : "End (optional)"} value={parts.end} disabled={!parts.start} onChange={event => setDate(parts.start, event.target.value)} />}
        </span>;
      }
      else if (column.type === "lookup") editor = <>
        <Select aria-label="Filter value type" value={typeof node.value === "number" ? "number" : typeof node.value === "boolean" ? "boolean" : "text"} onChange={event => change(event.target.value === "number" ? 0 : event.target.value === "boolean" ? false : "")}><option value="text">Text</option><option value="number">Number</option><option value="boolean">Checkbox</option></Select>
        {typeof node.value === "boolean" ? <Select aria-label="Filter value" value={String(node.value)} onChange={event => change(event.target.value === "true")}><option value="true">Checked</option><option value="false">Unchecked</option></Select> : <Input aria-label="Filter value" type={typeof node.value === "number" ? "number" : "text"} value={String(node.value ?? "")} onChange={event => change(typeof node.value === "number" ? Number(event.target.value) : event.target.value)} />}
      </>;
      else editor = <Input aria-label="Filter value" type={["number", "createdAt", "updatedAt"].includes(column.type) ? "number" : column.type === "url" ? "url" : "text"} value={String(node.value ?? "")} onChange={event => change(["number", "createdAt", "updatedAt"].includes(column.type) ? (event.target.value === "" ? null : Number(event.target.value)) : event.target.value)} />;
    }
    return <div className="key-db-filter-condition">
      <Select aria-label="Filter column" value={node.column} onChange={event => { const next = columns.find(item => item.id === event.target.value); if (next) set(condition(next, operators)); }}>{columns.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</Select>
      <Select aria-label="Filter operator" value={node.op} onChange={event => set({ ...node, op: event.target.value, value: initialValue(column, event.target.value) })}>{(operators[column.type] ?? []).map(op => <option key={op} value={op}>{OP_LABELS[op] ?? op}</option>)}</Select>
      {editor}{remove && <RemoveButton onClick={remove} />}
    </div>;
  };
  return <div className="key-db-filter-popover" role="dialog" aria-label="Filter database">
    <SheetHeader title="Filter" onClose={onClose} closeLabel="Close filter" />
    <div className="key-db-filter-body">{render(filter, setFilter)}</div>
    <SheetFooter leading={<Button type="button" variant="ghost" onClick={() => onSave(null)}>Clear filter</Button>}>
      <Button type="button" onClick={onClose}>Cancel</Button>
      <Button type="button" variant="primary" onClick={() => onSave(filter)}>Apply</Button>
    </SheetFooter>
  </div>;
}

/** A condition's remove button: a quiet 22px icon at the row's end. */
function RemoveButton({ onClick }: { onClick: () => void }) {
  return <Button type="button" variant="ghost" className="key-db-filter-remove" aria-label="Remove condition" title="Remove condition" onClick={onClick}><Icon name="close" size={10} /></Button>;
}
