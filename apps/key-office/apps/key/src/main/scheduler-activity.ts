// The activity monitor's transport (Settings › Plugins › Activity). The scheduler's ledger
// lives in each running workspace host (crates/key-scheduler) until key-kernel-host takes it
// over; this asks every running host through the typed `scheduler.*` catalogue actions and
// never starts one. A pause, a limit or a resident grant applies to the plugin in every host.
import type { IpcMain } from "electron";
import type { SchedulerActivity, SchedulerControl, SchedulerHostActivity } from "../shared/scheduler";

export interface SchedulerActivityDeps {
  /** Workspaces whose host runs now. */
  running(): Promise<string[]>;
  /** The catalogue's action runner (the same path every caller takes). */
  run(name: string, params: Record<string, unknown>): Promise<unknown>;
}

const CONTROLS: Record<SchedulerControl["kind"], string> = {
  pause: "scheduler.plugin.pause",
  resume: "scheduler.plugin.resume",
  unload: "scheduler.plugin.unload",
  limits: "scheduler.limits.set",
  resident: "scheduler.resident.set",
};

/** Every running host's activity, in workspace order. */
export async function listActivity(deps: SchedulerActivityDeps): Promise<SchedulerHostActivity[]> {
  const ids = await deps.running();
  const answers = await Promise.all(ids.map((workspaceId) => deps.run("scheduler.activity.list", { workspaceId }).then((activity) => ({ workspaceId, activity: activity as SchedulerActivity }), () => undefined)));
  return answers.filter((a): a is SchedulerHostActivity => !!a);
}

/** One control, applied in every running host; answers the new activity. */
export async function control(deps: SchedulerActivityDeps, request: SchedulerControl): Promise<SchedulerHostActivity[]> {
  const name = CONTROLS[request.kind];
  if (!name || typeof request.plugin !== "string") throw Error("Unknown scheduler control");
  const { kind: _kind, ...params } = request;
  const ids = await deps.running();
  // A refusal (a limit below the defaults, a slot never asked for) is the same in every host.
  await Promise.all(ids.map((workspaceId) => deps.run(name, { ...params, workspaceId })));
  return listActivity(deps);
}

export function registerSchedulerActivity(ipc: Pick<IpcMain, "handle">, guard: (sender: number) => void, deps: SchedulerActivityDeps) {
  ipc.handle("key:scheduler-activity", (event) => { guard(event.sender.id); return listActivity(deps); });
  ipc.handle("key:scheduler-control", (event, request: SchedulerControl) => { guard(event.sender.id); return control(deps, request); });
}
