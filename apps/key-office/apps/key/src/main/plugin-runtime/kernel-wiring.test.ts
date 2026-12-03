import { describe, expect, it, vi } from "vitest";
import { ActionRunError } from "../../shared/actions";
import { connectKernel, eventDrainer, gateBridge } from "./kernel-wiring";
import type { PluginRuntime } from "./runtime";

function fakes() {
  let listener: (name: string, result?: unknown) => void = () => {};
  const ledger = { enable: vi.fn(async () => []), activate: vi.fn(async () => {}), activity: vi.fn(async () => ({})), onEvent: vi.fn((fn) => { listener = fn; return () => {}; }) };
  let executor: ((id: string, name: string, params: Record<string, unknown>) => Promise<unknown>) | undefined;
  let owns: ((id: string) => boolean) | undefined;
  const gate = { useRuntime: vi.fn((run, o) => { executor = run; owns = o; }) };
  const runtime = {
    manifest: (id: string) => (id === "com.example.a" ? {} : undefined),
    runAction: vi.fn(async (_id: string, name: string) => (name === "fail" ? { ok: false, error: { action: name, code: "scope_denied", message: "no" } } : { ok: true, result: `ran ${name}` })),
    idle: vi.fn(), turnedOff: vi.fn(), restart: vi.fn(), isTurnedOff: vi.fn(() => true), runningIds: vi.fn(() => ["com.example.a"]),
  } as unknown as PluginRuntime & Record<string, ReturnType<typeof vi.fn>>;
  return { ledger, gate, runtime, emit: (n: string, r?: unknown) => listener(n, r), executor: () => executor!, owns: () => owns! };
}

describe("the pool on the kernel", () => {
  it("executes the kernel's plugin route in the pool, for its own plugins only", async () => {
    const f = fakes();
    connectKernel(f.runtime, f.gate, f.ledger, { enable: ["com.example.a"] });
    expect(f.ledger.enable).toHaveBeenCalledWith("com.example.a");
    expect(f.owns()("com.example.a")).toBe(true);
    expect(f.owns()("com.example.wasm")).toBe(false);
    await expect(f.executor()("com.example.a", "com.example.a.tag", {})).resolves.toBe("ran tag");
    await expect(f.executor()("com.example.a", "com.example.a.fail", {})).rejects.toBeInstanceOf(ActionRunError);
  });

  it("unloads on the ledger's idle, stops on disable and restarts when turned on again", () => {
    const f = fakes();
    connectKernel(f.runtime, f.gate, f.ledger);
    f.emit("plugin.stateChanged", { id: "com.example.a", state: "idle" });
    f.emit("plugin.stateChanged", { id: "com.example.a", state: "disabled" });
    f.emit("plugin.stateChanged", { id: "com.example.a", state: "enabled" });
    f.emit("plugin.stateChanged", { id: "org.key.notes", state: "idle" });
    expect(f.runtime.idle).toHaveBeenCalledTimes(1);
    expect(f.runtime.turnedOff).toHaveBeenCalledWith("com.example.a");
    expect(f.runtime.restart).toHaveBeenCalledWith("com.example.a");
  });

  it("ticks the ledger while workers run", () => {
    vi.useFakeTimers();
    const f = fakes();
    const stop = connectKernel(f.runtime, f.gate, f.ledger, { tickMs: 1000 });
    vi.advanceTimersByTime(3500);
    expect(f.ledger.activity).toHaveBeenCalledTimes(3);
    stop();
    vi.useRealTimers();
  });

  it("hands every call to the gate with the plugin caller", async () => {
    const reply = vi.fn(async () => ({ ok: true as const, result: 1 }));
    await gateBridge({ reply }).reply({ kind: "plugin", pluginId: "com.example.a" }, "library.source.get", { id: "s" }, { workspaceId: "w" });
    expect(reply).toHaveBeenCalledWith({ kind: "plugin", pluginId: "com.example.a" }, "library.source.get", { id: "s" }, { workspaceId: "w" });
  });
});

describe("facts for JS plugins (K6)", () => {
  it("hands a woken plugin its unread facts and acknowledges each batch its handlers took", async () => {
    const batches = [
      { events: [{ seq: 4, at: 0, name: "library.item.created", workspaceId: "w1", source: "main" }], cursor: 4, more: true },
      { events: [{ seq: 5, at: 0, name: "note.changed", source: "main" }], cursor: 5, more: false },
    ];
    const invoke = vi.fn(async (command: string) => (command === "events.read" ? batches.shift() ?? { events: [], cursor: 5, more: false } : { cursor: 5 }));
    const deliverEvents = vi.fn(async () => ({ ok: true as const, result: null }));
    await eventDrainer({ deliverEvents } as never, { invoke } as never)("com.example.a");
    expect(deliverEvents.mock.calls.map((c) => (c as unknown as [string, { seq: number }[]])[1].map((e) => e.seq))).toEqual([[4], [5]]);
    expect(invoke.mock.calls.filter((c) => c[0] === "events.ack").map((c) => (c as unknown as [string, { cursor: number }])[1].cursor)).toEqual([4, 5]);
  });
  it("leaves a batch the plugin failed unacknowledged", async () => {
    const invoke = vi.fn(async (command: string) => (command === "events.read" ? { events: [{ seq: 1, at: 0, name: "x", source: "main" }], cursor: 1, more: false } : {}));
    await eventDrainer({ deliverEvents: async () => ({ ok: false, error: { action: "a", code: "execution_failed", message: "boom" } }) } as never, { invoke } as never)("com.example.a");
    expect(invoke.mock.calls.map((c) => c[0])).toEqual(["events.read"]);
  });
  it("the ledger's wake starts a drain for the pool's own plugins only", async () => {
    const f = fakes();
    const invoke = vi.fn(async () => ({ events: [], cursor: 0, more: false }));
    (f.runtime as unknown as Record<string, unknown>).isTurnedOff = () => false;
    connectKernel(f.runtime, f.gate as never, { ...f.ledger, invoke } as never);
    f.emit("events.wake", { plugin: "com.example.other" });
    f.emit("events.wake", { plugin: "com.example.a" });
    await new Promise((r) => setTimeout(r, 0));
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith("events.read", { consumer: "com.example.a", limit: 100 });
  });
});
