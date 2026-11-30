import React, { useState } from "react";
import type { Source } from "./library-api";
import { libraryAction } from "./actions-library";
import { GlobalDrawer } from "./GlobalDrawer";
import { libraryChanged } from "./library-nav";
export function MediaImport({ workspaceId, collectionId, onAdded }: {
    workspaceId: string;
    collectionId?: string;
    onAdded: (s: Source) => void;
}) {
    const [open, setOpen] = useState(false), [url, setUrl] = useState(""), [error, setError] = useState(""), [busy, setBusy] = useState(false);
    const add = async () => { setBusy(true); setError(""); try {
        const source = await libraryAction("library.source.importUrl", { workspaceId, url, collectionId: collectionId || null });
        libraryChanged();
        onAdded(source);
        setOpen(false);
        setUrl("");
    }
    catch (e) {
        setError(String(e));
    }
    finally {
        setBusy(false);
    } };
    return <><button className="kx-page-action" onClick={() => setOpen(true)}>Add web or media…</button>{open && <GlobalDrawer presentation="sheet" label="Add web or media" onClose={() => { if (!busy)
        setOpen(false); }} busy={busy}><form className="kx-media-import" role="dialog" aria-label="Add web or media" onSubmit={e => { e.preventDefault(); void add(); }}><h2>Add web or media</h2><p>Paste a web page, image, video, YouTube or Vimeo address. Local media can also be added with Add files or dropped into the library.</p><label>URL<input type="url" autoFocus required value={url} onChange={e => setUrl(e.target.value)} placeholder="https://…" disabled={busy}/></label>{error && <p role="alert">{error}</p>}<footer><button type="button" disabled={busy} onClick={() => setOpen(false)}>Cancel</button><button type="submit" disabled={busy || !url}>{busy ? "Adding…" : "Add source"}</button></footer></form></GlobalDrawer>}</>;
}
