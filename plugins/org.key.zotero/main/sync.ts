// Zotero sync through the Key Sync plugin: asks each workspace set up to sync (the "Zotero"
// workspace or any other) to sync while Key runs and when a window gets focus. The host plans,
// merges and paces the sync (key-zotero `plugin::sync` and `next_delay`: steady while Zotero
// answers, backing off while it is not running or the plugin is missing). When: the scheduler's
// `sync` job runs `library.zotero.pluginSyncAll` (no grace, as the timer was) and answers the
// hosts' pace as its next run (`nextRunInMs`); four seconds after start and when a window gets
// focus the plugin asks the scheduler to run it now (`scheduler.job.run`). Also finds and
// installs the plugin file Key carries. Started and stopped with org.key.zotero (main/plugin.ts).
import { app, type IpcMain } from "electron";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { installPlugin, installStatus, openZotero, restartZotero, settleInstall } from "./install";

/** Until the host has said when to ask again. */
const FIRST = 15_000;
/** Without a Zotero workspace (no host to ask) the timer looks rarely; setting one up wakes it. */
const IDLE = 5 * 60_000;
/** A workspace whose host has retired (no window shows it, nothing used it) is asked at most this
 *  often by the timer, so background sync does not start its host again every few seconds; a
 *  window's focus or a wake still asks at once. Its host retires again after its idle minute. */
export const RESTING = 5 * 60_000;

type Workspace = { id: string; root: string; running?: boolean };

/** A conflict as key-zotero's report lists it. */
export interface ZoteroConflict { title: string; what: string; detail: string; key?: string; name?: string }
/** A conflict for kernel.sync.conflicts: a value changed on both sides can be settled either
 *  way (`zotero`, `key`); the others can only be dismissed. */
export function conflictForKernel(c: ZoteroConflict) {
  const settle = !!(c.key && c.name);
  return {
    id: settle ? `${c.key}/${c.name}` : `${c.title}/${c.what}/${c.detail}`.slice(0, 300),
    title: c.title,
    what: c.what,
    detail: c.detail,
    choices: settle ? ["zotero", "key"] : [],
    data: settle ? { key: c.key, name: c.name } : {},
  };
}
/** kernel.sync.conflicts for Zotero: what a run found, and the person's choices to apply. */
export interface ZoteroConflictSeam {
  report(workspaceId: string, conflicts: ReturnType<typeof conflictForKernel>[]): Promise<unknown>;
  take(workspaceId: string): Promise<{ id: string; choice: string; data: Record<string, unknown> }[]>;
}
export interface ZoteroSyncDeps {
  /** Runs one of the plugin's actions in a workspace, as the plugin (the kernel decides). */
  run: (action: string, params: Record<string, unknown>, background: boolean) => Promise<unknown>;
  /** The workspaces that may sync with Zotero (never created here). */
  workspaces: () => Promise<Workspace[]>;
  changed: () => void;
  /** A sync with Zotero starts (true) or ends (false). */
  syncing?: (running: boolean) => void;
  /** Throws unless the IPC sender is a Key window. */
  check: (sender: number) => void;
  ipc: Pick<IpcMain, "handle" | "removeHandler">;
  /** Asks the scheduler to run the `sync` job now. */
  runJobNow: () => Promise<unknown>;
  /** kernel.sync.conflicts (absent while the kernel is not there). */
  conflicts?: ZoteroConflictSeam;
}

/** The bundled Key Sync plugin (.xpi), built on demand in development. */
export function zoteroPluginFile(): string | null {
  if (app.isPackaged) {
    const file = join(process.resourcesPath, "zotero/key-sync.xpi");
    return existsSync(file) ? file : null;
  }
  const root = resolve(app.getAppPath(), "../../../../integrations/zotero-key-sync");
  const file = join(root, "dist/key-sync.xpi");
  if (!existsSync(file) && existsSync(join(root, "build.mjs"))) {
    try {
      execFileSync(process.execPath, [join(root, "build.mjs")], { env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, stdio: "ignore" });
    } catch (e) {
      console.warn("Could not build the Key Sync plugin:", e);
    }
  }
  return existsSync(file) ? file : null;
}

export function startZoteroPluginSync(deps: ZoteroSyncDeps) {
  /** When the job should run next (the hosts' pace), answered to the scheduler. */
  let delay = FIRST;
  let timer: NodeJS.Timeout | undefined;
  let running = false;
  let synced = 0;
  /** The run going on now: a wake during it runs again after it (a workspace just set up
   * is not left to the next timer). */
  let current: Promise<void> | undefined;
  let lastRun = 0;
  /** When the timer last asked each workspace (for the resting pace). */
  const asked = new Map<string, number>();

  const tick = (force = false): Promise<void> => {
    if (running) return current ?? Promise.resolve();
    current = run(force);
    return current;
  };
  const run = async (force: boolean) => {
    running = true;
    lastRun = Date.now();
    synced = 0;
    try {
      // Only workspaces that synced once (their host keeps zotero-sync.sqlite) are asked.
      const workspaces = (await deps.workspaces()).filter((w) => existsSync(join(w.root, ".key", "zotero-sync.sqlite")));
      if (!workspaces.length) {
        delay = IDLE;
        return;
      }
      let next = IDLE;
      deps.syncing?.(true);
      try {
        for (const workspace of workspaces) {
          // A resting host (not running) is not woken by the timer before its resting pace.
          const since = Date.now() - (asked.get(workspace.id) ?? 0);
          if (!force && workspace.running === false && since < RESTING) {
            next = Math.min(next, RESTING - since);
            continue;
          }
          asked.set(workspace.id, Date.now());
          // Conflicts the person settled since: applied by this run.
          const settled = (await deps.conflicts?.take(workspace.id).catch(() => [])) ?? [];
          const choices = settled.flatMap((s) => (typeof s.data?.key === "string" && typeof s.data?.name === "string" ? [{ key: s.data.key, name: s.data.name, choice: s.choice }] : []));
          if (choices.length) await deps.run("library.zotero.resolveConflicts", { workspaceId: workspace.id, choices }, false).catch((e) => console.warn("Zotero conflicts:", e));
          const result = (await deps.run("library.zotero.pluginSync", { workspaceId: workspace.id, force: force || choices.length > 0, schedule: true }, !force).catch((e) => {
            console.warn(`Zotero sync (${workspace.root}):`, e);
            return { nextMs: FIRST };
          })) as { ran?: boolean; nextMs?: number; report?: { conflicts?: ZoteroConflict[] } } | null;
          const found = result?.report?.conflicts ?? [];
          if (found.length) await deps.conflicts?.report(workspace.id, found.map(conflictForKernel)).catch(() => undefined);
          if (result?.ran) {
            synced++;
            deps.changed();
          }
          // The soonest any workspace wants to be asked again.
          if (typeof result?.nextMs === "number" && result.nextMs > 0) next = Math.min(next, result.nextMs);
        }
      } finally {
        deps.syncing?.(false);
      }
      delay = next;
    } catch (e) {
      // The host itself did not answer (it is restarting): try again at the usual pace.
      console.warn("Zotero sync:", e);
      delay = FIRST;
    } finally {
      running = false;
    }
  };
  const wake = async () => {
    if (running) await current;
    await tick(true);
  };

  /** Asks the scheduler for a run now; without the scheduler (the kernel is restarting) it runs here. */
  const askNow = () => void deps.runJobNow().catch(() => tick());
  const focused = () => {
    if (Date.now() - lastRun < 5_000) return;
    askNow();
  };
  app.on("browser-window-focus", focused);
  /** The plugin's controls (Settings, the Zotero sheet), for the legacy IPC and ui.zotero.plugin. */
  const plugin = async (action: unknown) => {
    if (action === "wake") {
      await wake();
      return null;
    }
    const file = zoteroPluginFile();
    if (action === "status") return { file, install: settleInstall(file) };
    if (action === "install" || action === "restart" || action === "open") {
      try {
        const install = action === "install" ? installPlugin(file) : action === "restart" ? await restartZotero(file) : await openZotero(file);
        return { file, install };
      } catch (e) {
        return { file, install: installStatus(file), error: e instanceof Error ? e.message : String(e) };
      }
    }
    return { file };
  };
  deps.ipc.handle("key:zotero-plugin", async (event, action: unknown) => {
    deps.check(event.sender.id);
    return plugin(action);
  });
  // The first run comes four seconds after start, as the timer's did.
  timer = setTimeout(askNow, 4_000);
  /** The `sync` job's run (`library.zotero.pluginSyncAll`): its workspaces synced, and when to run next. */
  const job = async () => {
    await tick();
    return { synced, nextRunInMs: delay };
  };
  /** Ends the first-run timer and the handlers; a run in flight finishes. */
  const stop = () => {
    clearTimeout(timer);
    app.off("browser-window-focus", focused);
    deps.ipc.removeHandler("key:zotero-plugin");
  };
  return { job, wake, plugin, stop };
}
