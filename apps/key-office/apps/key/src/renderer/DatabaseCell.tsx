import { toast } from "./item-actions";
import { Button, Input, Select } from "@key/design-system";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import type { DatabaseColumn, DatabaseRow, ResolvedDatabaseRef } from "./database-client";
import { cellEditable, cellOptions, dateParts, displayCell, parseCellDraft } from "./database-cell-model";
import { DatabaseRelationEditor } from "./DatabaseRelationEditor";
import { DatabaseRelationChips, openDatabaseReference } from "./DatabaseRelationChips";
import type { Invoke } from "./library-api";

/** One typed cell. The host validates committed values and merges stale cell writes. */
export function DatabaseCell({ column, row, position, onSelect, onMove, onCommit, onReturn, invoke, workspaceId, refs, editOnMount, onEditStarted }: {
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
  editOnMount?: boolean;
  onEditStarted?: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [end, setEnd] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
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
    if (column.type === "date") {
      const parts = dateParts(value);
      setDraft(typed ?? parts.start);
      setEnd(parts.end);
    } else if (column.type === "multiSelect") {
      setSelected(Array.isArray(value) ? value.filter((x): x is string => typeof x === "string") : []);
    } else setDraft(typed ?? (value == null ? "" : String(value)));
    setEditing(true);
  };
  useEffect(() => {
    if (editOnMount) { begin(); onEditStarted?.(); }
    // A newly inserted row is edited once, after its cell mounts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editOnMount]);
  const save = (next?: unknown, restoreFocus = true): boolean => {
    try {
      const parsed = next !== undefined ? next : column.type === "multiSelect" ? selected : parseCellDraft(column.type, draft, end);
      setEditing(false);
      if (restoreFocus) onReturn();
      void onCommit(parsed).catch(() => toast("Could not save this cell. Try again."));
      return true;
    } catch (reason) { toast(reason instanceof Error ? reason.message : "Check the value and try again."); return false; }
  };
  const key = (event: KeyboardEvent<HTMLElement>) => {
    event.stopPropagation();
    if (editing) {
      if (event.key === "Escape") { event.preventDefault(); setEditing(false); onReturn(); return; }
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
      if (column.type === "checkbox" && editable) void onCommit(!value).catch(() => toast("Could not save this cell. Try again."));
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
    {options.map((option, index) => <label key={option.id}><Input ref={index === 0 ? input as React.RefObject<HTMLInputElement> : undefined} type="checkbox" checked={selected.includes(option.id)} onChange={event => setSelected(event.target.checked ? [...selected, option.id] : selected.filter(id => id !== option.id))} />{option.name}</label>)}
    <Button type="button" onClick={() => save()}>Done</Button><Button type="button" onClick={() => { setEditing(false); onReturn(); }}>Cancel</Button>
  </div>, document.body);
  if (editing && column.type === "select") return <Select ref={input as React.RefObject<HTMLSelectElement>} aria-label={`Edit ${column.name}`} value={draft} onChange={event => { setDraft(event.target.value); save(event.target.value || null); }} onKeyDown={key}>
    <option value="">None</option>{options.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
  </Select>;
  if (editing && ["title", "text", "number", "url", "date"].includes(column.type)) return <span className="key-db-cell-editor" onKeyDown={key}>
    <Input ref={input as React.RefObject<HTMLInputElement>} aria-label={`Edit ${column.name}`} value={draft} onChange={event => setDraft(event.target.value)} onBlur={event => { if (!event.currentTarget.parentElement?.contains(event.relatedTarget)) save(undefined, false); }} />
    {column.type === "date" && <Input aria-label={`${column.name} end`} placeholder="End (optional)" value={end} onChange={event => setEnd(event.target.value)} onBlur={event => { if (!event.currentTarget.parentElement?.contains(event.relatedTarget)) save(undefined, false); }} />}
  </span>;
  if (column.type === "relation" || (column.type === "title" && row.subject)) return <span ref={relation} tabIndex={0} role="gridcell" className="key-db-relation-cell" data-db-row={position.row} data-db-column={position.column} onFocus={onSelect} onKeyDown={key} onDoubleClick={event => { event.stopPropagation(); begin(); }}>
    <DatabaseRelationChips value={column.type === "title" ? [row.subject] : value} refs={refs} invoke={invoke} workspaceId={workspaceId} />
    {column.type === "relation" && editable && <Button type="button" className="key-db-relation-edit" aria-label={`Edit ${column.name}`} onMouseDown={event => event.stopPropagation()} onClick={event => { event.stopPropagation(); begin(); }} onKeyDown={event => event.stopPropagation()}>+</Button>}
  </span>;
  return <Button ref={button} type="button" className="key-db-cell-button" data-db-row={position.row} data-db-column={position.column} onFocus={onSelect} onKeyDown={key}
    onDoubleClick={event => { event.stopPropagation(); begin(); }} onClick={() => { if (column.type === "checkbox" && editable) void onCommit(!value).catch(() => toast("Could not save this cell. Try again.")); }}
    aria-label={`${column.name}: ${displayCell(column, row, refs) || "Empty"}${editable ? "" : ", read only"}`}>
    {column.type === "checkbox" ? (value ? "☑" : "☐") : displayCell(column, row, refs)}
  </Button>;
}
