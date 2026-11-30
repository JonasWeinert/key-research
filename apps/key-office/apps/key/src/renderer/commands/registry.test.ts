import { describe, expect, it, vi } from "vitest";
import { CommandRegistry, contextsOverlap, type CommandSpec } from "./registry";
const spec = (id = "test"): CommandSpec => ({ id, title: "Test", category: "Tests", run: vi.fn() });
describe("command registry", () => {
  it("rejects duplicates and invalid identities", () => {
    const registry = new CommandRegistry(); registry.register(spec());
    expect(() => registry.register(spec())).toThrow("already registered");
    expect(() => registry.register(spec("bad id"))).toThrow();
  });
  it("notifies only real lifecycle changes, including stale disposal", () => {
    const registry = new CommandRegistry(), changed = vi.fn();
    const off = registry.subscribe(changed), dispose = registry.register(spec());
    dispose(); registry.register(spec()); dispose();
    expect(registry.list()).toHaveLength(1); expect(changed).toHaveBeenCalledTimes(3);
    off(); registry.register(spec("second")); expect(changed).toHaveBeenCalledTimes(3);
  });
  it("guards execution by context and live enabled state", async () => {
    const registry = new CommandRegistry(), run = vi.fn(); let enabled = false;
    registry.register({ ...spec(), when: { surface: "list" }, enabled: () => enabled, run });
    expect(await registry.execute("test", { surface: "list" })).toBe(false);
    enabled = true; expect(await registry.execute("test", { surface: "editor" })).toBe(false);
    expect(await registry.execute("missing")).toBe(false);
    expect(await registry.execute("test", { surface: "list" })).toBe(true); expect(run).toHaveBeenCalledTimes(1);
  });
  it("keeps function-free metadata and propagates action errors", async () => {
    const registry = new CommandRegistry(); registry.register({ ...spec(), run: async () => { throw Error("host failed"); } });
    expect(registry.metadata()[0]).not.toHaveProperty("run"); expect(registry.metadata()[0]).not.toHaveProperty("enabled");
    await expect(registry.execute("test")).rejects.toThrow("host failed");
  });
  it("distinguishes exclusive contexts from overlapping requirements", () => {
    expect(contextsOverlap({ surface: "list" }, { surface: "editor" })).toBe(false);
    expect(contextsOverlap({ surface: "list" }, { selected: true })).toBe(true);
    expect(contextsOverlap({}, { modal: true })).toBe(true);
  });
});
