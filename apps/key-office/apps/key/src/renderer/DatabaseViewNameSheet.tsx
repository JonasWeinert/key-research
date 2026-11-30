import { toast } from "./item-actions";
import { Button, Input, Select } from "@key/design-system";
import { useState } from "react";
import { GlobalDrawer } from "./GlobalDrawer";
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
      <label>Layout<Select aria-label="Layout" value={layout} onChange={event => setLayout(event.target.value as typeof layout)}><option value="table">Table</option><option value="board">Board</option><option value="list">List</option><option value="gallery">Gallery</option><option value="calendar">Calendar</option><option value="timeline">Timeline</option></Select></label>
      <footer><Button type="button" onClick={onClose}>Cancel</Button><Button type="submit" disabled={!name.trim()}>Save</Button></footer>
    </form>
  </GlobalDrawer>;
}
