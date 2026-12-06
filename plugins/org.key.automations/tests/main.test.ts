// org.key.automations' main half: facts go to Rust, and the calls it answers run through the
// kernel as the plugin, each automation told how its steps went.
import { describe, expect, it, vi } from "vitest";
import { onFact, runCalls } from "../main/plugin";

function fakeContext(calls: unknown[], replies: Record<string, { ok: boolean; message?: string }>) {
  const invoke = vi.fn(async (_ws: string, command: string) => (command === "automations_event" ? { calls } : null));
  const replyAs = vi.fn(async (_caller: unknown, action: string) => {
    const reply = replies[action] ?? { ok: true };
    return reply.ok ? { ok: true, result: {} } : { ok: false, error: { action, code: "denied", message: reply.message } };
  });
  return { invoke, catalogue: { replyAs }, context: { invoke, catalogue: { replyAs } } as never };
}

describe("automations main half", () => {
  it("hands a workspace's fact to Rust and runs its calls as the plugin", async () => {
    const calls = [{ automation: "a1", action: "library.tag.add", params: { ids: ["s1"] } }, { automation: "a1", action: "feeds.poll", params: {} }];
    const { invoke, catalogue, context } = fakeContext(calls, { "feeds.poll": { ok: false, message: "Refused" } });
    const results = await onFact(context, { name: "item.created", seq: 7, workspaceId: "w1", payload: { itemId: "s1" } });
    expect(invoke).toHaveBeenCalledWith("w1", "automations_event", { event: { name: "item.created", seq: 7, payload: { itemId: "s1" } } });
    expect(catalogue.replyAs).toHaveBeenCalledWith({ kind: "plugin", pluginId: "org.key.automations" }, "library.tag.add", { ids: ["s1"], workspaceId: "w1" }, { background: true });
    expect(results.map((r) => r.ok)).toEqual([true, false]);
    expect(invoke).toHaveBeenLastCalledWith("w1", "automations_record", { automation: "a1", error: "feeds.poll: Refused" });
  });

  it("ignores live events and runs nothing for no calls", async () => {
    const { invoke, context } = fakeContext([], {});
    expect(await onFact(context, { name: "ui.context", workspaceId: "w1" })).toEqual([]);
    expect(invoke).not.toHaveBeenCalled();
    expect(await runCalls(context, "w1", [])).toEqual([]);
  });
});
