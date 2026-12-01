import { describe, expect, it, vi } from "vitest";
import { PluginDataLifecycle, jobPollMs } from "./plugin-data";
import type { ActionCatalogueService } from "../actions";
import type { KernelClient } from "./client";

function fixture(jobs = [{ plugin: "org.key.kernel", job: "pluginDataSweep", action: "plugin.data.sweep", class: "idle" }]) {
  const kernel = {
    dataDeclarations: vi.fn(async () => [{ plugin: "org.example.replications", data: { version: 1 } }]),
    dueJobs: vi.fn(async () => jobs),
    jobDone: vi.fn(async () => undefined),
  };
  const runAs = vi.fn(async () => ({}));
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
    expect(kernel.jobDone).toHaveBeenCalledWith("org.key.kernel", "pluginDataSweep", true);
    runAs.mockRejectedValueOnce(new Error("host down"));
    await lifecycle.runJobs();
    expect(kernel.jobDone).toHaveBeenLastCalledWith("org.key.feeds", "refresh", true);
    expect(kernel.jobDone).toHaveBeenCalledWith("org.key.kernel", "pluginDataSweep", false);
  });
});

describe("the due-jobs poll", () => {
  it("asks every minute, or at test mode's cadence only in test mode", () => {
    expect(jobPollMs({})).toBe(60_000);
    expect(jobPollMs({ KEY_SCHEDULER_TEST_CADENCE_MS: "1500" })).toBe(60_000);
    expect(jobPollMs({ KEY_TEST_MODE: "1", KEY_SCHEDULER_TEST_CADENCE_MS: "1500" })).toBe(1_500);
    expect(jobPollMs({ KEY_TEST_MODE: "1", KEY_SCHEDULER_TEST_CADENCE_MS: "soon" })).toBe(60_000);
    expect(jobPollMs({ KEY_TEST_MODE: "1", KEY_SCHEDULER_TEST_CADENCE_MS: "10" })).toBe(100);
  });
});
