import { Button, Input } from "@key/design-system";
import { useEffect, useRef, useState } from "react";
import { OverflowTabs } from "@key/design-system/overflow";
import { ContextMenu } from "../../../apps/key-office/apps/key/src/renderer/DatabaseView";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";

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
  // Views that do not fit the pane go into a "N more" pop-up (never a sideways scroll that cuts
  // a name); renaming swaps the row for the name field.
  const named = (view: View) => String(view.name ?? "View");
  const editingView = editing && views.find(view => view.id === editing.id);
  return <div className="key-db-view-tabs">
    {editingView ?
      <Input ref={input} aria-label="View name" value={name} onChange={event => setName(event.target.value)}
        onBlur={finishRename} onKeyDown={event => {
          if (event.key === "Enter") { event.preventDefault(); finishRename(); }
          if (event.key === "Escape") { event.preventDefault(); cancelled.current = true; setEditing(undefined); }
        }} /> :
      <OverflowTabs label="Database views" value={selectedId} onChange={onSelect}
        tabs={views.map(view => ({ id: String(view.id), label: named(view) }))}
        onTabDoubleClick={id => { const view = views.find(v => String(v.id) === id); if (view) startRename(view); }}
        onTabContextMenu={(id, event) => { const view = views.find(v => String(v.id) === id); if (!view) return; event.preventDefault(); setMenu({ view, x: event.clientX, y: event.clientY }); }}
        trailing={<Button type="button" className="key-db-view-add" aria-label="Add view" title="Add view" onClick={onAdd}><Icon name="plus" size={14} /></Button>} />}
    {menu && <ContextMenu x={menu.x} y={menu.y} label={`${String(menu.view.name ?? "View")} view`} onClose={() => setMenu(undefined)}>
      {close => <>
        <Button type="button" role="menuitem" onClick={() => { const target = menu.view; close(); onLayout(target); }}>Layout…</Button>
        <Button type="button" role="menuitem" onClick={() => { const target = menu.view; close(); onDuplicate(target); }}>Duplicate</Button>
        <Button type="button" role="menuitem" disabled={views.length <= 1} onClick={() => { const target = menu.view; close(); onDelete(target); }}>Delete</Button>
      </>}
    </ContextMenu>}
  </div>;
}
