// The status bar's Zotero item (org.key.zotero): a quiet light for how sync stands with the
// window's workspace, or the dedicated Zotero workspace, with the details in its tooltip. A click
// opens the Zotero sheet.
import { useEffect, useState } from "react";
import { libraryAction } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
import type { Invoke, ZoteroSyncStatus } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import type { StatusItem } from "../../../apps/key-office/apps/key/src/shared/status-items";
import type { StatusContext, ContributedStatus } from "../../../apps/key-office/apps/key/src/renderer/contributions/status";
import { ago } from "./zotero-sheet-model";
import { zoteroWorkspaceOf } from "./zotero-workspace";

const bridge = () => (window as unknown as { key: { on(event: string, callback: (value: unknown) => void): () => void } }).key;

/** The Zotero library's sync status: polled gently, again after each sync, and whether a
 * sync is running now (main/zotero-sync.ts says so; only one that lasts shows). */
function useZoteroSync(invoke: Invoke, workspaceId: string | undefined) {
  const [sync, setSync] = useState<ZoteroSyncStatus>();
  const [syncing, setSyncing] = useState(false);
  useEffect(() => {
    if (!workspaceId) return setSync(undefined);
    let stopped = false;
    let shown: ReturnType<typeof setTimeout> | undefined;
    const load = () =>
      void (libraryAction("library.zotero.pluginStatus", { workspaceId }) as Promise<ZoteroSyncStatus>)
        .then((s) => !stopped && setSync(s))
        .catch(() => {});
    load();
    const timer = setInterval(load, 30_000);
    const off = bridge().on("zotero-syncing", (running) => {
      clearTimeout(shown);
      if (running) shown = setTimeout(() => !stopped && setSyncing(true), 600);
      else {
        setSyncing(false);
        load();
      }
    });
    const reload = () => load();
    window.addEventListener("key:zotero-changed", reload);
    return () => {
      stopped = true;
      clearInterval(timer);
      clearTimeout(shown);
      off();
      window.removeEventListener("key:zotero-changed", reload);
    };
  }, [invoke, workspaceId]);
  return { sync, syncing };
}

/** The Zotero item: a quiet light for how sync stands, the details in its tooltip. */
export function zoteroItem(sync: ZoteroSyncStatus | undefined, syncing: boolean, now: number): StatusItem {
  const base = { id: "zotero", icon: "sync" };
  if (!sync?.configured)
    return { ...base, label: "Set up Zotero", tone: "off", title: "Zotero sync is not set up. Click to import from Zotero or keep a workspace in sync with it." };
  const synced = sync.syncedAt ?? null;
  const details = [
    sync.libraryName && `Library: ${sync.libraryName}`,
    `${sync.items.toLocaleString()} ${sync.items === 1 ? "item" : "items"} synced`,
    synced ? `Last synced ${ago(synced, now)} (${new Date(synced).toLocaleString()})` : "Not synced yet",
    sync.checkedAt && sync.checkedAt !== synced ? `Last checked ${ago(sync.checkedAt, now)}` : "",
    [sync.zoteroVersion && `Zotero ${sync.zoteroVersion}`, sync.pluginVersion && `Key Sync ${sync.pluginVersion}`].filter(Boolean).join(" · "),
  ].filter(Boolean);
  const title = (head: string, extra?: string | null) => [head, extra, ...details, "Click to see or change what syncs."].filter(Boolean).join("\n");
  if (syncing) return { ...base, label: "Syncing Zotero…", busy: true, title: title("Syncing with Zotero now") };
  if (sync.paused) return { ...base, label: "Zotero paused", icon: "pause", tone: "off", title: title("Zotero sync is paused") };
  switch (sync.connection) {
    case "not-running":
      return { ...base, label: "Zotero closed", tone: "idle", title: title("Zotero is not running. Key catches up on changes the next time Zotero is open.") };
    case "plugin-missing":
      return { ...base, label: "Zotero needs Key Sync", tone: "warning", title: title("Key Sync, the small plugin that tells Key what changes in Zotero, is missing. Click to install it.", sync.message) };
    case "unpaired":
      return { ...base, label: "Zotero not connected", tone: "warning", title: title("Key Sync in Zotero needs to be paired with Key again: copy the pairing code from Zotero › Settings › Key Sync.", sync.message) };
    case "error":
      return { ...base, label: "Zotero sync failed", tone: "error", title: title("The last sync did not finish. Key tries again on its own; nothing in Zotero was changed.", sync.message) };
    case "off":
      return { ...base, label: "Zotero sync off", tone: "off", title: title("Zotero sync is turned off") };
    default:
      return { ...base, label: synced ? `Zotero · ${ago(synced, now)}` : "Zotero", tone: "ready", title: title(synced ? "In sync with Zotero" : "Waiting for the first sync") };
  }
}

/** The item for the bar: the window's own workspace when it syncs with Zotero, else the Zotero
 *  workspace's. */
export function useZoteroStatus({ invoke, workspaceId, workspaces }: StatusContext): ContributedStatus {
  const zoteroWorkspaceId = zoteroWorkspaceOf([...workspaces])?.id;
  const own = useZoteroSync(invoke, workspaceId !== zoteroWorkspaceId ? workspaceId : undefined);
  const dedicated = useZoteroSync(invoke, zoteroWorkspaceId);
  const { sync, syncing } = own.sync?.configured ? own : dedicated;
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return { item: { ...zoteroItem(sync, syncing, now), priority: 40 }, onClick: () => window.dispatchEvent(new CustomEvent("key:open-zotero")) };
}
