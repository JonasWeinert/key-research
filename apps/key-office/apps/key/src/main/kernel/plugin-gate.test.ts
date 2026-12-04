import { beforeEach, describe, expect, it, vi } from "vitest";
import type { KernelDecision } from "../../shared/kernel";

const showMessageBox = vi.fn();
vi.mock("electron", () => ({ dialog: { showMessageBox: (...args: unknown[]) => showMessageBox(...args) } }));

const { pluginGate } = await import("./plugin-gate");
const { gateBridge } = await import("../plugin-runtime/kernel-wiring");

const decision = (verdict: Partial<KernelDecision>): KernelDecision =>
  ({ id: 7, action: "library.summary.get", params: {}, owner: "org.key.library", route: "desktop", known: true, mutates: false, verdict: "allow", ...verdict }) as KernelDecision;

function setup() {
  const decide = vi.fn();
  const reply = vi.fn(async () => ({ ok: true as const, result: "ran" }));
  const confirm = vi.fn(async () => null);
  const window = { id: 1 } as never;
  const gate = pluginGate({ decide, reply, replyAs: vi.fn(), useRuntime: vi.fn(), useHooks: vi.fn() } as never, {
    window: () => window, pluginName: (id) => (id === "com.example.a" ? "Example" : id), workspaceName: (id) => (id === "w1" ? "Thesis" : id), confirm,
  });
  // What K5's pool holds: the gate as its kernel bridge (index.ts → startPluginHost, connectKernel).
  const bridge = gateBridge(gate);
  return { decide, reply, confirm, window, bridge };
}

describe("the gate K5's worker pool calls through", () => {
  beforeEach(() => showMessageBox.mockReset());

  it("asks in the workspace sheet and allows in all workspaces", async () => {
    const s = setup();
    s.decide.mockResolvedValueOnce(decision({ verdict: "confirm", by: "key", reason: "workspace" } as never)).mockResolvedValue(decision({}));
    showMessageBox.mockResolvedValue({ response: 1 });
    const caller = { kind: "plugin" as const, pluginId: "com.example.a" };
    expect(await s.bridge.reply(caller, "library.summary.get", { workspaceId: "w1" }, { workspaceId: "w1" })).toEqual({ ok: true, result: "ran" });
    expect(showMessageBox).toHaveBeenCalledTimes(1);
    const [win, options] = showMessageBox.mock.calls[0] as [unknown, { message: string; buttons: string[] }];
    expect(win).toBe(s.window);
    expect(options.message).toBe("Allow “Example” to use “Thesis”?");
    expect(options.buttons).toEqual(["Allow", "Allow in All Workspaces", "Don’t Allow"]);
    expect(s.decide.mock.calls[1][3]).toEqual({ workspaceId: "w1", confirmed: true, grantScope: "all" });
    expect(s.confirm).not.toHaveBeenCalled();
    expect((s.reply.mock.calls[0] as unknown[])[4]).toEqual(caller);
  });

  it("runs nothing when the person chooses Don't Allow", async () => {
    const s = setup();
    const asked = decision({ verdict: "confirm", by: "key", reason: "workspace" } as never);
    s.decide.mockResolvedValue(asked);
    s.reply.mockResolvedValue({ ok: false, error: { action: "library.summary.get", code: "confirmation_required", message: "" } } as never);
    showMessageBox.mockResolvedValue({ response: 2 });
    const answer = await s.bridge.reply({ kind: "plugin", pluginId: "com.example.a" }, "library.summary.get", { workspaceId: "w1" }, { workspaceId: "w1" });
    expect(answer.ok).toBe(false);
    expect(s.decide).toHaveBeenCalledTimes(1);
    expect((s.reply.mock.calls[0] as unknown[])[3]).toBe(asked);
  });

  it("asks other confirmations in Key's own sheet", async () => {
    const s = setup();
    s.decide.mockResolvedValue(decision({ verdict: "confirm", by: "key", reason: "destructive" } as never));
    await s.bridge.reply({ kind: "plugin", pluginId: "com.example.a" }, "library.source.delete", { id: "s" }, {});
    expect(showMessageBox).not.toHaveBeenCalled();
    expect(s.confirm).toHaveBeenCalledTimes(1);
  });
});
