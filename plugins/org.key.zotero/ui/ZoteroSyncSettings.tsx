// Settings → Zotero: import, and the sync through the Key Sync plugin or the Zotero Web API
// (one at a time, chosen here or in the sheet) with a quiet status (last synced, "Zotero is not
// running"), pause, change and stop, and the open conflicts to settle (kernel.sync.conflicts).
import { useEffect, useState } from "react";
import { libraryAction } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
import { bridge, type AppInfo, type AppSettings, type Invoke, type WorkspaceSummary, type ZoteroOptions, type ZoteroStatus, type ZoteroSyncStatus } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { Group, Row } from "../../../apps/key-office/apps/key/src/renderer/Settings";
import { Conflicts } from "./ZoteroImport";
import { syncLine, type Mode } from "./zotero-sheet-model";
import { webStatus, type Route, type WebStatus } from "./zotero-web-api";

/** An open conflict in Key's one list (kernel.sync.conflicts), as `library.zotero.conflicts` lists it. */
interface OpenConflict { id: string; title: string; what: string; detail: string; choices: string[] }

import { zoteroWorkspaceOf } from "./zotero-workspace";
import { shellUi } from "../../../apps/key-office/apps/key/src/renderer/actions-shell";
export { zoteroWorkspaceOf };

export function ZoteroSettings({
  invoke,
  workspaces,
  info,
  settings,
  onSettings,
  onOpen,
  target,
}: {
  invoke: Invoke;
  workspaces: WorkspaceSummary[];
  /** The workspace that syncs with Zotero, when it is not the dedicated "Zotero" one. */
  target?: WorkspaceSummary;
  info: AppInfo;
  settings: AppSettings;
  onSettings: (patch: Partial<AppSettings>) => void;
  /** Opens the Zotero sheet: at the start, or on a mode's second step. */
  onOpen: (mode?: Mode, current?: ZoteroOptions | null) => void;
}) {
  const workspace = target ?? zoteroWorkspaceOf(workspaces);
  const [status, setStatus] = useState<ZoteroStatus>();
  const [plugin, setPlugin] = useState<ZoteroSyncStatus>();
  const [web, setWeb] = useState<WebStatus>();
  const [open, setOpen] = useState<OpenConflict[]>([]);
  const route: Route = web?.configured ? "webApi" : "plugin";
  // What the settings show: the route in use.
  const sync: ZoteroSyncStatus | undefined = route === "webApi" && web ? ({ ...web, libraryName: web.library?.name ?? null } as unknown as ZoteroSyncStatus) : plugin;
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  const load = async () => {
    if (!workspace) return;
    const [s, p, w, c] = await Promise.all([
      (libraryAction("library.zotero.status", { workspaceId: workspace.id }) as Promise<ZoteroStatus>).catch(() => undefined),
      (libraryAction("library.zotero.pluginStatus", { workspaceId: workspace.id }) as Promise<ZoteroSyncStatus>).catch(() => undefined),
      webStatus(workspace.id),
      (libraryAction("library.zotero.conflicts", { workspaceId: workspace.id }) as Promise<{ conflicts: OpenConflict[] }>).catch(() => ({ conflicts: [] })),
    ]);
    setStatus(s);
    setPlugin(p);
    setWeb(w);
    setOpen(c.conflicts ?? []);
    setNow(Date.now());
  };
  useEffect(() => {
    if (!workspace) return;
    let stopped = false;
    const tick = () => void (!stopped && load());
    tick();
    const timer = setInterval(tick, 10_000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [invoke, workspace?.id]);

  const act = async (work: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await work();
      await load();
      // The status bar's Zotero item follows.
      window.dispatchEvent(new CustomEvent("key:zotero-changed"));
    } finally {
      setBusy(false);
    }
  };
  const configure = (args: Record<string, unknown>) => libraryAction(route === "webApi" ? "library.zotero.webApi.configure" : "library.zotero.configure", { workspaceId: workspace!.id, ...(args) });
  /** Switches the route. The Web API needs a key and a library: without them the sheet asks. */
  const switchRoute = (next: Route) =>
    act(async () => {
      const options = sync?.options ?? null;
      if (next === "plugin") await libraryAction("library.zotero.configure", { workspaceId: workspace!.id, ...(options ? { options } : {}), paused: false });
      else {
        const status = (await libraryAction("library.zotero.webApi.configure", { workspaceId: workspace!.id, ...(options ? { options } : {}), paused: false })) as WebStatus;
        if (!status.library || !status.hasKey) onOpen("sync", options);
      }
      await shellUi.zoteroPlugin("wake").catch(() => {});
    });
  const settle = (id: string, choice: string) => act(() => libraryAction("library.zotero.settleConflict", { workspaceId: workspace!.id, id, choice }));
  // Through main, so the status bar shows the sync running as it does for the scheduled ones.
  const syncNow = () => act(() => ("zoteroPlugin" in bridge() ? shellUi.zoteroPlugin("wake") : libraryAction("library.zotero.pluginSync", { workspaceId: workspace!.id, force: true })));

  const imported = !!status?.at;
  const report = status?.report;
  const when = status?.at ? new Date(status.at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "";
  const configured = !!sync?.configured;
  const scope = sync?.options?.itemKeys
    ? `${sync.options.itemKeys.length.toLocaleString()} chosen papers`
    : sync?.options?.collectionKeys
      ? `${sync.options.collectionKeys.length.toLocaleString()} collections`
      : "the whole library";
  return (
    <Group title="Zotero" help="zotero.import-vs-sync" intro="settings.zotero.intro" footer={
        sync?.options?.writeBack
          ? "Changes you make in Key to items from Zotero are sent back. Where both changed the same value, each app keeps its own and it is listed here."
          : "Key only reads from Zotero. Where both changed an item, Key’s version stays and is listed here."
      }
    >
      <Row
        label="Import from Zotero"
        detail={
          info.zoteroFound
            ? `${info.zoteroDir.replace(/^\/Users\/[^/]+/, "~")} · everything, collections or chosen papers`
            : "No Zotero library found on this Mac. Install Zotero and open it once, then come back."
        }
      >
        <button className="kx-settings-button" disabled={!info.zoteroFound} onClick={() => onOpen("import")}>
          {imported ? "Import again…" : "Import…"}
        </button>
      </Row>
      <Row
        label="Keep in sync with Zotero"
        help="zotero.plugin"
        detail={
          configured ? (
            <span className="kx-zotero-sync-line" data-state={sync?.paused ? "paused" : (sync?.connection ?? "ok")}>
              {`Syncing ${scope}${sync?.libraryName ? ` from ${sync.libraryName}` : ""}. ${syncLine(sync!, now)}`}
            </span>
          ) : (
            "Follows what you change in Zotero from now on, through the small Key Sync plugin Key installs for you."
          )
        }
      >
        {configured ? (
          <>
            {!sync!.paused && (
              <button className="kx-settings-button" disabled={busy} onClick={() => void syncNow()}>
                {busy ? "Syncing…" : "Sync now"}
              </button>
            )}
            <button className="kx-settings-button" disabled={busy} onClick={() => void act(() => configure({ paused: !sync!.paused }))}>
              {sync!.paused ? "Resume" : "Pause"}
            </button>
            <button className="kx-settings-button" disabled={busy} onClick={() => onOpen("sync", sync!.options)}>
              Change…
            </button>
          </>
        ) : (
          <button className="kx-settings-button" disabled={!info.zoteroFound} onClick={() => onOpen("sync")}>
            Set up…
          </button>
        )}
      </Row>
      {configured && (
        <Row
          label="Reach Zotero through"
          help="zotero.plugin"
          detail={
            route === "webApi"
              ? `zotero.org${web?.username ? ` as ${web.username}` : ""}${web?.hasKey ? "" : ". Add the API key in Settings › Accounts & API keys."}`
              : "The Key Sync plugin in Zotero on this Mac."
          }
        >
          <select className="kx-settings-select" aria-label="How Key reaches Zotero" disabled={busy} value={route} onChange={(e) => void switchRoute(e.target.value as Route)}>
            <option value="plugin">Key Sync plugin</option>
            <option value="webApi">Zotero Web API</option>
          </select>
        </Row>
      )}
      {configured && (
        <Row
          label="Send changes back to Zotero"
          help="zotero.write-back"
          detail={
            !sync!.options?.writeBack
              ? "Off: Key only reads from Zotero."
              : sync!.writeBack === "plugin"
                ? "Waiting for Zotero: update the Key Sync plugin there (Change… offers it), or allow changes in Zotero → Settings → Key Sync."
                : sync!.writeBack === "read-only"
                  ? route === "webApi" ? "The API key or the group does not allow changes to this library." : "Zotero does not let this library be changed."
                  : sync!.pushPending
                    ? "On. Some changes are still waiting to be sent."
                    : "On, for items both apps have, from the moment you turned this on."
          }
        >
          <input
            type="checkbox"
            className="kx-switch"
            aria-label="Send changes back to Zotero"
            disabled={busy}
            checked={!!sync!.options?.writeBack}
            onChange={(e) => {
              const on = e.target.checked;
              if (on && !window.confirm("Send changes you make in Key back to Zotero?\n\nFrom now on, what you edit by hand in Key on items that came from Zotero (fields, authors, tags and collections) is written into your Zotero library. Notes, files, new items and deletions are not sent. You can choose below to also send what Key updates on its own.")) return;
              void act(() => configure({ writeBack: on }).then(() => shellUi.zoteroPlugin("wake")));
            }}
          />
        </Row>
      )}
      {configured && sync!.options?.writeBack && (
        <Row
          label="What to send"
          help="zotero.write-back"
          detail={
            sync!.options?.writeBackAll
              ? "Also metadata Key looks up or fills in on its own, such as a missing DOI or abstract."
              : "Tags, collections, and the fields and authors you typed yourself."
          }
        >
          <select
            className="kx-settings-select"
            aria-label="What to send to Zotero"
            disabled={busy}
            value={sync!.options?.writeBackAll ? "all" : "hand"}
            onChange={(e) => {
              const all = e.target.value === "all";
              void act(() => configure({ writeBackAll: all }).then(() => shellUi.zoteroPlugin("wake")));
            }}
          >
            <option value="hand">Only what I edit by hand</option>
            <option value="all">Everything that changes in Key</option>
          </select>
        </Row>
      )}
      {configured && (
        <Row label="Stop syncing" detail="What came from Zotero stays in Key.">
          <button
            className="kx-settings-button"
            disabled={busy}
            onClick={() => {
              if (window.confirm("Stop keeping this library in sync with Zotero? What came from Zotero stays in Key.")) void act(() => configure({ remove: true }).then(() => shellUi.zoteroPlugin("wake")));
            }}
          >
            Stop syncing
          </button>
        </Row>
      )}
      {/* The older sync that read Zotero's database, for libraries that still use it. */}
      {!configured && settings.zoteroSync && (
        <Row label="Follow Zotero’s database" detail={imported ? `Older sync, every half minute · last run ${when}` : "Import your library first"}>
          <input type="checkbox" className="kx-switch" aria-label="Follow Zotero’s database" checked={settings.zoteroSync} onChange={(e) => onSettings({ zoteroSync: e.target.checked })} />
        </Row>
      )}
      {open.length > 0 && (
        <div className="kx-settings-row kx-settings-row-wide">
          <details className="kx-zotero-conflicts" open>
            <summary>{open.length === 1 ? "1 value was changed in both apps" : `${open.length.toLocaleString()} values were changed in both apps`}</summary>
            <ul>
              {open.map((c) => (
                <li key={c.id}>
                  <strong>{c.title || "Untitled"}</strong> · {c.what}
                  <small>{c.detail}</small>
                  <span className="kx-zotero-settle">
                    {c.choices.includes("zotero") && (
                      <button className="kx-settings-button" disabled={busy} onClick={() => void settle(c.id, "zotero")}>
                        Use Zotero’s
                      </button>
                    )}
                    {c.choices.includes("key") && (
                      <button className="kx-settings-button" disabled={busy} onClick={() => void settle(c.id, "key")}>
                        Keep Key’s
                      </button>
                    )}
                    <button className="kx-settings-button" disabled={busy} onClick={() => void settle(c.id, "dismiss")}>
                      Dismiss
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          </details>
        </div>
      )}
      {!open.length && !!(sync?.report?.conflictCount || report?.conflictCount) && (
        <div className="kx-settings-row kx-settings-row-wide">
          <Conflicts report={(sync?.report?.conflictCount ? sync.report : report)!} />
        </div>
      )}
    </Group>
  );
}
