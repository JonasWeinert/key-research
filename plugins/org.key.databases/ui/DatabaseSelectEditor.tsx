import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { Button, Input } from "@key/design-system";
import { useDismiss } from "@key-reader/ui/dismiss";
import { useEffect, useRef, useState } from "react";
import { cellOptions, type CellOption } from "./database-cell-model";
import type { DatabaseColumn } from "../../../apps/key-office/apps/key/src/renderer/database-client";

export function DatabaseSelectEditor({ column, selected, initialQuery, onSave, onCreate, onCancel, onMove }: {
  column: DatabaseColumn;
  selected: string[];
  initialQuery: string;
  onSave: (value: string | string[] | null, move?: boolean, shift?: boolean) => void;
  onCreate?: (name: string, selected: string[]) => void;
  onCancel: () => void;
  onMove: (shift: boolean) => void;
}) {
  const [query, setQuery] = useState(initialQuery);
  const [items, setItems] = useState(selected);
  const ref = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { input.current?.focus(); }, []);
  useDismiss(true, { refs: [ref], onDismiss: onCancel });
  const multi = column.type === "multiSelect";
  const options = cellOptions(column);
  const found = options.filter(option => option.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const create = query.trim() && !options.some(option => option.name.toLocaleLowerCase() === query.trim().toLocaleLowerCase());
  const choose = (option: CellOption) => {
    if (multi) setItems(value => value.includes(option.id) ? value.filter(id => id !== option.id) : [...value, option.id]);
    else onSave(option.id);
  };
  return <div ref={ref} className="key-db-select-editor" role="dialog" aria-label={`Edit ${column.name}`} onKeyDown={event => {
    event.stopPropagation();
    if (event.key === "Escape") { event.preventDefault(); onCancel(); }
    else if (event.key === "Tab") { event.preventDefault(); if (multi) onSave(items, true, event.shiftKey); else { onCancel(); onMove(event.shiftKey); } }
    else if (event.key === "Enter" && event.target === input.current) {
      event.preventDefault();
      if (found.length) choose(found[0]); else if (create && onCreate) onCreate(query.trim(), items);
    }
  }}>
    <Input ref={input} aria-label={`Find ${column.name} option`} placeholder="Find or create…" value={query} onChange={event => setQuery(event.target.value)} />
    <div className="key-db-select-options" role="listbox" aria-label={`${column.name} options`} aria-multiselectable={multi || undefined}>
      {found.map(option => <Button type="button" role="option" aria-selected={items.includes(option.id)} key={option.id} onClick={() => choose(option)}>
        <span className="key-db-option-pill" data-color={option.color ?? "gray"}>{option.name}</span>{items.includes(option.id) && <Icon name="check" size={12} aria-hidden />}
      </Button>)}
    </div>
    {create && onCreate && <Button type="button" onClick={() => onCreate(query.trim(), items)}>Create “{query.trim()}”</Button>}
    {multi ? <Button type="button" onClick={() => onSave(items)}>Done</Button> : <Button type="button" onClick={() => onSave(null)}>Clear</Button>}
  </div>;
}
