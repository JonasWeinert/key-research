// Linked .bib files (JabRef, BibDesk): a workspace syncs both ways with a BibTeX file by
// reading and rewriting it. This only keeps the timer: every 15 seconds, and when a window
// gets focus, each workspace that has linked a file is asked to sync. Its host answers at
// once unless a file or the library changed (key-biblio `bibsync`), and does the merge.
import { app } from "electron";
import { existsSync } from "node:fs";
import { join } from "node:path";

const EVERY = 15_000;

type Workspace = { id: string; root: string };
export interface BibSyncDeps {
  invoke: (command: string, args: Record<string, unknown>, workspaceId: string) => Promise<unknown>;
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
        const result = (await deps.invoke("store_bib_sync", { $background: true }, workspace.id).catch((e) => {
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

  app.on("browser-window-focus", () => {
    if (Date.now() - lastRun >= 5_000) void tick();
  });
  setInterval(() => void tick(), EVERY);
  return { wake: tick };
}
