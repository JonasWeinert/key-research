// Plugin data's lifecycle in main (plugins.md §2.8, K2), driven by the kernel:
// - Every workspace holds each enabled plugin's data declaration. A host gets them all ahead of
//   any other request when it starts (its prelude), and the running hosts get a plugin's when
//   the kernel enables it. Each runs `plugin.data.declare` as that plugin.
// - The app-wide ledger in the kernel says when jobs are due (the kernel's own plugin data
//   upgrade and sweep, and plugins' manifest jobs); this runs each in every running workspace,
//   as main for the kernel's and as the plugin for a plugin's, then reports it done.
import type { HostRequest } from "../rust-bridge";
import type { ActionCatalogueService } from "../actions";
import type { Caller } from "../../shared/kernel";
import type { DueJob, KernelClient, PluginDataDeclaration } from "./client";

const KERNEL = "org.key.kernel";
/** How often main asks the ledger for due jobs: a minute, or test mode's cadence
 *  (`KEY_SCHEDULER_TEST_CADENCE_MS`, which the kernel takes only in test mode too). */
export function jobPollMs(env: NodeJS.ProcessEnv = process.env): number {
  const cadence = Number(env.KEY_SCHEDULER_TEST_CADENCE_MS);
  return env.KEY_TEST_MODE === "1" && Number.isFinite(cadence) && cadence > 0 ? Math.max(100, Math.min(cadence, 60_000)) : 60_000;
}

export interface PluginDataDeps {
  kernel(): KernelClient;
  actions(): ActionCatalogueService | undefined;
  /** Workspaces whose host is running now. */
  running(): string[];
}

export class PluginDataLifecycle {
  private declarations: PluginDataDeclaration[] = [];
  private timer?: ReturnType<typeof setInterval>;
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
    await Promise.all(this.deps.running().map((workspaceId) =>
      actions.runAs({ kind: "plugin", pluginId: declaration.plugin }, "plugin.data.declare", { workspaceId, data: declaration.data }, { background: true }).catch(() => undefined)));
  }

  /** Runs the jobs that are due now. */
  async runJobs(): Promise<number> {
    const actions = this.deps.actions();
    if (!actions) return 0;
    const jobs: DueJob[] = await this.deps.kernel().dueJobs().catch(() => []);
    for (const job of jobs) {
      const caller: Caller = job.plugin === KERNEL ? { kind: "main" } : { kind: "plugin", pluginId: job.plugin };
      let ok = true;
      for (const workspaceId of this.deps.running()) {
        await actions.runAs(caller, job.action, { workspaceId }, { background: true, priority: "idle" }).catch(() => { ok = false; });
      }
      await this.deps.kernel().jobDone(job.plugin, job.job, ok).catch(() => undefined);
    }
    return jobs.length;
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
    this.timer ??= setInterval(() => void this.runJobs(), jobPollMs());
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }
}
