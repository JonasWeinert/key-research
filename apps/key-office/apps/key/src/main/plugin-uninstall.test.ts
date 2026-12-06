// `plugin.uninstall` (K4): the kernel uninstalls and names the data step; main runs that step in
// every workspace Key knows and reports each, and the Settings IPC takes only the three choices.
import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { ActionCatalogueService, type ActionHosts } from "./actions";
import { install, uninstall } from "./scheduler-activity";
import type { ActionCatalogue } from "../shared/actions";
import type { KernelClient } from "./kernel/client";

const desktop = (): ActionCatalogue => JSON.parse(readFileSync(new URL("../../../../../../crates/key-actions/fixtures/desktop.json", import.meta.url), "utf8"));

it("runs the kernel's uninstall, then its data step in each workspace, reporting failures", async () => {
  const kernelAction = vi.fn(async (name: string, params: Record<string, unknown>) => ({ plugin: params.plugin, name: "Reading Log", turnedOff: [], data: { action: "plugin.data.uninstall", params: { plugin: params.plugin, choice: params.data } } }));
  const fake = {
    decide: vi.fn(async ({ action, params }: { action: string; params: unknown }) => ({ id: 0, action, params, owner: "org.key.kernel", route: action === "plugin.uninstall" ? "kernel" : "desktop", known: true, mutates: true, verdict: "allow" })),
    complete: vi.fn(async () => undefined),
    scheduler: { action: kernelAction },
  } as unknown as KernelClient;
  const transport = vi.fn(async (command: string, args: Record<string, unknown>, workspaceId: string): Promise<unknown> => {
    if (command === "actions_list") return desktop();
    if (workspaceId === "w2") return { ok: false, error: { action: args.action, code: "execution_failed", message: "The store is locked" } };
    return { ok: true, result: { state: "dormant" } };
  });
  const hosts: ActionHosts = { desktop: transport as ActionHosts["desktop"], office: { list: async () => [], run: vi.fn() }, kernel: () => fake, workspaces: async () => ["w1", "w2"] };
  const service = new ActionCatalogueService(hosts);
  const result = await service.run<{ workspaces: { workspaceId: string; ok: boolean; error?: string }[] }>("plugin.uninstall", { plugin: "org.example.log", data: "keep" });
  expect(kernelAction).toHaveBeenCalledWith("plugin.uninstall", { plugin: "org.example.log", data: "keep" }, { kind: "main" });
  const runs = transport.mock.calls.filter(([command]) => command === "actions_run");
  expect(runs.map(([, args, workspaceId]) => [workspaceId, (args as { action: string }).action, (args as { params: unknown }).params])).toEqual([
    ["w1", "plugin.data.uninstall", { plugin: "org.example.log", choice: "keep", workspaceId: "w1" }],
    ["w2", "plugin.data.uninstall", { plugin: "org.example.log", choice: "keep", workspaceId: "w2" }],
  ]);
  expect(result.workspaces[0]).toEqual({ workspaceId: "w1", ok: true });
  expect(result.workspaces[1]).toMatchObject({ workspaceId: "w2", ok: false });
  expect(result.workspaces[1].error).toContain("The store is locked");
});

it("takes only a plugin and one of the three data choices from Settings", async () => {
  const run = vi.fn(async () => ({ plugin: "x", name: "X", turnedOff: ["y"], data: { action: "plugin.data.delete", params: {} }, workspaces: [] }));
  expect(await uninstall({ run }, "x", "delete")).toEqual({ plugin: "x", name: "X", turnedOff: ["y"], workspaces: [] });
  expect(run).toHaveBeenCalledWith("plugin.uninstall", { plugin: "x", data: "delete" });
  await expect(uninstall({ run }, "x", "burn")).rejects.toThrow("what happens to its data");
  await expect(uninstall({ run }, "", "keep")).rejects.toThrow();
});

it("installs through plugin.install from Settings: a dry run for the sheet, then the copy (M2)", async () => {
  const run = vi.fn(async (_name: string, params: Record<string, unknown>) => ({ plugin: "org.example.x", name: "X", version: "1.0.0", permissions: [], installed: !params.dryRun }));
  expect(await install({ run }, "/Users/me/x", true)).toMatchObject({ installed: false });
  expect(run).toHaveBeenLastCalledWith("plugin.install", { path: "/Users/me/x", dryRun: true });
  expect(await install({ run }, "/Users/me/x", false)).toMatchObject({ installed: true });
  expect(run).toHaveBeenLastCalledWith("plugin.install", { path: "/Users/me/x", dryRun: false });
  await expect(install({ run }, "relative/x", false)).rejects.toThrow("package folder");
  // The catalogue lists it, owned by the kernel, like plugin.uninstall.
  expect(desktop().actions.some((a) => a.name === "plugin.install")).toBe(true);
});
