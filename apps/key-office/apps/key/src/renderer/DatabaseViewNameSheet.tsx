import { toast } from "./item-actions";
import { Button, Input } from "@key/design-system";
import { useState } from "react";
import { GlobalDrawer } from "./GlobalDrawer";
export function DatabaseViewNameSheet({ title, initial, onSave, onClose }: { title: string; initial: string; onSave: (name: string) => Promise<void>; onClose: () => void }) {
  const [name, setName] = useState(initial), [busy, setBusy] = useState(false);
  return <GlobalDrawer presentation="sheet" label={title} onClose={onClose} busy={busy}>
    <form className="key-db-column-sheet" onSubmit={event => {
      event.preventDefault();
      if (!name.trim()) return;
      setBusy(true);
      void onSave(name.trim()).then(onClose).catch(reason => toast("Could not save the view. Try again.")).finally(() => setBusy(false));
    }}>
      <h2>{title}</h2><label>View name<Input autoFocus aria-label="View name" value={name} onChange={event => setName(event.target.value)} /></label>
      <footer><Button type="button" onClick={onClose}>Cancel</Button><Button type="submit" disabled={busy || !name.trim()}>Save</Button></footer>
    </form>
  </GlobalDrawer>;
}
