import { Button, Input } from "@key/design-system";
import { useEffect, useRef, useState } from "react";
import { ContextMenu } from "./DatabaseView";
import { Icon } from "./icons";

type View = Record<string, unknown>;

export function DatabaseViewTabs({ views, selectedId, onSelect, onAdd, onRename, onDuplicate, onDelete, onLayout }: {
  views: View[];
  selectedId?: string;
  onSelect: (id: string) => void;
  onAdd: () => void;
  onRename: (view: View, name: string) => void;
  onDuplicate: (view: View) => void;
  onDelete: (view: View) => void;
  onLayout: (view: View) => void;
}) {
  const [editing, setEditing] = useState<View>();
  const [name, setName] = useState("");
  const [menu, setMenu] = useState<{ view: View; x: number; y: number }>();
  const input = useRef<HTMLInputElement>(null);
  const cancelled = useRef(false);
  useEffect(() => { if (editing) { input.current?.focus(); input.current?.select(); } }, [editing]);
  const startRename = (view: View) => {
    cancelled.current = false;
    setName(String(view.name ?? "View"));
    setEditing(view);
  };
  const finishRename = () => {
    if (!editing) return;
    if (!cancelled.current && name.trim() && name.trim() !== editing.name) onRename(editing, name.trim());
    setEditing(undefined);
  };
  return <div className="key-db-view-tabs" role="tablist" aria-label="Database views">
    {views.map(view => editing?.id === view.id ?
      <Input key={String(view.id)} ref={input} aria-label="View name" value={name} onChange={event => setName(event.target.value)}
        onBlur={finishRename} onKeyDown={event => {
          if (event.key === "Enter") { event.preventDefault(); finishRename(); }
          if (event.key === "Escape") { event.preventDefault(); cancelled.current = true; setEditing(undefined); }
        }} /> :
      <Button key={String(view.id)} type="button" role="tab" aria-selected={view.id === selectedId}
        onClick={() => onSelect(String(view.id))} onDoubleClick={() => startRename(view)}
        onContextMenu={event => { event.preventDefault(); setMenu({ view, x: event.clientX, y: event.clientY }); }}>
        {String(view.name ?? "View")}
      </Button>)}
    <Button type="button" aria-label="Add view" title="Add view" onClick={onAdd}><Icon name="plus" size={14} /></Button>
    {menu && <ContextMenu x={menu.x} y={menu.y} label={`${String(menu.view.name ?? "View")} view`} onClose={() => setMenu(undefined)}>
      {close => <>
        <Button type="button" role="menuitem" disabled={typeof menu.view.layout === "string" && !["table", "board", "list", "gallery", "calendar"].includes(menu.view.layout)} onClick={() => { const target = menu.view; close(); onLayout(target); }}>Layout…</Button>
        <Button type="button" role="menuitem" onClick={() => { const target = menu.view; close(); onDuplicate(target); }}>Duplicate</Button>
        <Button type="button" role="menuitem" disabled={views.length <= 1} onClick={() => { const target = menu.view; close(); onDelete(target); }}>Delete</Button>
      </>}
    </ContextMenu>}
  </div>;
}
