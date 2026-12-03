// What sandboxed JS plugins cost, for the activity monitor (plugins.md §2.10): each hidden
// renderer's memory and CPU from Electron's process metrics, and each of its workers' share as
// an estimate (workers share one process, so the renderer's total is split evenly among them).
// The kernel's ledger keeps the calls, wake-ups and state; this adds what only main can measure.
import type { ActivityRow, SchedulerActivity } from "../../shared/scheduler";
import type { Renderer } from "./pool";

/** One renderer's measured use. */
export interface RendererUsage {
  renderer: number;
  tier: string;
  label: string;
  pid?: number;
  memoryBytes: number;
  /** Percent of one core since the last sample. */
  cpuPercent: number;
  plugins: string[];
}

/** Electron's `app.getAppMetrics()` entry, as far as it is read here (memory in KB). */
export interface ProcessMetric { pid: number; memory?: { workingSetSize?: number }; cpu?: { percentCPUUsage?: number } }

export function rendererUsage(renderers: readonly Renderer[], metrics: readonly ProcessMetric[]): RendererUsage[] {
  return renderers.map((r) => {
    const pid = r.process.pid();
    const metric = pid === undefined ? undefined : metrics.find((m) => m.pid === pid);
    return {
      renderer: r.id, tier: r.tier, label: r.process.label, ...(pid === undefined ? {} : { pid }),
      memoryBytes: Math.round((metric?.memory?.workingSetSize ?? 0) * 1024),
      cpuPercent: metric?.cpu?.percentCPUUsage ?? 0,
      plugins: [...r.plugins],
    };
  });
}

const blank = (plugin: string, name: string): ActivityRow => ({
  plugin, name, layer: "user", state: "active", pausedBy: null, lastActivation: null, lastUsed: 0, share: 0,
  cpuMsMinute: 0, cpuMsHour: 0, cpuMsTotal: 0, wallMsTotal: 0, memoryBytes: 0, peakMemoryBytes: 0, netBytes: 0, netBytesHour: 0,
  tokens: 0, tokensHour: 0, wakeups: 0, wakeupsHour: 0, residentMs: 0, calls: 0, errors: 0, overruns: 0, queued: 0, running: 0, views: 0,
  residentRequested: null, residentGrant: null, limits: { callMs: 30_000, memoryMb: 0 }, defaultLimits: { callMs: 30_000, memoryMb: 0 }, sandboxed: true,
  jobs: [], overBudget: null,
});

/** The ledger's activity with JS workers measured: each worker's estimate on its plugin's row,
 *  and one row per renderer with its total. */
export function withWorkerRows(activity: SchedulerActivity, usage: readonly RendererUsage[], name: (pluginId: string) => string): SchedulerActivity {
  const rows = activity.rows.map((row) => ({ ...row }));
  for (const r of usage) {
    if (!r.plugins.length && !r.memoryBytes) continue;
    const share = r.plugins.length ? Math.round(r.memoryBytes / r.plugins.length) : 0;
    const cpuShare = r.plugins.length ? (r.cpuPercent / r.plugins.length) * 600 : 0;
    for (const plugin of r.plugins) {
      let row = rows.find((x) => x.plugin === plugin);
      if (!row) rows.push((row = blank(plugin, name(plugin))));
      row.memoryBytes = Math.max(row.memoryBytes, share);
      row.peakMemoryBytes = Math.max(row.peakMemoryBytes, row.memoryBytes);
      if (!row.cpuMsMinute) row.cpuMsMinute = Math.round(cpuShare);
      row.worker = { renderer: r.label, estimated: true };
    }
    const total = blank(`renderer:${r.renderer}`, `JS plugin renderer ${r.renderer} (${r.tier})`);
    rows.push({
      ...total, layer: "kernel", state: r.plugins.length ? "active" : "idle",
      memoryBytes: r.memoryBytes, peakMemoryBytes: r.memoryBytes, cpuMsMinute: Math.round(r.cpuPercent * 600),
      renderer: { workers: r.plugins.length, tier: r.tier, ...(r.pid === undefined ? {} : { pid: r.pid }) },
    });
  }
  return { ...activity, rows };
}
