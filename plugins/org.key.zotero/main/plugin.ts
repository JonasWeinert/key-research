// org.key.zotero in main: the Key Sync plugin's sync (main/sync.ts: the scheduler's `sync` job,
// paced by the hosts, and a run asked for when a window gets focus) and installing
// that plugin into Zotero (main/install.ts). Every sync is the plugin's typed action, decided by
// the kernel. Started and stopped by the kernel with the plugin (main/app-plugins.ts); the shell's
// `ui.zotero.plugin` reaches the installer through the `org.key.zotero.plugin` seam.
import { existsSync, realpathSync } from "node:fs";
import { join } from "node:path";
import type { MainPlugin } from "../../../apps/key-office/apps/key/src/main/app-plugins";
import { unwrapActionReply } from "../../../apps/key-office/apps/key/src/shared/actions";
import { hostKeys, onHostKeysChanged } from "../../../apps/key-office/apps/key/src/main/services/setup";
import { hasKernel, kernel } from "../../../apps/key-office/apps/key/src/main/kernel/client";
import type { HostRequest } from "../../../apps/key-office/apps/key/src/main/rust-bridge";
import { startZoteroPluginSync, type ZoteroConflictSeam } from "./sync";

const ID = "org.key.zotero";

/** `org.key.zotero.database` (main's, provideHost): syncs the workspaces that follow Zotero's
 *  database while sync is on; answers how many synced. */
export interface ZoteroDatabaseSync {
  sync(force: boolean): Promise<number>;
}

/** `org.key.zotero.plugin`: the Key Sync plugin's controls (wake, status, install, restart, open). */
export interface ZoteroPluginControls {
  plugin(action: unknown): Promise<unknown>;
}

/** The Zotero Web API key for the hosts (in memory there, never written): from Key's secret
 *  store (`service:zotero`, Settings › Accounts & API keys or the Zotero sheet). */
export function zoteroKeyRequest(): HostRequest | undefined {
  const known = hostKeys();
  if (!known) return undefined;
  return { command: "store_zotero_web_key", args: { apiKey: known.keys.zotero ?? "" } };
}

/** kernel.sync.conflicts, as Zotero's owner. */
export const zoteroConflicts = (): ZoteroConflictSeam | undefined =>
  hasKernel()
    ? {
        report: (workspaceId, conflicts) => kernel().syncConflicts.report(ID, workspaceId, conflicts),
        take: (workspaceId) => kernel().syncConflicts.take(ID, workspaceId),
      }
    : undefined;

const plugin: MainPlugin = {
  id: ID,
  async activate(context) {
    const dedicated = () => {
      try {
        return realpathSync(join(context.workspaceParent(), "Zotero"));
      } catch {
        return "";
      }
    };
    const reply = async (action: string, params: Record<string, unknown>, background: boolean) =>
      unwrapActionReply(await context.catalogue.replyAs({ kind: "plugin", pluginId: ID }, action, params, { background }));
    const sync = startZoteroPluginSync({
      run: reply,
      runJobNow: () => reply("scheduler.job.run", { job: "sync" }, true),
      // The dedicated "Zotero" workspace and any other whose host keeps a sync state; only what is
      // registered (looking must not create a workspace).
      workspaces: async () => {
        const own = dedicated();
        return (await context.workspaceFolders()).filter((w) => w.root === own || existsSync(join(w.root, ".key", "zotero-sync.sqlite")));
      },
      changed: () => context.events.emit("library-changed"),
      syncing: (running) => context.events.emit("zotero-syncing", running),
      check: (sender) => context.requireShell(sender),
      ipc: context.ipc,
      conflicts: {
        report: async (workspaceId, conflicts) => zoteroConflicts()?.report(workspaceId, conflicts),
        take: async (workspaceId) => (await zoteroConflicts()?.take(workspaceId)) ?? [],
      },
    });
    // The Web API key: told to each starting host, to running ones now and whenever keys change.
    const tellKey = async () => {
      const request = zoteroKeyRequest();
      if (request) await context.broadcast(request.command, request.args).catch(() => undefined);
    };
    const offPrelude = context.hostPrelude(zoteroKeyRequest);
    const offKeys = onHostKeysChanged(() => void tellKey());
    await tellKey();
    context.provide("org.key.zotero.plugin", { plugin: sync.plugin } satisfies ZoteroPluginControls);
    const off = context.actions({
      "library.zotero.pluginSyncAll": () => sync.job(),
      // The `database` job: main follows Zotero's database (its settings and workspaces).
      "library.zotero.databaseSyncAll": async () => ({ synced: (await context.service<ZoteroDatabaseSync>("org.key.zotero.database")?.sync(false)) ?? 0 }),
      // kernel.sync.conflicts for this workspace's Zotero sync: the open ones, and settling one
      // (applied by a sync run at once).
      "library.zotero.conflicts": async (params) => {
        const workspaceId = String(params.workspaceId ?? "");
        const all = hasKernel() ? await kernel().syncConflicts.list(workspaceId) : [];
        return { conflicts: all.filter((c) => c.owner === ID) };
      },
      "library.zotero.settleConflict": async (params) => {
        if (!hasKernel()) throw Error("Key's kernel is not running; try again in a moment.");
        await kernel().syncConflicts.resolve(ID, String(params.workspaceId ?? ""), String(params.id ?? ""), String(params.choice ?? ""));
        await sync.wake();
        return { settled: true };
      },
    });
    return {
      async stop() {
        sync.stop();
        off();
        offKeys();
        offPrelude();
      },
    };
  },
};
export default plugin;
