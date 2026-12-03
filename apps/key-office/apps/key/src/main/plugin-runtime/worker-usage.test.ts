import { describe, expect, it } from "vitest";
import type { SchedulerActivity } from "../../shared/scheduler";
import { listActivity } from "../scheduler-activity";
import { rendererUsage, withWorkerRows } from "./worker-usage";

const renderer = (id: number, plugins: string[], pid?: number) =>
  ({ id, tier: "development", solo: false, plugins: new Set(plugins), process: { label: `development-${id}`, pid: () => pid } }) as never;
const activity = (rows: Partial<SchedulerActivity["rows"][number]>[]): SchedulerActivity =>
  ({ now: 0, signals: {} as never, borrowing: false, pressure: "none", summary: "", slots: 1, backgroundLimit: 1, rows: rows as never }) as SchedulerActivity;

describe("JS workers in the activity monitor", () => {
  it("measures each renderer from the process metrics", () => {
    const usage = rendererUsage([renderer(1, ["a", "b"], 42), renderer(2, [], undefined)], [{ pid: 42, memory: { workingSetSize: 81920 }, cpu: { percentCPUUsage: 3 } }]);
    expect(usage[0]).toEqual({ renderer: 1, tier: "development", label: "development-1", pid: 42, memoryBytes: 81920 * 1024, cpuPercent: 3, plugins: ["a", "b"] });
    expect(usage[1]).toMatchObject({ memoryBytes: 0, plugins: [] });
  });
  it("puts each worker's even share on its row and adds the renderer's total", () => {
    const usage = [{ renderer: 1, tier: "development", label: "development-1", pid: 42, memoryBytes: 80 * 1024 * 1024, cpuPercent: 2, plugins: ["a", "b"] }];
    const out = withWorkerRows(activity([{ plugin: "a", name: "A", memoryBytes: 0, peakMemoryBytes: 0, cpuMsMinute: 0 }]), usage, (id) => id.toUpperCase());
    const a = out.rows.find((r) => r.plugin === "a")!;
    const b = out.rows.find((r) => r.plugin === "b")!;
    const total = out.rows.find((r) => r.plugin === "renderer:1")!;
    expect(a.memoryBytes).toBe(40 * 1024 * 1024);
    expect(a.worker).toEqual({ renderer: "development-1", estimated: true });
    expect(b.name).toBe("B");
    expect(total).toMatchObject({ memoryBytes: 80 * 1024 * 1024, layer: "kernel", renderer: { workers: 2, tier: "development", pid: 42 } });
  });
  it("the transport adds them to the ledger's answer and refuses to control a renderer", async () => {
    const run = async () => activity([]);
    const hosts = await listActivity({ run, workers: () => [{ renderer: 3, tier: "sideloaded", label: "sideloaded-3", memoryBytes: 1024, cpuPercent: 0, plugins: ["x"] }] });
    expect(hosts[0].activity.rows.map((r) => r.plugin)).toEqual(["x", "renderer:3"]);
    const { control } = await import("../scheduler-activity");
    await expect(control({ run }, { kind: "pause", plugin: "renderer:3" })).rejects.toThrow(/not controlled/);
  });
});
