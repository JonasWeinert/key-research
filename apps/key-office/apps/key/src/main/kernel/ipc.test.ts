import { describe, expect, it, vi } from "vitest";
import { KERNEL_CHANNELS, registerKernelIpc } from "./ipc";

function setup(sites: Record<string, string[]> = { "org.key.springer": ["https://link.springer.com"], "com.example.notes": ["https://b.example", "https://a.example"] }) {
  const handlers = new Map<string, (event: { sender: { id: number } }, ...args: unknown[]) => unknown>();
  const ipc = { handle: vi.fn((channel: string, fn) => { handlers.set(channel, fn); }), removeHandler: vi.fn((channel: string) => { handlers.delete(channel); }) };
  let grants = structuredClone(sites);
  const invoke = vi.fn(async (command: string, args: Record<string, unknown> = {}) => {
    if (command === "browser.revoke") {
      const { pluginId, site } = args as { pluginId: string; site?: string };
      if (site) grants[pluginId] = (grants[pluginId] ?? []).filter((s) => s !== site); else delete grants[pluginId];
      grants = Object.fromEntries(Object.entries(grants).filter(([, s]) => s.length));
    }
    return { sites: grants } as never;
  });
  const seams = [{ seam: "media.transcriber", sealed: false, cardinality: "single", providers: [{ plugin: "org.key.transcribe", version: "1.0.0", priority: 0 }, { plugin: "com.example.local-transcriber", version: "1.0.0", priority: 0 }], consumers: [] as string[], chosen: undefined as string | undefined }];
  const chooseProvider = vi.fn(async (_seam: string, plugin: string) => { seams[0].chosen = plugin; });
  const kernel = { isDown: () => false, restarts: 0, plugins: vi.fn(), enable: vi.fn(), disable: vi.fn(), invoke, seams: vi.fn(async () => ({ seams })), chooseProvider };
  const requireShell = vi.fn((sender: number) => { if (sender !== 1) throw Error("Only a workspace shell may ask"); });
  const stop = registerKernelIpc(ipc, () => kernel as never, requireShell);
  const call = (channel: string, sender: number, ...args: unknown[]) => handlers.get(channel)!({ sender: { id: sender } }, ...args);
  return { call, invoke, stop, handlers, chooseProvider };
}

describe("Settings › Plugins' site access in main", () => {
  it("lists the kernel's site grants, sorted, to a workspace shell only", async () => {
    const s = setup();
    expect(await s.call("key:kernel-site-grants", 1)).toEqual({ "org.key.springer": ["https://link.springer.com"], "com.example.notes": ["https://a.example", "https://b.example"] });
    expect(s.invoke).toHaveBeenCalledWith("browser.sites");
    await expect(s.call("key:kernel-site-grants", 2)).rejects.toThrow("workspace shell");
  });

  it("withdraws one site, then all of a plugin's", async () => {
    const s = setup();
    expect(await s.call("key:kernel-site-revoke", 1, "com.example.notes", "https://a.example")).toEqual({ "org.key.springer": ["https://link.springer.com"], "com.example.notes": ["https://b.example"] });
    expect(s.invoke).toHaveBeenLastCalledWith("browser.revoke", { pluginId: "com.example.notes", site: "https://a.example" });
    expect(await s.call("key:kernel-site-revoke", 1, "org.key.springer")).toEqual({ "com.example.notes": ["https://b.example"] });
    expect(s.invoke).toHaveBeenLastCalledWith("browser.revoke", { pluginId: "org.key.springer" });
    await expect(s.call("key:kernel-site-revoke", 1, "", undefined)).rejects.toThrow("Name a plugin");
    await expect(s.call("key:kernel-site-revoke", 1, "org.key.springer", 7)).rejects.toThrow("Name a plugin");
  });

  it("lists seams and picks a seam's provider for a workspace shell only", async () => {
    const s = setup();
    expect((await s.call("key:kernel-seams", 1) as { seam: string }[])[0].seam).toBe("media.transcriber");
    const after = await s.call("key:kernel-seam-choose", 1, "media.transcriber", "com.example.local-transcriber") as { chosen?: string }[];
    expect(s.chooseProvider).toHaveBeenCalledWith("media.transcriber", "com.example.local-transcriber");
    expect(after[0].chosen).toBe("com.example.local-transcriber");
    await expect(s.call("key:kernel-seam-choose", 1, "media.transcriber", "")).rejects.toThrow("Name a seam");
    await expect(s.call("key:kernel-seams", 2)).rejects.toThrow("workspace shell");
  });

  it("removes every channel it added", () => {
    const s = setup();
    expect([...s.handlers.keys()]).toEqual([...KERNEL_CHANNELS]);
    s.stop();
    expect(s.handlers.size).toBe(0);
  });
});
