// org.key.bibtex in main, started and stopped by the kernel with the plugin (main/app-plugins.ts).
// Linked .bib files (JabRef, BibDesk): a workspace syncs both ways with a BibTeX file by
// reading and rewriting it. Each workspace that has linked a file is asked to sync, through the
// plugin's typed action; its host answers at once unless a file or the library changed
// (key-biblio `bibsync`), and does the merge. When: the scheduler's `sync` job (manifest: every
// 15 seconds, no grace, as the timer was) runs `library.bibFile.syncAll`, and when a window gets
// focus the plugin asks the scheduler to run it now (`scheduler.job.run`).
import { app } from "electron";
import type { MainPlugin } from "../../../apps/key-office/apps/key/src/main/app-plugins";
import { unwrapActionReply } from "../../../apps/key-office/apps/key/src/shared/actions";
import { existsSync } from "node:fs";
import { join } from "node:path";

const ID = "org.key.bibtex";

type Workspace = { id: string; root: string };
export interface BibSyncDeps {
  /** Runs one of the plugin's actions, as the plugin (the kernel decides). */
  run: (action: string, params: Record<string, unknown>, background: boolean) => Promise<unknown>;
  /** Every known workspace (never created here). */
  workspaces: () => Promise<Workspace[]>;
  changed: () => void;
  /** Asks the scheduler to run the `sync` job now. */
  runJobNow: () => Promise<unknown>;
}

export function startBibSync(deps: BibSyncDeps) {
  let running: Promise<number> | undefined;
  let lastRun = 0;

  const run = async () => {
    lastRun = Date.now();
    let synced = 0;
    try {
      // Only workspaces that linked a file once (their host keeps bib-sync.sqlite) are asked.
      const workspaces = (await deps.workspaces()).filter((w) => existsSync(join(w.root, ".key", "bib-sync.sqlite")));
      for (const workspace of workspaces) {
        const result = (await deps.run("library.bibFile.sync", { workspaceId: workspace.id }, true).catch((e) => {
          console.warn(`Bib sync (${workspace.root}):`, e);
          return null;
        })) as { ran?: boolean } | null;
        if (result?.ran) {
          synced++;
          deps.changed();
        }
      }
    } catch (e) {
      // The hosts did not answer (one is restarting): the next run asks again.
      console.warn("Bib sync:", e);
    }
    return synced;
  };
  /** One run at a time: asked during one, it is that run. */
  const tick = (): Promise<number> => {
    running ??= run().finally(() => {
      running = undefined;
    });
    return running;
  };

  const focused = () => {
    // As the timer did: not within five seconds of the last run. The scheduler runs it now
    // (not while it runs, nor while the person paused the plugin).
    if (Date.now() - lastRun >= 5_000) void deps.runJobNow().catch(() => tick());
  };
  app.on("browser-window-focus", focused);
  return {
    /** The `sync` job's run (`library.bibFile.syncAll`). */
    job: async () => ({ synced: await tick() }),
    wake: tick,
    /** Ends the focus listener; a sync in flight finishes. */
    stop() {
      app.off("browser-window-focus", focused);
    },
  };
}

const plugin: MainPlugin = {
  id: ID,
  async activate(context) {
    // The auto-export watcher lives in each host's org.key.bibtex instance: a starting host makes it
    // first thing, and running ones now (the cheap list of targets is the instance's first command).
    const offPrelude = context.hostPrelude(() => ({ command: "store_autoexport_targets", args: {} }));
    void context.broadcast("store_autoexport_targets", {}).catch(() => undefined);
    const reply = async (action: string, params: Record<string, unknown>, background: boolean) =>
      unwrapActionReply(await context.catalogue.replyAs({ kind: "plugin", pluginId: ID }, action, params, { background }));
    const sync = startBibSync({
      run: reply,
      workspaces: () => context.workspaceFolders(),
      changed: () => context.events.emit("library-changed"),
      runJobNow: () => reply("scheduler.job.run", { job: "sync" }, true),
    });
    const off = context.actions({ "library.bibFile.syncAll": () => sync.job() });
    return {
      async stop() {
        sync.stop();
        off();
        offPrelude();
      },
    };
  },
};
export default plugin;
