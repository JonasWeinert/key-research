import { Button, Input } from "@key/design-system";
import { useState } from "react";
import { ContextMenu } from "../../../apps/key-office/apps/key/src/renderer/DatabaseView";

const FIELDS = [["title", "Title"], ["year", "Year"], ["creators", "Authors"], ["containerTitle", "Venue"], ["date", "Date"], ["doi", "DOI"], ["url", "URL"], ["kind", "Kind"], ["body", "Body"]] as const;
export function DatabaseLookupMenu({ x, y, onChoose, onClose }: {
  x: number; y: number; onChoose: (field: { field: string } | { property: string }) => void; onClose: () => void;
}) {
  const [custom, setCustom] = useState("");
  return <ContextMenu x={x} y={y} label="Lookup field" onClose={onClose}>{close => <>
    {FIELDS.map(([field, name]) => <Button type="button" role="menuitem" key={field} onClick={() => { close(); onChoose({ field }); }}>{name}</Button>)}
    <Input aria-label="Custom field or property" placeholder="Custom name" value={custom} onChange={event => setCustom(event.target.value)} onKeyDown={event => event.stopPropagation()} />
    <Button type="button" role="menuitem" disabled={!custom.trim()} onClick={() => { close(); onChoose({ field: custom.trim() }); }}>Use field</Button>
    <Button type="button" role="menuitem" disabled={!custom.trim()} onClick={() => { close(); onChoose({ property: custom.trim() }); }}>Use property</Button>
  </>}</ContextMenu>;
}
