import React, { useState } from "react";
import type { Source } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { libraryAction } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
import { Button } from "@key/design-system";
import { GlobalDrawer } from "../../../apps/key-office/apps/key/src/renderer/GlobalDrawer";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { libraryChanged } from "../../../apps/key-office/apps/key/src/renderer/library-nav";
import { useSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import type { MediaSources } from "../../org.key.media/ui/api";
import "./add-address.css";

/** The library's wording for adding by address; Media's seam adds images and video to it. */
const WEB = { label: "Add web page…", title: "Add web page", hint: "A web page address." };

/** The library toolbar's add-by-address button and sheet. Adding a web page by its address is
 *  the library's and works whether Media is on or off; with Media on, its wording names images
 *  and video too (an address of one added while Media is off is kept as a plain source). */
export function AddAddress({ workspaceId, collectionId, onAdded }: {
    workspaceId: string;
    collectionId?: string;
    onAdded: (s: Source) => void;
}) {
    const media = useSeam<MediaSources>("org.key.media.sources");
    const words = media?.address ?? WEB;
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
    const close = () => { if (!busy)
        setOpen(false); };
    // The sheet vocabulary every sheet uses (.key-property-editor): a centred title and
    // subtitle with a close button, the form, and a footer with Cancel then the default button.
    return <><button className="kx-page-action" title={words.title} onClick={() => setOpen(true)}><Icon name="globe" size={14}/><span data-ovf-label>{words.label}</span></button>{open && <GlobalDrawer presentation="sheet" label={words.title} onClose={close} busy={busy}>
      <form className="key-property-editor kx-add-address" role="dialog" aria-label={words.title} onSubmit={e => { e.preventDefault(); void add(); }}>
        <header>
          <h2>{words.title}</h2>
          <p>{words.hint}</p>
          <button type="button" className="kx-sheet-close" aria-label="Close" disabled={busy} onClick={close}><Icon name="close" size={10}/></button>
        </header>
        <div className="key-property-body">
          <label>Address<input type="url" autoFocus required value={url} onChange={e => setUrl(e.target.value)} placeholder="https://…" disabled={busy}/></label>
          <p className="kx-add-address-hint">Files on this Mac go in with Add files, or drop them on the library.</p>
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
