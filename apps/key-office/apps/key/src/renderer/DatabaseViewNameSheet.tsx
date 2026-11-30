import { toast } from "./item-actions";
import { Button, Input } from "@key/design-system";
import { useState } from "react";
import { GlobalDrawer } from "./GlobalDrawer";
import { Icon, type IconName } from "./icons";
import type { DatabaseLayout } from "./database-client";
const layouts: { id: DatabaseLayout; label: string; icon: IconName }[] = [
  { id: "table", label: "Table", icon: "columns" }, { id: "board", label: "Board", icon: "grid" },
  { id: "list", label: "List", icon: "list" }, { id: "gallery", label: "Gallery", icon: "grid" },
  { id: "calendar", label: "Calendar", icon: "clock" }, { id: "timeline", label: "Timeline", icon: "relations" },
];
export function DatabaseViewNameSheet({ title, initial, onSave, onClose }: { title: string; initial: string; onSave: (name: string, layout: "table" | "list" | "gallery" | "board" | "calendar" | "timeline") => Promise<void>; onClose: () => void }) {
  const [name, setName] = useState(initial);
  const [layout, setLayout] = useState<"table" | "list" | "gallery" | "board" | "calendar" | "timeline">("table");
  return <GlobalDrawer presentation="sheet" label={title} onClose={onClose}>
    <form className="key-db-column-sheet" onSubmit={event => {
      event.preventDefault();
      if (!name.trim()) return;
      const value = name.trim();
      onClose();
      void onSave(value, layout).catch(() => toast("Could not save the view. Try again."));
    }}>
      <h2>{title}</h2><label>View name<Input autoFocus aria-label="View name" value={name} onChange={event => setName(event.target.value)} /></label>
      <fieldset className="key-db-layout-picker"><legend>Layout</legend>{layouts.map(item => <Button key={item.id} type="button" aria-pressed={layout === item.id} onClick={() => setLayout(item.id)}><Icon name={item.icon} size={16} />{item.label}</Button>)}</fieldset>
      <footer><Button type="button" onClick={onClose}>Cancel</Button><Button type="submit" disabled={!name.trim()}>Save</Button></footer>
    </form>
  </GlobalDrawer>;
}
