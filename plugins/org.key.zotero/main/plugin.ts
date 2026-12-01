// org.key.zotero in main: the Key Sync plugin's sync (main/sync.ts: the scheduler's `sync` job,
// paced by the hosts, and a run asked for when a window gets focus) and installing
// that plugin into Zotero (main/install.ts). Every sync is the plugin's typed action, decided by
// the kernel. Started and stopped by the kernel with the plugin (main/app-plugins.ts); the shell's
// `ui.zotero.plugin` reaches the installer through the `org.key.zotero.plugin` seam.
import { existsSync, realpathSync } from "node:fs";
import { join } from "node:path";
import type { MainPlugin } from "../../../apps/key-office/apps/key/src/main/app-plugins";
import { unwrapActionReply } from "../../../apps/key-office/apps/key/src/shared/actions";
import { startZoteroPluginSync } from "./sync";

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
    });
    context.provide("org.key.zotero.plugin", { plugin: sync.plugin } satisfies ZoteroPluginControls);
    const off = context.actions({
      "library.zotero.pluginSyncAll": () => sync.job(),
      // The `database` job: main follows Zotero's database (its settings and workspaces).
      "library.zotero.databaseSyncAll": async () => ({ synced: (await context.service<ZoteroDatabaseSync>("org.key.zotero.database")?.sync(false)) ?? 0 }),
    });
    return {
      async stop() {
        sync.stop();
        off();
      },
    };
  },
};
export default plugin;
