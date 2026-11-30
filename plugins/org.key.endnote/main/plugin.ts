// org.key.endnote in main, started and stopped by the kernel with the plugin (main/app-plugins.ts).
// EndNote sync: EndNote has no API, so a workspace follows a library by re-reading its
// database file. This only keeps the timer: every 30 seconds, and when a window gets focus,
// each workspace that has imported from EndNote is asked to sync, through the plugin's typed action. Its host answers at once
// unless sync is on and the library's file changed (key-endnote `sync`), and does the merge.
import { app } from "electron";
import type { MainPlugin } from "../../../apps/key-office/apps/key/src/main/app-plugins";
import { unwrapActionReply } from "../../../apps/key-office/apps/key/src/shared/actions";
import { existsSync } from "node:fs";
import { join } from "node:path";

const EVERY = 30_000;

type Workspace = { id: string; root: string };
export interface EndnoteSyncDeps {
  /** Runs one of the plugin's actions, as the plugin (the kernel decides). */
  run: (action: string, params: Record<string, unknown>, background: boolean) => Promise<unknown>;
  /** Every known workspace (never created here). */
  workspaces: () => Promise<Workspace[]>;
  changed: () => void;
}

export function startEndnoteSync(deps: EndnoteSyncDeps) {
  let running: Promise<void> | undefined;
  let lastRun = 0;

  const run = async (force: boolean) => {
    lastRun = Date.now();
    try {
      // Only workspaces that imported from EndNote once (their host keeps endnote-sync.sqlite) are asked.
      const workspaces = (await deps.workspaces()).filter((w) => existsSync(join(w.root, ".key", "endnote-sync.sqlite")));
      for (const workspace of workspaces) {
        const result = (await deps.run("library.endnote.sync", { workspaceId: workspace.id, force }, !force).catch((e) => {
          console.warn(`EndNote sync (${workspace.root}):`, e);
          return null;
        })) as { ran?: boolean } | null;
        if (result?.ran) deps.changed();
      }
    } catch (e) {
      // The hosts did not answer (one is restarting): the next tick asks again.
      console.warn("EndNote sync:", e);
    }
  };
  const tick = (force = false): Promise<void> => {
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
    if (Date.now() - lastRun >= 5_000) void tick();
  };
  app.on("browser-window-focus", focused);
  const timer = setInterval(() => void tick(), EVERY);
  return {
    wake,
    /** Ends the timer; a sync in flight finishes. */
    stop() {
      clearInterval(timer);
      app.off("browser-window-focus", focused);
    },
  };
}

const plugin: MainPlugin = {
  id: "org.key.endnote",
  async activate(context) {
    const sync = startEndnoteSync({
      run: async (action, params, background) => unwrapActionReply(await context.catalogue.replyAs({ kind: "plugin", pluginId: "org.key.endnote" }, action, params, { background })),
      workspaces: () => context.workspaceFolders(),
      changed: () => context.events.emit("library-changed"),
    });
    return {
      async stop() {
        sync.stop();
      },
    };
  },
};
export default plugin;
