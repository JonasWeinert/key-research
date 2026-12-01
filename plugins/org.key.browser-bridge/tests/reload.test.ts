import { describe, expect, it, vi } from "vitest";
import { BrowserBridge } from "../main/bridge";
import { watchExtensionBuild } from "../main/reload";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

describe("extension development reload (no listener)", () => {
  it("is opt-in, targets connected paired browsers and defers during PDF jobs", () => {
    const bridge = new BrowserBridge({ file: "unused", incoming: "unused", developmentReload: true });
    const state = bridge as any;
    state.paired = [{ id: "chrome" }, { id: "offline" }];
    const deliver = vi.fn();
    state.lines.set("chrome", { queue: [], waiting: deliver, seen: Date.now() });
    expect(bridge.reloadExtensions()).toBe(1);
    expect(deliver).toHaveBeenCalledWith({ kind: "reload" });
    state.running.set("pdf", {});
    expect(bridge.reloadExtensions()).toBe(0);
    expect(deliver).toHaveBeenCalledTimes(1);
    expect(new BrowserBridge({ file: "unused", incoming: "unused" }).reloadExtensions()).toBe(0);
  });
  it("observes replaced build stamps, retries when unavailable and ignores invalid files", async () => {
    const dir = await mkdtemp(join(tmpdir(), "key-reload-"));
    const file = join(dir, "build.json");
    const reload = vi.fn(() => 0);
    const stamp = (s: string) => writeFile(file, JSON.stringify({ build: s.repeat(64) }));
    await stamp("a");
    const stop = watchExtensionBuild(file, reload, 10);
    try {
      await new Promise(r => setTimeout(r, 40));
      expect(reload).not.toHaveBeenCalled();
      await stamp("b");
      await vi.waitFor(() => expect(reload).toHaveBeenCalled());
      reload.mockReturnValue(1);
      await new Promise(r => setTimeout(r, 40));
      const calls = reload.mock.calls.length;
      await writeFile(file, "broken");
      await new Promise(r => setTimeout(r, 30));
      expect(reload).toHaveBeenCalledTimes(calls);
    } finally { stop(); await rm(dir, { recursive: true }); }
  });
});
