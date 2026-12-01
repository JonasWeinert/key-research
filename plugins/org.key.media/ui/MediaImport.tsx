import React, { useState } from "react";
import type { Source } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { bridge } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { Button } from "@key/design-system";
import { GlobalDrawer } from "../../../apps/key-office/apps/key/src/renderer/GlobalDrawer";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { libraryChanged } from "../../../apps/key-office/apps/key/src/renderer/library-nav";
export function MediaImport({ workspaceId, collectionId, onAdded }: {
    workspaceId: string;
    collectionId?: string;
    onAdded: (s: Source) => void;
}) {
    const [open, setOpen] = useState(false), [url, setUrl] = useState(""), [error, setError] = useState(""), [busy, setBusy] = useState(false);
    const add = async () => { setBusy(true); setError(""); try {
        const source = await bridge().action<Source>("library.source.importUrl", { workspaceId, url, collectionId: collectionId || null });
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
    const close = () => { if (!busy)
        setOpen(false); };
    // The sheet vocabulary every sheet uses (.key-property-editor): a centred title and
    // subtitle with a close button, the form, and a footer with Cancel then the default button.
    return <><button className="kx-page-action" title="Add web or media" onClick={() => setOpen(true)}><Icon name="globe" size={14}/><span data-ovf-label>Add web or media…</span></button>{open && <GlobalDrawer presentation="sheet" label="Add web or media" onClose={close} busy={busy}>
      <form className="key-property-editor kx-media-import" role="dialog" aria-label="Add web or media" onSubmit={e => { e.preventDefault(); void add(); }}>
        <header>
          <h2>Add web or media</h2>
          <p>A web page, image or video address, including YouTube and Vimeo.</p>
          <button type="button" className="kx-sheet-close" aria-label="Close" disabled={busy} onClick={close}><Icon name="close" size={10}/></button>
        </header>
        <div className="key-property-body">
          <label>Address<input type="url" autoFocus required value={url} onChange={e => setUrl(e.target.value)} placeholder="https://…" disabled={busy}/></label>
          <p className="kx-media-import-hint">Files on this Mac go in with Add files, or drop them on the library.</p>
          {error && <p role="alert">{error}</p>}
        </div>
        <footer>
          <span className="kx-footer-spacer"/>
          <Button type="button" disabled={busy} onClick={close}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={busy || !url} loading={busy}>{busy ? "Adding…" : "Add source"}</Button>
        </footer>
      </form>
    </GlobalDrawer>}</>;
}
