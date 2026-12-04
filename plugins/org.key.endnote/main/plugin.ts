// org.key.endnote in main, started and stopped by the kernel with the plugin (main/app-plugins.ts).
// EndNote sync: EndNote has no API, so a workspace follows a library by re-reading its
// database file. Each workspace that has imported from EndNote is asked to sync, through the
// plugin's typed action; its host answers at once unless sync is on and the library's file
// changed (key-endnote `sync`), and does the merge. When: the scheduler's `sync` job (manifest:
// every 30 seconds, no grace, as the timer was) runs `library.endnote.syncAll`, and when a window
// gets focus the plugin asks the scheduler to run it now (`scheduler.job.run`).
import { app } from "electron";
import type { MainPlugin } from "../../../apps/key-office/apps/key/src/main/app-plugins";
import { unwrapActionReply } from "../../../apps/key-office/apps/key/src/shared/actions";
import { existsSync } from "node:fs";
import { hasKernel, kernel } from "../../../apps/key-office/apps/key/src/main/kernel/client";
import { join } from "node:path";

const ID = "org.key.endnote";

type Workspace = { id: string; root: string };
export interface EndnoteSyncDeps {
  /** Runs one of the plugin's actions, as the plugin (the kernel decides). */
  run: (action: string, params: Record<string, unknown>, background: boolean) => Promise<unknown>;
  /** Every known workspace (never created here). */
  workspaces: () => Promise<Workspace[]>;
  changed: () => void;
  /** Asks the scheduler to run the `sync` job now. */
  runJobNow: () => Promise<unknown>;
  /** kernel.sync.conflicts: what a run kept in Key over EndNote, listed with the other syncs'. */
  reportConflicts?: (workspaceId: string, conflicts: { title: string; what: string; detail: string }[]) => Promise<unknown>;
}

export function startEndnoteSync(deps: EndnoteSyncDeps) {
  let running: Promise<number> | undefined;
  let lastRun = 0;

  const run = async (force: boolean) => {
    lastRun = Date.now();
    let synced = 0;
    try {
      // Only workspaces that imported from EndNote once (their host keeps endnote-sync.sqlite) are asked.
      const workspaces = (await deps.workspaces()).filter((w) => existsSync(join(w.root, ".key", "endnote-sync.sqlite")));
      for (const workspace of workspaces) {
        const result = (await deps.run("library.endnote.sync", { workspaceId: workspace.id, force }, !force).catch((e) => {
          console.warn(`EndNote sync (${workspace.root}):`, e);
          return null;
        })) as { ran?: boolean; report?: { conflicts?: { title: string; what: string; detail: string }[] } } | null;
        const conflicts = result?.report?.conflicts ?? [];
        if (conflicts.length) await deps.reportConflicts?.(workspace.id, conflicts).catch(() => undefined);
        if (result?.ran) {
          synced++;
          deps.changed();
        }
      }
    } catch (e) {
      // The hosts did not answer (one is restarting): the next run asks again.
      console.warn("EndNote sync:", e);
    }
    return synced;
  };
  /** One run at a time: asked during one, it is that run. */
  const tick = (force = false): Promise<number> => {
    running ??= run(force).finally(() => {
      running = undefined;
    });
    return running;
  };
  /** Syncs now, whether or not the library's file changed (after sync is turned on). */
  const wake = async () => {
    await running;
    await tick(true);
  };

  const focused = () => {
    // As the timer did: not within five seconds of the last run. The scheduler runs it now
    // (not while it runs, nor while the person paused the plugin).
    if (Date.now() - lastRun >= 5_000) void deps.runJobNow().catch(() => tick());
  };
  app.on("browser-window-focus", focused);
  return {
    /** The `sync` job's run (`library.endnote.syncAll`). */
    job: async () => ({ synced: await tick() }),
    wake,
    /** Ends the focus listener; a sync in flight finishes. */
    stop() {
      app.off("browser-window-focus", focused);
    },
  };
}

const plugin: MainPlugin = {
  id: ID,
  async activate(context) {
    const reply = async (action: string, params: Record<string, unknown>, background: boolean) =>
      unwrapActionReply(await context.catalogue.replyAs({ kind: "plugin", pluginId: ID }, action, params, { background }));
    const sync = startEndnoteSync({
      run: reply,
      workspaces: () => context.workspaceFolders(),
      changed: () => context.events.emit("library-changed"),
      runJobNow: () => reply("scheduler.job.run", { job: "sync" }, true),
      // EndNote is read only: its conflicts can only be dismissed once seen.
      reportConflicts: async (workspaceId, conflicts) =>
        hasKernel()
          ? kernel().syncConflicts.report(ID, workspaceId, conflicts.map((c) => ({ id: `${c.title}/${c.what}/${c.detail}`.slice(0, 300), title: c.title, what: c.what, detail: c.detail, choices: [] })))
          : undefined,
    });
    const off = context.actions({ "library.endnote.syncAll": () => sync.job() });
    return {
      async stop() {
        sync.stop();
        off();
      },
    };
  },
};
export default plugin;
