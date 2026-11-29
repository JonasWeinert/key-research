import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import type { DatabaseColumn, DatabaseRow, ResolvedDatabaseRef } from "./database-client";
import { cellEditable, cellOptions, dateParts, displayCell, parseCellDraft } from "./database-cell-model";
import { DatabaseRelationEditor } from "./DatabaseRelationEditor";
import { DatabaseRelationChips, openDatabaseReference } from "./DatabaseRelationChips";
import type { Invoke } from "./library-api";

/** One typed cell. The host validates committed values and merges stale cell writes. */
export function DatabaseCell({ column, row, position, onSelect, onMove, onCommit, onReturn, invoke, workspaceId, refs }: {
  column: DatabaseColumn;
  row: DatabaseRow;
  position: { row: number; column: number };
  onSelect: () => void;
  onMove: (key: string, shift: boolean) => void;
  onReturn: () => void;
  onCommit: (value: unknown) => Promise<unknown>;
  invoke: Invoke;
  workspaceId: string;
  refs: ResolvedDatabaseRef[];
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [end, setEnd] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement | HTMLSelectElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const relation = useRef<HTMLSpanElement>(null);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const value = row.cells[column.id];
  const editable = cellEditable(column, row);
  useEffect(() => { if (editing) input.current?.focus(); }, [editing]);
  const begin = (typed?: string) => {
    if (!editable) return;
    setRect((button.current ?? relation.current)?.getBoundingClientRect() ?? null);
    setError("");
    if (column.type === "date") {
      const parts = dateParts(value);
      setDraft(typed ?? parts.start);
      setEnd(parts.end);
    } else if (column.type === "multiSelect") {
      setSelected(Array.isArray(value) ? value.filter((x): x is string => typeof x === "string") : []);
    } else setDraft(typed ?? (value == null ? "" : String(value)));
    setEditing(true);
  };
  const save = (next?: unknown, restoreFocus = true): boolean => {
    try {
      const parsed = next !== undefined ? next : column.type === "multiSelect" ? selected : parseCellDraft(column.type, draft, end);
      setEditing(false);
      if (restoreFocus) onReturn();
      void onCommit(parsed).catch(reason => setError(String(reason)));
      return true;
    } catch (reason) { setError(String(reason)); return false; }
  };
  const key = (event: KeyboardEvent<HTMLElement>) => {
    event.stopPropagation();
    if (editing) {
      if (event.key === "Escape") { event.preventDefault(); setEditing(false); setError(""); onReturn(); return; }
      if (column.type === "multiSelect" && event.key === "Tab") {
        event.preventDefault(); if (save()) onMove("Tab", event.shiftKey); return;
      }
      if (column.type === "multiSelect" && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
        const controls = Array.from(event.currentTarget.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'));
        const index = controls.indexOf(event.target as HTMLInputElement);
        const next = Math.max(0, Math.min(controls.length - 1, index + (event.key === "ArrowDown" ? 1 : -1)));
        if (controls[next]) { event.preventDefault(); controls[next].focus(); }
        return;
      }
      if (event.key === "Enter" && column.type !== "multiSelect") { event.preventDefault(); save(); return; }
      if (event.key === "Tab" && column.type !== "multiSelect") {
        if (column.type === "date" && !event.shiftKey && event.target === input.current) return;
        event.preventDefault(); if (save()) onMove("Tab", event.shiftKey);
      }
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      if (column.type === "title" && row.subject) { openDatabaseReference(row.subject, refs, invoke, workspaceId); return; }
      if (column.type === "checkbox" && editable) void onCommit(!value).catch(reason => setError(String(reason)));
      else begin();
    } else if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Tab"].includes(event.key)) {
      event.preventDefault(); onMove(event.key, event.shiftKey);
    } else if (editable && event.key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey && ["title", "text", "number", "date", "url"].includes(column.type)) {
      event.preventDefault(); begin(event.key);
    }
  };
  const options = cellOptions(column);
  if (editing && column.type === "relation" && rect) return createPortal(<div className="key-db-cell-popup" style={{ top: rect.bottom, left: rect.left }}><DatabaseRelationEditor column={column} value={value} refs={refs} invoke={invoke} workspaceId={workspaceId}
    onSave={items => save(items)} onMove={(shift) => onMove("Tab", shift)} onCancel={() => { setEditing(false); onReturn(); }} /></div>, document.body);
  if (editing && column.type === "multiSelect" && rect) return createPortal(<div className="key-db-cell-popup key-db-cell-editor" style={{ top: rect.bottom, left: rect.left }} onKeyDown={key}>
    {options.map((option, index) => <label key={option.id}><input ref={index === 0 ? input as React.RefObject<HTMLInputElement> : undefined} type="checkbox" checked={selected.includes(option.id)} onChange={event => setSelected(event.target.checked ? [...selected, option.id] : selected.filter(id => id !== option.id))} />{option.name}</label>)}
    <button type="button" onClick={() => save()}>Done</button><button type="button" onClick={() => { setEditing(false); onReturn(); }}>Cancel</button>
  </div>, document.body);
  if (editing && column.type === "select") return <select ref={input as React.RefObject<HTMLSelectElement>} aria-label={`Edit ${column.name}`} value={draft} onChange={event => { setDraft(event.target.value); save(event.target.value || null); }} onKeyDown={key}>
    <option value="">None</option>{options.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
  </select>;
  if (editing && ["title", "text", "number", "url", "date"].includes(column.type)) return <span className="key-db-cell-editor" onKeyDown={key}>
    <input ref={input as React.RefObject<HTMLInputElement>} aria-label={`Edit ${column.name}`} value={draft} onChange={event => setDraft(event.target.value)} onBlur={event => { if (!event.currentTarget.parentElement?.contains(event.relatedTarget)) save(undefined, false); }} />
    {column.type === "date" && <input aria-label={`${column.name} end`} placeholder="End (optional)" value={end} onChange={event => setEnd(event.target.value)} onBlur={event => { if (!event.currentTarget.parentElement?.contains(event.relatedTarget)) save(undefined, false); }} />}
    {error && <span role="alert">{error}</span>}
  </span>;
  if (column.type === "relation" || (column.type === "title" && row.subject)) return <span ref={relation} tabIndex={0} role="gridcell" className="key-db-relation-cell" data-db-row={position.row} data-db-column={position.column} onFocus={onSelect} onKeyDown={key} onDoubleClick={event => { event.stopPropagation(); begin(); }}>
    <DatabaseRelationChips value={column.type === "title" ? [row.subject] : value} refs={refs} invoke={invoke} workspaceId={workspaceId} />
    {column.type === "relation" && editable && <button type="button" className="key-db-relation-edit" aria-label={`Edit ${column.name}`} onMouseDown={event => event.stopPropagation()} onClick={event => { event.stopPropagation(); begin(); }} onKeyDown={event => event.stopPropagation()}>+</button>}
    {error && <span role="alert">{error}</span>}
  </span>;
  return <button ref={button} type="button" className="key-db-cell-button" data-db-row={position.row} data-db-column={position.column} onFocus={onSelect} onKeyDown={key}
    onDoubleClick={event => { event.stopPropagation(); begin(); }} onClick={() => { if (column.type === "checkbox" && editable) void onCommit(!value).catch(reason => setError(String(reason))); }}
    aria-label={`${column.name}: ${displayCell(column, row, refs) || "Empty"}${editable ? "" : ", read only"}`}>
    {column.type === "checkbox" ? (value ? "☑" : "☐") : displayCell(column, row, refs)}{error && <span role="alert">{error}</span>}
  </button>;
}
