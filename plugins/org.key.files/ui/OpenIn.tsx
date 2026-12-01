import { useEffect, useState } from "react";
import "./files.css";
import { shellUi } from "../../../apps/key-office/apps/key/src/renderer/actions-shell";
export default function OpenIn({ path }: { path: string }) {
  const [menu, setMenu] = useState<{ apps: { id: string; title: string }[]; preferred: string }>(); const [error, setError] = useState("");
  useEffect(() => { let current = true; void shellUi.fileOpenIn(path).then((value) => { if (current && value) setMenu(value); }, (e) => { if (current) setError(String(e)); }); return () => { current = false; }; }, [path]);
  return <span className="kx-file-open-in"><select aria-label="Open in application" value="" onChange={(event) => { const id = event.target.value; if (!id) return; void shellUi.fileOpenIn(path, id).then(() => setMenu((m) => m && { ...m, preferred: id === "finder" ? m.preferred : id }), (e) => setError(String(e))); }}>
    <option value="">Open in…</option>{menu?.apps.map((app) => <option key={app.id} value={app.id}>{app.title}{app.id === menu.preferred ? " (preferred)" : ""}</option>)}
  </select>{error && <span role="alert">{error}</span>}</span>;
}
