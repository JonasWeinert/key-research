// EndNote sync: EndNote has no API, so a workspace follows a library by re-reading its
// database file. This only keeps the timer: every 30 seconds, and when a window gets focus,
// each workspace that has imported from EndNote is asked to sync. Its host answers at once
// unless sync is on and the library's file changed (key-endnote `sync`), and does the merge.
import { app } from "electron";
import { existsSync } from "node:fs";
import { join } from "node:path";

const EVERY = 30_000;

type Workspace = { id: string; root: string };
export interface EndnoteSyncDeps {
  invoke: (command: string, args: Record<string, unknown>, workspaceId: string) => Promise<unknown>;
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
        const result = (await deps.invoke("store_endnote_sync", { force, $background: !force }, workspace.id).catch((e) => {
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

  app.on("browser-window-focus", () => {
    if (Date.now() - lastRun >= 5_000) void tick();
  });
  setInterval(() => void tick(), EVERY);
  return { wake };
}
