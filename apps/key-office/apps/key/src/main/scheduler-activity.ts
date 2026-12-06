// The activity monitor's transport (Settings › Plugins › Activity). The kernel's ledger
// (key-kernel-host, crates/key-kernel/src/ledger.rs) is the only one: workspace hosts take their
// background slots from it and report their usage to it (main/scheduler-bridge.ts), so the
// monitor reads it alone, through the typed `scheduler.*` catalogue actions main routes to the
// kernel. A pause, a limit or a resident grant applies to the plugin everywhere.
import type { IpcMain } from "electron";
import type { InstallAnswer, SchedulerActivity, SchedulerControl, UninstallData, UninstallResult } from "../shared/scheduler";
import { withWorkerRows, type RendererUsage } from "./plugin-runtime/worker-usage";

export interface SchedulerActivityDeps {
  /** The catalogue's action runner (the same path every caller takes). */
  run(name: string, params: Record<string, unknown>): Promise<unknown>;
  /** Sandboxed JS plugins' hidden renderers, measured by main (none while no JS plugin runs). */
  workers?(): RendererUsage[];
  /** A plugin's name, for a worker the ledger has no row for. */
  pluginName?(id: string): string;
}

const CONTROLS: Record<SchedulerControl["kind"], string> = {
  pause: "scheduler.plugin.pause",
  resume: "scheduler.plugin.resume",
  unload: "scheduler.plugin.unload",
  limits: "scheduler.limits.set",
  resident: "scheduler.resident.set",
};

/** The kernel's activity. */
export async function listActivity(deps: SchedulerActivityDeps): Promise<SchedulerActivity> {
  const activity = (await deps.run("scheduler.activity.list", {})) as SchedulerActivity;
  const workers = deps.workers?.() ?? [];
  return workers.length ? withWorkerRows(activity, workers, deps.pluginName ?? ((id) => id)) : activity;
}

/** One control, applied in the kernel's ledger; answers the new activity. */
export async function control(deps: SchedulerActivityDeps, request: SchedulerControl): Promise<SchedulerActivity> {
  const name = CONTROLS[request.kind];
  if (!name || typeof request.plugin !== "string") throw Error("Unknown scheduler control");
  if (request.plugin.startsWith("renderer:")) throw Error("A plugin renderer is not controlled on its own: pause or unload its plugins");
  const { kind: _kind, ...params } = request;
  await deps.run(name, params);
  return listActivity(deps);
}

const UNINSTALL_DATA: readonly UninstallData[] = ["keep", "exportThenDelete", "delete"];
/** `plugin.uninstall` through the catalogue: the kernel decides and does it, main runs the data
 *  step in every workspace (main/actions.ts). */
export async function uninstall(deps: SchedulerActivityDeps, plugin: unknown, data: unknown): Promise<UninstallResult> {
  if (typeof plugin !== "string" || !plugin || !UNINSTALL_DATA.includes(data as UninstallData)) throw Error("Name a plugin and what happens to its data");
  const { plugin: id, name, turnedOff, workspaces } = (await deps.run("plugin.uninstall", { plugin, data })) as UninstallResult;
  return { plugin: id, name, turnedOff, ...(workspaces ? { workspaces } : {}) };
}

/** `plugin.install` through the catalogue (M2's sideloading): the kernel checks the package
 *  folder the person chose and, unless `dryRun`, copies it into Key turned off. The dry run is
 *  what the install sheet lists. */
export async function install(deps: SchedulerActivityDeps, path: unknown, dryRun: unknown): Promise<InstallAnswer> {
  if (typeof path !== "string" || !path.startsWith("/")) throw Error("Choose the plugin's package folder");
  return (await deps.run("plugin.install", { path, dryRun: dryRun === true })) as InstallAnswer;
}

export function registerSchedulerActivity(ipc: Pick<IpcMain, "handle">, guard: (sender: number) => void, deps: SchedulerActivityDeps) {
  ipc.handle("key:scheduler-activity", (event) => { guard(event.sender.id); return listActivity(deps); });
  ipc.handle("key:scheduler-control", (event, request: SchedulerControl) => { guard(event.sender.id); return control(deps, request); });
  ipc.handle("key:plugin-uninstall", (event, plugin: unknown, data: unknown) => { guard(event.sender.id); return uninstall(deps, plugin, data); });
  ipc.handle("key:plugin-install", (event, path: unknown, dryRun: unknown) => { guard(event.sender.id); return install(deps, path, dryRun); });
}
