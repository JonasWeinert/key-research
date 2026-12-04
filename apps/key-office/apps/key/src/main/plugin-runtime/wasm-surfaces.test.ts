import { describe, expect, it, vi } from "vitest";
import type { Manifest } from "@key/plugin-api";
import type { SurfaceMessage, SurfaceSink } from "./runtime";
import { WasmSurfaces, type WasmUiHost } from "./wasm-surfaces";

vi.mock("electron", () => ({ ipcMain: { handle: vi.fn(), on: vi.fn() } }));

const manifest = (id: string, render?: string) => ({
  id, name: id, version: "0.1.0",
  contributes: render ? { panels: [{ id: "p", title: "P", icon: "text", location: "sidebar", ui: { kind: "tree", render } }] } : {},
  permissions: [],
}) as unknown as Manifest;

function fakes(enabled = true) {
  let count = 0;
  const host: WasmUiHost & Record<string, ReturnType<typeof vi.fn>> = {
    manifests: vi.fn(async () => [manifest("org.example.counter", "Counter"), manifest("org.example.headless")]),
    enabled: vi.fn(async () => enabled),
    render: vi.fn(async (_id: string, surface: string, component: string) => {
      if (component === "Broken") throw new Error("drew an invalid kit tree");
      return { component: "Text", props: { text: `${surface}: ${count}` } };
    }),
    uiEvent: vi.fn(async (_id: string, surface: string, handler: string) => {
      if (handler !== "add") throw new Error("unknown handler");
      count += 1;
      return { component: "Text", props: { text: `${surface}: ${count}` } };
    }),
  } as never;
  const sink = (): SurfaceSink & { sent: SurfaceMessage[] } => {
    const sent: SurfaceMessage[] = [];
    return { sent, send: (m) => sent.push(m), alive: () => true };
  };
  return { host, sink };
}

describe("WASM plugins' kit surfaces", () => {
  it("lists turned-on plugins that draw surfaces", async () => {
    const { host } = fakes();
    expect((await new WasmSurfaces(host).summaries()).map((s) => s.id)).toEqual(["org.example.counter"]);
    expect(await new WasmSurfaces(fakes(false).host).summaries()).toEqual([]);
  });

  it("mounts a contributed component and redraws it on its events, as root patches", async () => {
    const { host, sink } = fakes();
    const surfaces = new WasmSurfaces(host);
    await surfaces.summaries();
    const window = sink();
    await surfaces.mount("s1", "org.example.counter", "Counter", { a: 1 }, window);
    expect(host.render).toHaveBeenCalledWith("org.example.counter", "s1", "Counter", { a: 1 });
    expect(window.sent).toEqual([
      { t: "state", surface: "s1", state: "starting" },
      { t: "state", surface: "s1", state: "running" },
      { t: "patch", surface: "s1", patches: [{ op: "root", node: { component: "Text", props: { text: "s1: 0" } } }] },
    ]);
    await surfaces.event("s1", window, "add", []);
    expect(window.sent.at(-1)).toEqual({ t: "patch", surface: "s1", patches: [{ op: "root", node: { component: "Text", props: { text: "s1: 1" } } }] });
    // A handler the plugin refuses shows as the surface's error.
    await surfaces.event("s1", window, "nope", []);
    expect(window.sent.at(-1)).toMatchObject({ t: "error", surface: "s1", message: "unknown handler" });
  });

  it("mounts only contributed components, and takes events only from the mounting window", async () => {
    const { host, sink } = fakes();
    const surfaces = new WasmSurfaces(host);
    await surfaces.summaries();
    const window = sink(), other = sink();
    await surfaces.mount("s1", "org.example.counter", "Elsewhere", {}, window);
    await surfaces.mount("s2", "org.example.unknown", "Counter", {}, window);
    expect(host.render).not.toHaveBeenCalled();
    await surfaces.mount("s3", "org.example.counter", "Counter", {}, window);
    await surfaces.event("s3", other, "add", []);
    expect(host.uiEvent).not.toHaveBeenCalled();
    expect(surfaces.surfacePlugin("s3", window)).toBe("org.example.counter");
    expect(surfaces.surfacePlugin("s3", other)).toBeUndefined();
    surfaces.forget(window);
    expect(surfaces.surfacePlugin("s3", window)).toBeUndefined();
  });

  it("a tree the host refuses stops the surface with its message", async () => {
    const { host, sink } = fakes();
    (host.manifests as ReturnType<typeof vi.fn>).mockResolvedValue([manifest("org.example.counter", "Broken")]);
    const surfaces = new WasmSurfaces(host);
    await surfaces.summaries();
    const window = sink();
    await surfaces.mount("s1", "org.example.counter", "Broken", {}, window);
    expect(window.sent.at(-1)).toEqual({ t: "state", surface: "s1", state: "stopped", message: "drew an invalid kit tree" });
  });
});
