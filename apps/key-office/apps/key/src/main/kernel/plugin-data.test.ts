import { describe, expect, it, vi } from "vitest";
import { PluginDataLifecycle, jobPollMs, nextPollMs } from "./plugin-data";
import type { ActionCatalogueService } from "../actions";
import type { KernelClient } from "./client";

function fixture(jobs = [{ plugin: "org.key.kernel", job: "pluginDataSweep", action: "plugin.data.sweep", class: "idle" }]) {
  const kernel = {
    dataDeclarations: vi.fn(async () => [{ plugin: "org.example.replications", data: { version: 1 } }]),
    jobsDue: vi.fn(async (): Promise<{ jobs: typeof jobs; nextInMs: number | null }> => ({ jobs, nextInMs: 15_000 })),
    jobDone: vi.fn(async () => undefined),
  };
  const runAs = vi.fn(async (..._args: unknown[]): Promise<unknown> => ({}));
  const lifecycle = new PluginDataLifecycle({ kernel: () => kernel as unknown as KernelClient, actions: () => ({ runAs }) as unknown as ActionCatalogueService, running: () => ["w1", "w2"] });
  return { kernel, runAs, lifecycle };
}

describe("plugin data lifecycle", () => {
  it("declares each enabled plugin's data in every host, first in a starting one", async () => {
    const { runAs, lifecycle } = fixture();
    expect(lifecycle.preludeRequests()).toEqual([]);
    await lifecycle.refresh();
    expect(lifecycle.preludeRequests()).toEqual([{ command: "actions_run", args: { action: "plugin.data.declare", params: { workspaceId: "self", data: { version: 1 } }, $plugin: "org.example.replications" } }]);
    await lifecycle.stateChanged({ id: "org.example.replications", state: "enabled" });
    expect(runAs).toHaveBeenCalledTimes(2);
    expect(runAs).toHaveBeenCalledWith({ kind: "plugin", pluginId: "org.example.replications" }, "plugin.data.declare", { workspaceId: "w2", data: { version: 1 } }, { background: true });
    await lifecycle.stateChanged({ id: "org.example.replications", state: "disabled" });
    expect(runAs).toHaveBeenCalledTimes(2);
  });
  it("runs the ledger's due jobs in every running workspace and reports them done", async () => {
    const { kernel, runAs, lifecycle } = fixture([
      { plugin: "org.key.kernel", job: "pluginDataSweep", action: "plugin.data.sweep", class: "idle" },
      { plugin: "org.key.feeds", job: "refresh", action: "library.feeds.refresh", class: "idle" },
    ]);
    expect(await lifecycle.runJobs()).toBe(2);
    expect(runAs).toHaveBeenCalledWith({ kind: "main" }, "plugin.data.sweep", { workspaceId: "w1" }, { background: true, priority: "idle" });
    expect(runAs).toHaveBeenCalledWith({ kind: "plugin", pluginId: "org.key.feeds" }, "library.feeds.refresh", { workspaceId: "w2" }, { background: true, priority: "idle" });
    expect(kernel.jobDone).toHaveBeenCalledWith("org.key.kernel", "pluginDataSweep", true, undefined);
    runAs.mockRejectedValueOnce(new Error("host down"));
    await lifecycle.runJobs();
    expect(kernel.jobDone).toHaveBeenLastCalledWith("org.key.feeds", "refresh", true, undefined);
    expect(kernel.jobDone).toHaveBeenCalledWith("org.key.kernel", "pluginDataSweep", false, undefined);
  });
});

describe("app jobs and runs asked for now", () => {
  it("runs an app job once, without a workspace, beside the others, and reports its pace", async () => {
    const jobs: { plugin: string; job: string; action: string; class: string; scope?: "app" | "workspace" }[] = [
      { plugin: "org.key.endnote", job: "sync", action: "library.endnote.syncAll", class: "background", scope: "app" },
      { plugin: "org.key.feeds", job: "poll", action: "feeds.poll", class: "background" },
    ];
    const { kernel, runAs, lifecycle } = fixture(jobs as never);
    let finish!: (value: unknown) => void;
    runAs.mockImplementation(async (_caller: unknown, name: unknown) => (name === "library.endnote.syncAll" ? new Promise((r) => { finish = r; }) : {}));
    expect(await lifecycle.runJobs()).toBe(2);
    expect(runAs).toHaveBeenCalledWith({ kind: "plugin", pluginId: "org.key.endnote" }, "library.endnote.syncAll", {}, { background: true, priority: "idle" });
    expect(runAs.mock.calls.filter((c) => c[1] === "library.endnote.syncAll")).toHaveLength(1);
    // The workspace job ran in both workspaces while the app job still runs.
    expect(runAs.mock.calls.filter((c) => c[1] === "feeds.poll")).toHaveLength(2);
    expect(kernel.jobDone).toHaveBeenCalledWith("org.key.feeds", "poll", true, undefined);
    expect(kernel.jobDone).not.toHaveBeenCalledWith("org.key.endnote", "sync", expect.anything(), expect.anything());
    finish({ synced: 1, nextRunInMs: 45_000 });
    await vi.waitFor(() => expect(kernel.jobDone).toHaveBeenCalledWith("org.key.endnote", "sync", true, 45_000));
  });
  it("asks the ledger at once when woken, and once more after a round in progress", async () => {
    vi.useFakeTimers();
    const { kernel, lifecycle } = fixture([]);
    lifecycle.start();
    // The first ask comes within a second of start.
    await vi.advanceTimersByTimeAsync(1_000);
    expect(kernel.jobsDue).toHaveBeenCalledTimes(1);
    lifecycle.wake();
    await vi.advanceTimersByTimeAsync(0);
    expect(kernel.jobsDue).toHaveBeenCalledTimes(2);
    // Woken twice during a round: one more round after it, not two.
    let release!: () => void;
    kernel.jobsDue.mockImplementationOnce(() => new Promise((r) => { release = () => r({ jobs: [], nextInMs: 15_000 }); }));
    lifecycle.wake();
    lifecycle.wake();
    lifecycle.wake();
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(kernel.jobsDue).toHaveBeenCalledTimes(4);
    lifecycle.stop();
    lifecycle.wake();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(kernel.jobsDue).toHaveBeenCalledTimes(4);
    vi.useRealTimers();
  });
});

describe("the due-jobs poll", () => {
  it("asks again when the ledger says the next job is due, between a second and a minute", async () => {
    expect(nextPollMs(15_000, 60_000)).toBe(15_000);
    expect(nextPollMs(0, 60_000)).toBe(1_000);
    expect(nextPollMs(3_600_000, 60_000)).toBe(60_000);
    expect(nextPollMs(null, 60_000)).toBe(60_000);
    expect(nextPollMs(5, 100)).toBe(100);
    const { kernel, lifecycle } = fixture([]);
    await lifecycle.runJobs();
    expect(lifecycle.nextPoll()).toBe(15_000);
    kernel.jobsDue.mockResolvedValueOnce({ jobs: [], nextInMs: null });
    await lifecycle.runJobs();
    expect(lifecycle.nextPoll()).toBe(60_000);
  });
  it("passes a job's own pace on, the soonest across workspaces", async () => {
    const { kernel, runAs, lifecycle } = fixture([{ plugin: "org.key.bibtex", job: "sync", action: "library.bibFile.sync", class: "background" }]);
    runAs.mockResolvedValueOnce({ nextRunInMs: 9_000 }).mockResolvedValueOnce({ nextRunInMs: 4_000 });
    await lifecycle.runJobs();
    expect(kernel.jobDone).toHaveBeenCalledWith("org.key.bibtex", "sync", true, 4_000);
    expect(lifecycle.nextPoll()).toBe(1_000);
  });
  it("asks every minute, or at test mode's cadence only in test mode", () => {
    expect(jobPollMs({})).toBe(60_000);
    expect(jobPollMs({ KEY_SCHEDULER_TEST_CADENCE_MS: "1500" })).toBe(60_000);
    expect(jobPollMs({ KEY_TEST_MODE: "1", KEY_SCHEDULER_TEST_CADENCE_MS: "1500" })).toBe(1_500);
    expect(jobPollMs({ KEY_TEST_MODE: "1", KEY_SCHEDULER_TEST_CADENCE_MS: "soon" })).toBe(60_000);
    expect(jobPollMs({ KEY_TEST_MODE: "1", KEY_SCHEDULER_TEST_CADENCE_MS: "10" })).toBe(100);
  });
});
