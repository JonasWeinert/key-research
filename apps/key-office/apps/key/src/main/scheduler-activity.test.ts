import { expect, it, vi } from "vitest";
import { control, listActivity, registerSchedulerActivity } from "./scheduler-activity";

it("asks only running hosts, through the typed scheduler actions", async () => {
  const run = vi.fn(async (name: string, params: Record<string, unknown>) => (name === "scheduler.activity.list" ? { rows: [], workspace: params.workspaceId } : { ok: true }));
  const deps = { running: async () => ["a", "b"], run };
  expect((await listActivity(deps)).map((h) => h.workspaceId)).toEqual(["a", "b"]);
  await control(deps, { kind: "limits", plugin: "org.key.feeds", callMs: 9000, memoryMb: 64 });
  expect(run).toHaveBeenCalledWith("scheduler.limits.set", { plugin: "org.key.feeds", callMs: 9000, memoryMb: 64, workspaceId: "a" });
  expect(run).toHaveBeenCalledWith("scheduler.limits.set", { plugin: "org.key.feeds", callMs: 9000, memoryMb: 64, workspaceId: "b" });
  await control(deps, { kind: "pause", plugin: "org.key.feeds" });
  expect(run).toHaveBeenCalledWith("scheduler.plugin.pause", { plugin: "org.key.feeds", workspaceId: "a" });
  await expect(control(deps, { kind: "nope", plugin: "x" } as never)).rejects.toThrow("Unknown scheduler control");
  // A host that fails to answer is left out, not the whole list.
  const flaky = { running: async () => ["a", "b"], run: async (_: string, p: Record<string, unknown>) => (p.workspaceId === "a" ? Promise.reject(Error("gone")) : {}) };
  expect((await listActivity(flaky)).map((h) => h.workspaceId)).toEqual(["b"]);
});

it("serves only workspace shells", async () => {
  const handlers = new Map<string, (event: { sender: { id: number } }, ...args: unknown[]) => unknown>();
  const guard = vi.fn((sender: number) => { if (sender !== 1) throw Error("Only a workspace shell can do this"); });
  registerSchedulerActivity({ handle: (channel: string, fn: never) => void handlers.set(channel, fn) } as never, guard, { running: async () => [], run: async () => ({}) });
  expect(await handlers.get("key:scheduler-activity")!({ sender: { id: 1 } })).toEqual([]);
  expect(() => handlers.get("key:scheduler-control")!({ sender: { id: 2 } }, { kind: "pause", plugin: "x" })).toThrow("workspace shell");
});
