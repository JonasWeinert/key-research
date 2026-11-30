// org.key.zotero's panel in the Add sheet: what Key does with Zotero, and the way into the Zotero
// sheet (import once, or keep in sync through the Key Sync plugin). The sheet replaces the Add sheet.
import { Button } from "../../../apps/key-office/packages/design-system/src";
import { useEffect, useState } from "react";
import { libraryAction } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
import { bridge, type AppInfo, type ZoteroStatus, type ZoteroSyncStatus } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { ago } from "../../../apps/key-office/apps/key/src/renderer/reference-managers-api";
import { Note, type PanelProps } from "../../../apps/key-office/apps/key/src/renderer/contributions/add-managers";
import { syncLine, type Mode } from "./zotero-sheet-model";

/** Opens the Zotero sheet over any tab (the plugin's sheet host listens), on a mode's second step when given. */
export const openZoteroSheet = (mode?: Mode) => window.dispatchEvent(new CustomEvent("key:open-zotero", { detail: mode ? { mode } : undefined }));
const when = (at?: number | null) => (at ? ago(at, Date.now()) : "");

export function ZoteroPanel({ invoke, workspaceId, onLeave }: PanelProps) {
  const [info, setInfo] = useState<AppInfo>();
  const [sync, setSync] = useState<ZoteroSyncStatus>();
  const [imported, setImported] = useState<ZoteroStatus>();
  useEffect(() => {
    let live = true;
    void bridge()
      .appSettings?.()
      .then((s) => live && setInfo(s.info))
      .catch(() => {});
    void (libraryAction("library.zotero.pluginStatus", { workspaceId }) as Promise<ZoteroSyncStatus>)
      .then((s) => live && setSync(s))
      .catch(() => {});
    void (libraryAction("library.zotero.status", { workspaceId }) as Promise<ZoteroStatus>)
      .then((s) => live && setImported(s))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [invoke, workspaceId]);
  const open = (mode?: Mode) => {
    onLeave();
    openZoteroSheet(mode);
  };
  const missing = info ? !info.zoteroFound : false;
  const configured = !!sync?.configured;
  return (
    <>
      <p>Key reads your Zotero library on this Mac: items, collections, notes, highlights and PDFs. Import copies it once. Keeping in sync follows what you change in Zotero from then on.</p>
      {configured && (
        <p className="kx-add-status" role="status" data-state={sync!.paused ? "paused" : (sync!.connection ?? "ok")}>
          <strong>In sync with Zotero.</strong> {syncLine(sync!)}
        </p>
      )}
      {!configured && imported?.at && (
        <p className="kx-add-status" role="status">
          Last imported {when(imported.at)}.
        </p>
      )}
      {missing && <Note tone="warn">No Zotero library was found on this Mac. Install Zotero and open it once, then come back.</Note>}
      <div className="kx-form-group kx-add-choices">
        <div className="kx-form-row kx-add-choice">
          <span>
            Import once
            <small>Copies everything, chosen collections or chosen papers now. Importing again later updates what came across.</small>
          </span>
          <Button type="button" variant={configured ? undefined : "primary"} disabled={missing} onClick={() => open("import")}>
            {imported?.at ? "Import again…" : "Import…"}
          </Button>
        </div>
        <div className="kx-form-row kx-add-choice">
          <span>
            Keep in sync
            <small>Follows what you add, change, move and delete in Zotero, through the small Key Sync plugin Key installs for you.</small>
          </span>
          {configured ? (
            <Button type="button" onClick={() => open()}>
              Manage…
            </Button>
          ) : (
            <Button type="button" disabled={missing} onClick={() => open("sync")}>
              Set up…
            </Button>
          )}
        </div>
      </div>
      <Note>Key only reads from Zotero unless you turn on sending changes back in Settings.</Note>
    </>
  );
}
