import { Button } from "@key/design-system";
import { useState } from "react";
import { ContextMenu } from "./DatabaseView";

export function DatabaseAddMenu({ label, onAddFromLibrary }: { label: string; onAddFromLibrary: () => void }) {
  const [menu, setMenu] = useState<{ x: number; y: number }>();
  return <>
    <Button type="button" className="kx-control key-db-add-menu" aria-label={label} aria-haspopup="menu" aria-expanded={!!menu}
      onClick={event => { const rect = event.currentTarget.getBoundingClientRect(); setMenu({ x: rect.left, y: rect.bottom }); }}>⋯</Button>
    {menu && <ContextMenu x={menu.x} y={menu.y} label={label} onClose={() => setMenu(undefined)}>
      {close => <Button type="button" role="menuitem" onClick={() => { close(); onAddFromLibrary(); }}>Add from library…</Button>}
    </ContextMenu>}
  </>;
}
