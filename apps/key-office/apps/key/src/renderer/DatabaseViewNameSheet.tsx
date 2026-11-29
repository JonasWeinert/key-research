import { useState } from "react";
import { GlobalDrawer } from "./GlobalDrawer";
export function DatabaseViewNameSheet({ title, initial, onSave, onClose }: { title: string; initial: string; onSave: (name: string) => Promise<void>; onClose: () => void }) {
  const [name, setName] = useState(initial), [busy, setBusy] = useState(false), [error, setError] = useState("");
  return <GlobalDrawer presentation="sheet" label={title} onClose={onClose} busy={busy}>
    <form className="key-db-column-sheet" onSubmit={event => {
      event.preventDefault();
      if (!name.trim()) return;
      setBusy(true);
      void onSave(name.trim()).then(onClose).catch(reason => setError(String(reason))).finally(() => setBusy(false));
    }}>
      <h2>{title}</h2><label>View name<input autoFocus aria-label="View name" value={name} onChange={event => setName(event.target.value)} /></label>
      {error && <p role="alert">{error}</p>}
      <footer><button type="button" onClick={onClose}>Cancel</button><button type="submit" disabled={busy || !name.trim()}>Save</button></footer>
    </form>
  </GlobalDrawer>;
}
