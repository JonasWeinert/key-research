import { toast } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import { Button, Input } from "@key/design-system";
import { useState } from "react";
import { GlobalDrawer } from "../../../apps/key-office/apps/key/src/renderer/GlobalDrawer";
import { SheetFooter, SheetHeader } from "../../../apps/key-office/apps/key/src/renderer/sheet";
import "./database-sheets.css";
import { Icon, type IconName } from "../../../apps/key-office/apps/key/src/renderer/icons";
import type { DatabaseLayout } from "../../../apps/key-office/apps/key/src/renderer/database-client";
const layouts: { id: DatabaseLayout; label: string; icon: IconName }[] = [
  { id: "table", label: "Table", icon: "table" }, { id: "board", label: "Board", icon: "board" },
  { id: "list", label: "List", icon: "list" }, { id: "gallery", label: "Gallery", icon: "grid" },
  { id: "calendar", label: "Calendar", icon: "calendar" }, { id: "timeline", label: "Timeline", icon: "timeline" },
];
export function DatabaseViewNameSheet({ title, initial, onSave, onClose }: { title: string; initial: string; onSave: (name: string, layout: "table" | "list" | "gallery" | "board" | "calendar" | "timeline") => Promise<void>; onClose: () => void }) {
  const [name, setName] = useState(initial);
  const [layout, setLayout] = useState<"table" | "list" | "gallery" | "board" | "calendar" | "timeline">("table");
  return <GlobalDrawer presentation="sheet" label={title} onClose={onClose}>
    <form className="key-property-editor key-db-sheet" onSubmit={event => {
      event.preventDefault();
      if (!name.trim()) return;
      const value = name.trim();
      onClose();
      void onSave(value, layout).catch(() => toast("Could not save the view. Try again."));
    }}>
      <SheetHeader title={title} onClose={onClose} />
      <div className="key-property-body"><label>View name<Input autoFocus aria-label="View name" value={name} onChange={event => setName(event.target.value)} /></label>
      <fieldset className="key-db-layout-picker"><legend>Layout</legend>{layouts.map(item => <Button key={item.id} type="button" aria-pressed={layout === item.id} onClick={() => setLayout(item.id)}><Icon name={item.icon} size={16} filled={layout === item.id} />{item.label}</Button>)}</fieldset>
      </div>
      <SheetFooter><Button type="button" onClick={onClose}>Cancel</Button><Button type="submit" variant="primary" disabled={!name.trim()}>Save</Button></SheetFooter>
    </form>
  </GlobalDrawer>;
}
