import { toast } from "./item-actions";
import { Button, Input } from "@key/design-system";
import { useState } from "react";
import { GlobalDrawer } from "./GlobalDrawer";
export function DatabaseViewNameSheet({ title, initial, onSave, onClose }: { title: string; initial: string; onSave: (name: string) => Promise<void>; onClose: () => void }) {
  const [name, setName] = useState(initial);
  return <GlobalDrawer presentation="sheet" label={title} onClose={onClose}>
    <form className="key-db-column-sheet" onSubmit={event => {
      event.preventDefault();
      if (!name.trim()) return;
      const value = name.trim();
      onClose();
      void onSave(value).catch(() => toast("Could not save the view. Try again."));
    }}>
      <h2>{title}</h2><label>View name<Input autoFocus aria-label="View name" value={name} onChange={event => setName(event.target.value)} /></label>
      <footer><Button type="button" onClick={onClose}>Cancel</Button><Button type="submit" disabled={!name.trim()}>Save</Button></footer>
    </form>
  </GlobalDrawer>;
}
