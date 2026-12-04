import { useEffect, useState } from "react";
import { withKeys } from "../../../apps/key-office/apps/key/src/renderer/contributions/shortcuts";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { bridge } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { shellContext, toast } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import { openWebPage } from "./web-page-open";
import "./web-page.css";
import "../../../apps/key-office/apps/key/src/renderer/web-reader-panel.css";
import { couldNot } from "../../../apps/key-office/apps/key/src/shared/plain-error";

/** The browser bar's "Save to library": saves the page offline as a source; on a page that
 * is saved already it says so, and opens the saved copy. */
export function WebSaveButton({ viewId, url, loading, doi }: { viewId: string; url: string; loading?: boolean; doi?: string }) {
  // `into`: the page is a library source that has no file yet (by its DOI or address).
  const [found, setFound] = useState<{ id: string; saved: boolean; into?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const workspaceId = shellContext().workspaceId;
  useEffect(() => bridge().on("library-changed", () => setRevision((r) => r + 1)), []);
  useEffect(() => {
    if (!workspaceId || !/^https?:/i.test(url)) return setFound(null);
    let live = true;
    void shellContext()
      .invoke!("saved_page_find", { url, ...(doi ? { doi } : {}) }, workspaceId)
      .then((value) => live && setFound((value as { id: string; saved: boolean; into?: string } | null) ?? null))
      .catch(() => live && setFound(null));
    return () => {
      live = false;
    };
  }, [url, doi, workspaceId, revision]);
  if (!workspaceId || !/^https?:/i.test(url)) return null;
  const save = async () => {
    setBusy(true);
    try {
      const into = found?.into ? found.id : undefined;
      const saved = (await shellContext().invoke!("saved_page_save", { viewId, ...(into ? { sourceId: into } : {}) }, workspaceId)) as { id: string };
      setFound({ id: saved.id, saved: true });
      toast(into ? `Saved the page to “${found!.into}”` : "Saved to your library");
    } catch (error) {
      toast(couldNot("save the page", error));
    } finally {
      setBusy(false);
    }
  };
  if (found?.saved)
    return (
      <span className="key-web-saved">
        <button type="button" className="key-web-save" data-saved title="Open the saved copy" onClick={() => openWebPage(workspaceId, found.id)}>
          <Icon name="bookmark" size={12} filled />
          <span>In library</span>
        </button>
        <button type="button" className="key-web-save key-web-resave" title="Save the page again as it is now" aria-label="Save again" disabled={busy} onClick={() => void save()}>
          <Icon name="retry" size={12} />
        </button>
      </span>
    );
  if (found?.into)
    return (
      <button type="button" className="key-web-save" data-into title={`Save this page to “${found.into}” in your library, readable offline`} disabled={busy || loading} aria-busy={busy || undefined} onClick={() => void save()}>
        <Icon name="bookmark" size={12} />
        <span className="key-web-save-label">{busy ? "Saving…" : `Save page to ${found.into}`}</span>
      </button>
    );
  return (
    <button type="button" className="key-web-save" title={withKeys("Save a copy of this page itself to your library, to read, highlight and cite even if it changes or goes away", "Mod+d")} disabled={busy || loading} aria-busy={busy || undefined} onClick={() => void save()}>
      <Icon name="bookmark" size={12} />
      <span>{busy ? "Saving…" : "Save to library"}</span>
    </button>
  );
}
