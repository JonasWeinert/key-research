import { describe, expect, it, vi } from "vitest";
import { RendererPool, type SandboxProcess, type Tier } from "./pool";

function fakePool(options = {}) {
  const spawned: { tier: Tier; solo: boolean; label: string; exit?: (r: string) => void; destroyed: boolean; terminated: string[] }[] = [];
  let now = 0;
  const events = { crashed: vi.fn(), isolated: vi.fn() };
  const pool = new RendererPool((tier, solo, label) => {
    const entry = { tier, solo, label, destroyed: false, terminated: [] as string[], exit: undefined as undefined | ((r: string) => void) };
    spawned.push(entry);
    const process: SandboxProcess = {
      label,
      load: async () => {},
      terminate: (id) => void entry.terminated.push(id),
      destroy: () => void (entry.destroyed = true),
      onExit: (fn) => void (entry.exit = fn),
      pid: () => 1,
    };
    return process;
  }, options, events, () => now);
  return { pool, spawned, events, advance: (ms: number) => (now += ms) };
}

describe("renderer pool", () => {
  it("keeps tiers apart and puts at most 8 plugins in a renderer", () => {
    const { pool, spawned } = fakePool();
    for (let i = 0; i < 9; i++) pool.place(`com.example.p${i}`, "directory");
    pool.place("com.example.side", "sideloaded");
    expect(spawned.map((s) => [s.tier, s.solo])).toEqual([["directory", false], ["directory", false], ["sideloaded", false]]);
    expect(pool.rendererOf("com.example.p7")!.id).toBe(pool.rendererOf("com.example.p0")!.id);
    expect(pool.rendererOf("com.example.p8")!.id).not.toBe(pool.rendererOf("com.example.p0")!.id);
    expect(pool.rendererOf("com.example.side")!.tier).toBe("sideloaded");
  });

  it("gives each development plugin a renderer of its own", () => {
    const { pool, spawned } = fakePool();
    pool.place("com.example.a", "development");
    pool.place("com.example.b", "development");
    expect(spawned.map((s) => s.solo)).toEqual([true, true]);
  });

  it("moves a plugin that crashes its renderer twice in 10 minutes to a renderer of its own", () => {
    const { pool, spawned, events, advance } = fakePool();
    pool.place("com.example.bad", "directory");
    pool.place("com.example.good", "directory");
    spawned[0].exit!("crashed");
    expect(events.crashed).toHaveBeenCalledWith(expect.anything(), ["com.example.bad", "com.example.good"], "crashed");
    expect(pool.rendererOf("com.example.bad")).toBeUndefined();
    advance(11 * 60_000);
    // The neighbour's old crash has left the window; the bad plugin crashes again twice.
    pool.place("com.example.bad", "directory");
    spawned[1].exit!("oom");
    pool.place("com.example.bad", "directory");
    pool.place("com.example.good", "directory");
    expect(pool.isSolo("com.example.bad")).toBe(false);
    spawned[2].exit!("oom");
    expect(events.isolated).toHaveBeenCalledWith("com.example.bad");
    expect(pool.isSolo("com.example.good")).toBe(false);
    const bad = pool.place("com.example.bad", "directory");
    const good = pool.place("com.example.good", "directory");
    expect(bad.solo).toBe(true);
    expect(good.solo).toBe(false);
    expect(bad.id).not.toBe(good.id);
  });

  it("counts only crashes inside the window", () => {
    const { pool, spawned, advance } = fakePool();
    pool.place("com.example.a", "directory");
    spawned[0].exit!("crashed");
    advance(10 * 60_000 + 1);
    pool.place("com.example.a", "directory");
    spawned[1].exit!("crashed");
    expect(pool.isSolo("com.example.a")).toBe(false);
  });

  it("closes a renderer 60 s after its last plugin unloads", () => {
    vi.useFakeTimers();
    const { pool, spawned } = fakePool();
    pool.place("com.example.a", "directory");
    pool.release("com.example.a");
    expect(spawned[0].terminated).toEqual(["com.example.a"]);
    vi.advanceTimersByTime(59_000);
    pool.place("com.example.b", "directory");
    vi.advanceTimersByTime(5_000);
    expect(spawned[0].destroyed).toBe(false);
    pool.release("com.example.b");
    vi.advanceTimersByTime(60_000);
    expect(spawned[0].destroyed).toBe(true);
    expect(pool.all()).toHaveLength(0);
    vi.useRealTimers();
  });

  it("runs every plugin alone under the fallback", () => {
    const { pool, spawned } = fakePool({ onePerPlugin: true });
    pool.place("com.example.a", "directory");
    pool.place("com.example.b", "directory");
    expect(spawned.map((s) => s.solo)).toEqual([true, true]);
  });
});
