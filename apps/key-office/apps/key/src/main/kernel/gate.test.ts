import { describe, expect, it, vi } from "vitest";
import type { KernelDecision } from "../../shared/kernel";
import { KernelGate } from "./gate";

const decision = (verdict: Partial<KernelDecision>): KernelDecision =>
  ({ id: 7, action: "library.summary.get", params: {}, owner: "org.key.library", route: "desktop", known: true, mutates: false, verdict: "allow", ...verdict }) as KernelDecision;

describe("the kernel gate for plugin callers", () => {
  it("asks once in Key's sheet for a new workspace and calls again with the answer", async () => {
    const decide = vi.fn().mockResolvedValueOnce(decision({ verdict: "confirm", by: "key", reason: "workspace" } as never)).mockResolvedValueOnce(decision({}));
    const reply = vi.fn(async () => ({ ok: true as const, result: 1 }));
    const ask = vi.fn(async () => "allWorkspaces" as const);
    const gate = new KernelGate({ decide, reply, replyAs: vi.fn(), useRuntime: vi.fn() } as never, ask);
    const caller = { kind: "plugin" as const, pluginId: "org.example.beta" };
    expect(await gate.reply(caller, "library.summary.get", { workspaceId: "w1" })).toEqual({ ok: true, result: 1 });
    expect(ask).toHaveBeenCalledWith({ caller, action: "library.summary.get", reason: "workspace", workspaceId: "w1" });
    expect(decide.mock.calls[1][3]).toEqual({ confirmed: true, grantScope: "all" });
    expect((reply.mock.calls[0] as unknown[])[3]).toMatchObject({ verdict: "allow" });
  });
  it("runs nothing when the person declines", async () => {
    const confirm = decision({ verdict: "confirm", by: "key", reason: "workspace" } as never);
    const decide = vi.fn().mockResolvedValue(confirm);
    const reply = vi.fn(async () => ({ ok: false as const, error: { action: "x", code: "confirmation_required", message: "" } }));
    const gate = new KernelGate({ decide, reply, replyAs: vi.fn(), useRuntime: vi.fn() } as never, async () => null);
    const answer = await gate.reply({ kind: "plugin", pluginId: "org.example.beta" }, "library.summary.get", { workspaceId: "w1" });
    expect(answer.ok).toBe(false);
    expect(decide).toHaveBeenCalledTimes(1);
    expect((reply.mock.calls[0] as unknown[])[3]).toBe(confirm);
  });
  it("asks for a destructive call on its own after the workspace is allowed, and runs it as the plugin", async () => {
    const destructive = decision({ verdict: "confirm", by: "key", reason: "destructive", mutates: true } as never);
    const decide = vi.fn()
      .mockResolvedValueOnce(decision({ verdict: "confirm", by: "key", reason: "workspace" } as never))
      .mockResolvedValueOnce(decision({}))
      .mockResolvedValueOnce(destructive)
      .mockResolvedValueOnce(decision({ mutates: true }));
    const reply = vi.fn(async () => ({ ok: true as const, result: true }));
    const ask = vi.fn(async () => "allow" as const);
    const gate = new KernelGate({ decide, reply, replyAs: vi.fn(), useRuntime: vi.fn() } as never, ask);
    const caller = { kind: "plugin" as const, pluginId: "org.example.beta" };
    await gate.reply(caller, "library.source.delete", { workspaceId: "w1", id: "s1" });
    expect(ask.mock.calls.map((c) => (c as unknown as [{ reason: string }])[0].reason)).toEqual(["workspace", "destructive"]);
    expect(decide.mock.calls[3][3]).toEqual({ confirmed: true });
    expect((reply.mock.calls[0] as unknown[])[4]).toEqual(caller);
  });
  it("a declined destructive confirmation runs nothing", async () => {
    const destructive = decision({ verdict: "confirm", by: "key", reason: "destructive" } as never);
    const decide = vi.fn().mockResolvedValue(destructive);
    const reply = vi.fn(async () => ({ ok: false as const, error: { action: "x", code: "confirmation_required", message: "" } }));
    const ask = vi.fn(async () => null);
    const gate = new KernelGate({ decide, reply, replyAs: vi.fn(), useRuntime: vi.fn() } as never, ask);
    await gate.reply({ kind: "plugin", pluginId: "org.example.beta" }, "library.source.delete", { workspaceId: "w1" });
    expect(ask).toHaveBeenCalledTimes(1);
    expect((reply.mock.calls[0] as unknown[])[3]).toBe(destructive);
  });
});
