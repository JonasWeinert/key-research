import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { Button } from "@key/design-system";
import { useState } from "react";
import { ContextMenu } from "../../../apps/key-office/apps/key/src/renderer/DatabaseView";

/** `more`: the database's settings sheets (Shared Type…, When a Row Is Added…). */
export function DatabaseAddMenu({ label, onAddFromLibrary, onAutoAddRules, onAddTable, more = [] }: { label: string; onAddFromLibrary: () => void; onAutoAddRules?: () => void; onAddTable?: () => void; more?: readonly { label: string; run: () => void }[] }) {
  const [menu, setMenu] = useState<{ x: number; y: number }>();
  return <>
    <Button type="button" className="kx-control key-db-add-menu" aria-label={label} aria-haspopup="menu" aria-expanded={!!menu}
      onClick={event => { const rect = event.currentTarget.getBoundingClientRect(); setMenu({ x: rect.left, y: rect.bottom }); }}><Icon name="more" size={14} aria-hidden /></Button>
    {menu && <ContextMenu x={menu.x} y={menu.y} label={label} onClose={() => setMenu(undefined)}>
      {close => <>
        <Button type="button" role="menuitem" onClick={() => { close(); onAddFromLibrary(); }}>Add from library…</Button>
        {onAutoAddRules && <Button type="button" role="menuitem" onClick={() => { close(); onAutoAddRules(); }}>Auto-add rules…</Button>}
        {onAddTable && <Button type="button" role="menuitem" onClick={() => { close(); onAddTable(); }}>New table beside this</Button>}
        {more.map(item => <Button key={item.label} type="button" role="menuitem" onClick={() => { close(); item.run(); }}>{item.label}</Button>)}
      </>}
    </ContextMenu>}
  </>;
}
