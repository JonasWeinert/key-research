// org.key.bibtex in main, started and stopped by the kernel with the plugin (main/app-plugins.ts).
// Linked .bib files (JabRef, BibDesk): a workspace syncs both ways with a BibTeX file by
// reading and rewriting it. This only keeps the timer: every 15 seconds, and when a window
// gets focus, each workspace that has linked a file is asked to sync, through the plugin's typed action. Its host answers at
// once unless a file or the library changed (key-biblio `bibsync`), and does the merge.
import { app } from "electron";
import type { MainPlugin } from "../../../apps/key-office/apps/key/src/main/app-plugins";
import { unwrapActionReply } from "../../../apps/key-office/apps/key/src/shared/actions";
import { existsSync } from "node:fs";
import { join } from "node:path";

const EVERY = 15_000;

type Workspace = { id: string; root: string };
export interface BibSyncDeps {
  /** Runs one of the plugin's actions, as the plugin (the kernel decides). */
  run: (action: string, params: Record<string, unknown>, background: boolean) => Promise<unknown>;
  /** Every known workspace (never created here). */
  workspaces: () => Promise<Workspace[]>;
  changed: () => void;
}

export function startBibSync(deps: BibSyncDeps) {
  let running: Promise<void> | undefined;
  let lastRun = 0;

  const run = async () => {
    lastRun = Date.now();
    try {
      // Only workspaces that linked a file once (their host keeps bib-sync.sqlite) are asked.
      const workspaces = (await deps.workspaces()).filter((w) => existsSync(join(w.root, ".key", "bib-sync.sqlite")));
      for (const workspace of workspaces) {
        const result = (await deps.run("library.bibFile.sync", { workspaceId: workspace.id }, true).catch((e) => {
          console.warn(`Bib sync (${workspace.root}):`, e);
          return null;
        })) as { ran?: boolean } | null;
        if (result?.ran) deps.changed();
      }
    } catch (e) {
      // The hosts did not answer (one is restarting): the next tick asks again.
      console.warn("Bib sync:", e);
    }
  };
  const tick = (): Promise<void> => {
    running ??= run().finally(() => {
      running = undefined;
    });
    return running;
  };

  const focused = () => {
    if (Date.now() - lastRun >= 5_000) void tick();
  };
  app.on("browser-window-focus", focused);
  const timer = setInterval(() => void tick(), EVERY);
  return {
    wake: tick,
    /** Ends the timer; a sync in flight finishes. */
    stop() {
      clearInterval(timer);
      app.off("browser-window-focus", focused);
    },
  };
}

const plugin: MainPlugin = {
  id: "org.key.bibtex",
  async activate(context) {
    // The auto-export watcher lives in each host's org.key.bibtex instance: a starting host makes it
    // first thing, and running ones now (the cheap list of targets is the instance's first command).
    const offPrelude = context.hostPrelude(() => ({ command: "store_autoexport_targets", args: {} }));
    void context.broadcast("store_autoexport_targets", {}).catch(() => undefined);
    const sync = startBibSync({
      run: async (action, params, background) => unwrapActionReply(await context.catalogue.replyAs({ kind: "plugin", pluginId: "org.key.bibtex" }, action, params, { background })),
      workspaces: () => context.workspaceFolders(),
      changed: () => context.events.emit("library-changed"),
    });
    return {
      async stop() {
        sync.stop();
        offPrelude();
      },
    };
  },
};
export default plugin;
