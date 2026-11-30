import { expect, it, vi } from "vitest";
import { control, listActivity, registerSchedulerActivity } from "./scheduler-activity";

it("reads only the kernel's ledger, through the typed scheduler actions", async () => {
  const run = vi.fn(async (name: string, _params: Record<string, unknown>) => (name === "scheduler.activity.list" ? { rows: [] } : { ok: true }));
  expect(await listActivity({ run })).toEqual([{ workspaceId: "kernel", activity: { rows: [] } }]);
  await control({ run }, { kind: "limits", plugin: "org.key.feeds", callMs: 9000, memoryMb: 64 });
  expect(run).toHaveBeenCalledWith("scheduler.limits.set", { plugin: "org.key.feeds", callMs: 9000, memoryMb: 64 });
  await control({ run }, { kind: "pause", plugin: "org.key.feeds" });
  expect(run).toHaveBeenCalledWith("scheduler.plugin.pause", { plugin: "org.key.feeds" });
  expect(run.mock.calls.every(([, params]) => !("workspaceId" in (params as object)))).toBe(true);
  await expect(control({ run }, { kind: "nope", plugin: "x" } as never)).rejects.toThrow("Unknown scheduler control");
});

it("serves only workspace shells", async () => {
  const handlers = new Map<string, (event: { sender: { id: number } }, ...args: unknown[]) => unknown>();
  const guard = vi.fn((sender: number) => { if (sender !== 1) throw Error("Only a workspace shell can do this"); });
  registerSchedulerActivity({ handle: (channel: string, fn: never) => void handlers.set(channel, fn) } as never, guard, { run: async () => ({ rows: [] }) });
  expect(await handlers.get("key:scheduler-activity")!({ sender: { id: 1 } })).toEqual([{ workspaceId: "kernel", activity: { rows: [] } }]);
  expect(() => handlers.get("key:scheduler-control")!({ sender: { id: 2 } }, { kind: "pause", plugin: "x" })).toThrow("workspace shell");
});
