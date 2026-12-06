// org.key.zotero in Settings › This workspace › Reference managers: importing into, and syncing with, any workspace,
// the dedicated one (the folder named Zotero, as before) or this one. The import dialogue takes the
// place of the page while it is open.
import { useEffect, useState } from "react";
import type { AppInfo, AppSettings, Invoke, WorkspaceSummary, ZoteroOptions, ZoteroStatus, ZoteroSyncStatus } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { libraryAction } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
import { Group, Row } from "../../../apps/key-office/apps/key/src/renderer/Settings";
import { ZoteroImport } from "./ZoteroImport";
import { ZoteroSettings } from "./ZoteroSyncSettings";
import { zoteroWorkspaceOf } from "./zotero-workspace";
import type { Mode as ZoteroMode } from "./zotero-sheet-model";

const home = (p: string) => p.replace(/^\/Users\/[^/]+/, "~");

/** Zotero imports into, and syncs with, any workspace: the dedicated one (the folder named
 * Zotero, as before) or this one. */
export function ZoteroWorkspaceSettings({
  invoke,
  workspace,
  workspaces,
  info,
  settings,
  onSettings,
  onWorkspace,
  onChanged,
}: {
  invoke: Invoke;
  workspace: WorkspaceSummary;
  workspaces: WorkspaceSummary[];
  info: AppInfo;
  settings: AppSettings;
  onSettings: (patch: Partial<AppSettings>) => void;
  onWorkspace: (id: string) => void;
  onChanged: () => void;
}) {
  const [importing, setImporting] = useState<{ mode?: ZoteroMode; current?: ZoteroOptions | null; target?: string } | null>(null);
  const zotero = zoteroWorkspaceOf(workspaces);
  // Whether this workspace has Zotero's items of its own (imported or kept in sync).
  const [own, setOwn] = useState<boolean>();
  useEffect(() => {
    let live = true;
    void Promise.all([
      (libraryAction("library.zotero.pluginStatus", { workspaceId: workspace.id }) as Promise<ZoteroSyncStatus>).catch(() => undefined),
      (libraryAction("library.zotero.status", { workspaceId: workspace.id }) as Promise<ZoteroStatus>).catch(() => undefined),
    ]).then(([sync, imported]) => live && setOwn(!!sync?.configured || !!imported?.at));
    return () => {
      live = false;
    };
  }, [invoke, workspace.id, importing]);
  // One sheet at a time: the import dialogue takes the place of this page.
  if (importing)
    return (
      <div className="kx-settings-group kx-settings-zotero-import">
        <ZoteroImport
          invoke={invoke}
          workspaceId={importing.target ?? zotero?.id ?? workspace.id}
          target={importing.target}
          initialMode={importing.mode}
          current={importing.current}
          onClose={() => setImporting(null)}
          onDone={() => onChanged()}
        />
      </div>
    );
  if (zotero?.id === workspace.id)
    return <ZoteroSettings invoke={invoke} workspaces={[workspace]} info={info} settings={settings} onSettings={onSettings} onOpen={(mode, current) => setImporting({ mode, current })} />;
  if (own)
    return (
      <ZoteroSettings
        invoke={invoke}
        workspaces={[workspace]}
        target={workspace}
        info={info}
        settings={settings}
        onSettings={onSettings}
        onOpen={(mode, current) => setImporting({ mode, current, target: workspace.id })}
      />
    );
  const found = info.zoteroFound;
  return (
    <Group title="Zotero" help="zotero.import-vs-sync" intro="settings.zotero.intro" footer="Key only reads from Zotero. A workspace of its own keeps Zotero’s items apart; this workspace can take them too.">
      {zotero && (
        <Row label={`Zotero syncs into “${zotero.name}”`} detail={home(zotero.root)} path>
          <button className="kx-settings-button" onClick={() => onWorkspace(zotero.id)}>
            Edit its settings
          </button>
        </Row>
      )}
      {!zotero && (
        <Row label="Import into a Zotero workspace" detail={found ? "Creates a workspace named Zotero for what comes from Zotero" : "No Zotero library found on this Mac"}>
          <button className="kx-settings-button" disabled={!found} onClick={() => setImporting({ mode: "import" })}>
            Import…
          </button>
        </Row>
      )}
      <Row label={`Import into “${workspace.name}”`} help="zotero.this-workspace" detail={found ? "Adds Zotero’s items to this workspace; what is here already stays" : "No Zotero library found on this Mac"}>
        <button className="kx-settings-button" disabled={!found} onClick={() => setImporting({ mode: "import", target: workspace.id })}>
          Import…
        </button>
      </Row>
      <Row label={`Keep “${workspace.name}” in sync`} detail={found ? "Follows what you change in Zotero, through the Key Sync plugin" : "No Zotero library found on this Mac"}>
        <button className="kx-settings-button" disabled={!found} onClick={() => setImporting({ mode: "sync", target: workspace.id })}>
          Set up…
        </button>
      </Row>
    </Group>
  );
}
