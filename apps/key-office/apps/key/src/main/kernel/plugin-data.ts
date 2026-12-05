// Plugin data's lifecycle in main (plugins.md §2.8, K2), driven by the kernel:
// - Every workspace holds each enabled plugin's data declaration. A host gets them all ahead of
//   any other request when it starts (its prelude), and the running hosts get a plugin's when
//   the kernel enables it. Each runs `plugin.data.declare` as that plugin.
// - The app-wide ledger in the kernel says when jobs are due (the kernel's own plugin data
//   upgrade and sweep, and plugins' manifest jobs); this runs each in every running workspace,
//   as main for the kernel's and as the plugin for a plugin's, then reports it done. A job's
//   action may answer `{ nextRunInMs }` to set its own pace (the soonest across workspaces).
//   A job with app scope runs once (no workspace), beside the rest. A plugin's request to run a
//   job now (`scheduler.job.run`) reaches main as `scheduler.jobs.wake` and runs at once (`wake`).
//   Main asks again when the ledger says the next job is due (so jobs that run more often than
//   once a minute keep their cadence), and at least every minute (signals change).
import type { HostRequest } from "../rust-bridge";
import type { ActionCatalogueService } from "../actions";
import type { Caller } from "../../shared/kernel";
import type { DueJob, KernelClient, PluginDataDeclaration } from "./client";

const KERNEL = "org.key.kernel";
/** The longest main waits before asking the ledger for due jobs again: a minute, or test
 *  mode's cadence (`KEY_SCHEDULER_TEST_CADENCE_MS`, which the kernel takes only in test mode too). */
export function jobPollMs(env: NodeJS.ProcessEnv = process.env): number {
  const cadence = Number(env.KEY_SCHEDULER_TEST_CADENCE_MS);
  return env.KEY_TEST_MODE === "1" && Number.isFinite(cadence) && cadence > 0 ? Math.max(100, Math.min(cadence, 60_000)) : 60_000;
}

/** How long to wait before asking again: until the ledger's next job, between a second and `poll`. */
export function nextPollMs(nextInMs: number | null, poll: number): number {
  return nextInMs === null ? poll : Math.max(Math.min(1_000, poll), Math.min(nextInMs, poll));
}

/** A job action's own pace, when its answer names one. */
function askedPace(result: unknown): number | undefined {
  const value = (result as { nextRunInMs?: unknown } | null | undefined)?.nextRunInMs;
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

export interface PluginDataDeps {
  kernel(): KernelClient;
  actions(): ActionCatalogueService | undefined;
  /** Workspaces whose host is running now. */
  running(): string[];
  /** Upgrades through the plugins' runtimes (plugin-runtime/upgrades.ts): after a plugin declares
   *  its data, and with the kernel's idle job `plugin.data.upgrade.step`. */
  upgrades?: { forget(pluginId?: string): void; run(pluginId: string, workspaceId: string): Promise<unknown> };
}

const UPGRADE_JOB = "plugin.data.upgrade.step";

export class PluginDataLifecycle {
  private declarations: PluginDataDeclaration[] = [];
  private timer?: ReturnType<typeof setTimeout>;
  private polling = false;
  private busy?: Promise<number>;
  private again = false;
  /** How long after the last ask the ledger said the next job is due (null: none can run). */
  private nextInMs: number | null = null;
  constructor(private readonly deps: PluginDataDeps) {}

  /** Reads the enabled plugins' declarations from the kernel again. */
  async refresh(): Promise<void> {
    this.declarations = await this.deps.kernel().dataDeclarations();
  }

  /** What a starting host runs first: each declaration, stamped as its plugin. */
  preludeRequests(): HostRequest[] {
    return this.declarations.map((d) => ({ command: "actions_run", args: { action: "plugin.data.declare", params: { workspaceId: "self", data: d.data }, $plugin: d.plugin } }));
  }

  /** The kernel's `plugin.stateChanged`: an enabled plugin declares its data in every running workspace. */
  async stateChanged(event: { id: string; state: string }): Promise<void> {
    await this.refresh().catch(() => undefined);
    if (event.state !== "enabled") return;
    const declaration = this.declarations.find((d) => d.plugin === event.id);
    const actions = this.deps.actions();
    if (!declaration || !actions) return;
    this.deps.upgrades?.forget(declaration.plugin);
    await Promise.all(this.deps.running().map(async (workspaceId) => {
      await actions.runAs({ kind: "plugin", pluginId: declaration.plugin }, "plugin.data.declare", { workspaceId, data: declaration.data }, { background: true }).catch(() => undefined);
      if (Number(declaration.data.version) > 1) await this.deps.upgrades?.run(declaration.plugin, workspaceId).catch(() => undefined);
    }));
  }

  /** Every declared plugin's old values through its runtime, in each running workspace. */
  private async upgradeAll(): Promise<void> {
    const upgrades = this.deps.upgrades;
    if (!upgrades) return;
    for (const workspaceId of this.deps.running())
      for (const d of this.declarations) if (Number(d.data.version) > 1) await upgrades.run(d.plugin, workspaceId).catch(() => undefined);
  }

  /** Runs the jobs that are due now. */
  async runJobs(): Promise<number> {
    const actions = this.deps.actions();
    if (!actions) return 0;
    const { jobs, nextInMs } = await this.deps.kernel().jobsDue().catch(() => ({ jobs: [] as DueJob[], nextInMs: null }));
    this.nextInMs = nextInMs;
    const callerOf = (job: DueJob): Caller => (job.plugin === KERNEL ? { kind: "main" } : { kind: "plugin", pluginId: job.plugin });
    // An app job (a sync that looks after every workspace itself) runs once, beside the others:
    // a long sync holds up no other job. When it is done the ledger is asked again.
    for (const job of jobs.filter((j) => j.scope === "app")) {
      void actions.runAs(callerOf(job), job.action, {}, { background: true, priority: "idle" }).then(
        (result) => [true, askedPace(result)] as const,
        () => [false, undefined] as const,
      ).then(([ok, pace]) => this.deps.kernel().jobDone(job.plugin, job.job, ok, pace).catch(() => undefined)).finally(() => this.wake());
    }
    for (const job of jobs.filter((j) => j.scope !== "app")) {
      // The kernel's upgrade job: first through the plugins' own runtimes (their upgrade functions).
      if (job.plugin === KERNEL && job.action === UPGRADE_JOB) await this.upgradeAll();
      const caller = callerOf(job);
      let ok = true;
      let pace: number | undefined;
      for (const workspaceId of this.deps.running()) {
        const result = await actions.runAs(caller, job.action, { workspaceId }, { background: true, priority: "idle" }).catch(() => { ok = false; return undefined; });
        const asked = askedPace(result);
        if (asked !== undefined) pace = pace === undefined ? asked : Math.min(pace, asked);
      }
      await this.deps.kernel().jobDone(job.plugin, job.job, ok, pace).catch(() => undefined);
    }
    // The jobs that ran are counted from now: ask again shortly to learn their next run.
    if (jobs.length) this.nextInMs = 0;
    return jobs.length;
  }

  /** Asks the ledger for due jobs now (a plugin asked to run one, or an app job ended); once
   *  more after the round in progress, if one is. */
  wake(): void {
    if (!this.polling) return;
    if (this.busy) {
      this.again = true;
      return;
    }
    if (this.timer) clearTimeout(this.timer);
    this.cycle();
  }

  private cycle(): void {
    this.busy = this.runJobs().catch(() => 0).finally(() => {
      this.busy = undefined;
      if (this.again) {
        this.again = false;
        this.cycle();
      } else this.schedule(this.nextPoll());
    });
  }

  /** When the poll asks the ledger next, in ms (the last answer, bounded by `jobPollMs`). */
  nextPoll(): number {
    return nextPollMs(this.nextInMs, jobPollMs());
  }

  /** Declares every enabled plugin's data in every running workspace. */
  async declareAll(): Promise<void> {
    const actions = this.deps.actions();
    if (!actions) return;
    await Promise.all(this.deps.running().flatMap((workspaceId) => this.declarations.map((d) =>
      actions.runAs({ kind: "plugin", pluginId: d.plugin }, "plugin.data.declare", { workspaceId, data: d.data }, { background: true }).catch(() => undefined))));
  }

  start(): void {
    // Hosts that started before the declarations arrived get them now.
    void this.refresh().then(() => this.declareAll(), () => undefined);
    if (this.polling) return;
    this.polling = true;
    // The first ask comes soon: the ledger then says when the next job is due.
    this.schedule(Math.min(1_000, jobPollMs()));
  }

  private schedule(wait: number): void {
    if (!this.polling) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.cycle(), wait);
    this.timer.unref?.();
  }

  stop(): void {
    this.polling = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
  }
}
