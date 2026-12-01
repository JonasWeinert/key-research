import { afterEach, describe, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import type { Server, createServer } from "node:http";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LocalApiServer, validateConfiguration } from "../main/server";
const dirs: string[] = []; afterEach(async () => { await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true }))); });
async function setup(fail = false) {
  const dir = await mkdtemp(join(tmpdir(), "key-api-server-")); dirs.push(dir);
  const made: (Server & { listen: ReturnType<typeof vi.fn> })[] = [];
  const create = vi.fn(() => {
    const server = Object.assign(new EventEmitter(), { listen: vi.fn((_port: number, _host: string, done: () => void) => { if (fail) queueMicrotask(() => server.emit("error", { code: "EADDRINUSE" })); else queueMicrotask(done); }), close: vi.fn((done: () => void) => done()), closeAllConnections: vi.fn(), closeIdleConnections: vi.fn() }) as unknown as Server & { listen: ReturnType<typeof vi.fn> };
    made.push(server); return server;
  });
  const file = join(dir, "api.json"), disconnect = vi.fn();
  return { file, create, made, server: new LocalApiServer({ file, create: create as unknown as typeof createServer, handler: { handle: vi.fn() }, disconnect }), disconnect };
}
describe("local API lifecycle", () => {
  it("has no default listener and persists explicit port opt-in across restarts", async () => {
    const { server, create, made, file, disconnect } = await setup();
    await server.start(); expect(create).not.toHaveBeenCalled(); expect(server.status()).toMatchObject({ listening: false, configuration: { enabled: false, port: 47616 } });
    await server.configure({ enabled: true, port: 47620 }); expect(made[0].listen).toHaveBeenCalledWith(47620, "127.0.0.1", expect.any(Function)); expect(server.status().listening).toBe(true);
    expect(made[0].requestTimeout).toBe(30_000); await server.stop(); expect(disconnect).toHaveBeenCalled();
    const next = new LocalApiServer({ file, create: create as unknown as typeof createServer, handler: { handle: vi.fn() } }); await next.start(); expect(next.status().listening).toBe(true); await next.stop();
  });
  it("serializes port changes and disable, preserving actionable bind errors", async () => {
    const f = await setup(); await Promise.all([f.server.configure({ enabled: true, port: 47621 }), f.server.configure({ enabled: false, port: 47622 })]);
    expect(f.server.status()).toEqual({ configuration: { enabled: false, port: 47622 }, listening: false }); expect(f.made[0].close).toHaveBeenCalled();
    const bad = await setup(true); await bad.server.configure({ enabled: true, port: 47623 }); expect(bad.server.status()).toMatchObject({ listening: false, error: expect.stringContaining("EADDRINUSE") });
  });
  it("bounds shutdown when an active connection never completes", async () => {
    const f = await setup(); await f.server.configure({ enabled: true, port: 47624 });
    vi.mocked(f.made[0].close).mockImplementation(() => f.made[0]);
    vi.useFakeTimers();
    try {
      const stopped = f.server.stop(); await vi.advanceTimersByTimeAsync(1000); await stopped;
      expect(f.made[0].closeAllConnections).toHaveBeenCalledTimes(1); expect(f.server.status().listening).toBe(false);
    } finally { vi.useRealTimers(); }
  });
  it("fails closed for corrupt persisted settings and refuses open/invalid configuration", async () => {
    const f = await setup(); await writeFile(f.file, '{"enabled":true,"port":0}'); await f.server.start(); expect(f.create).not.toHaveBeenCalled(); expect(f.server.status().error).toContain("could not be read");
    for (const config of [{ enabled: true, port: 0 }, { enabled: true, port: 65536 }, { enabled: true, port: 1.1 }, { enabled: true, port: 47616, host: "0.0.0.0" }]) expect(() => validateConfiguration(config)).toThrow();
    await f.server.configure({ enabled: false, port: 47616 }); expect(f.server.status().error).toBeUndefined();
  });
});
