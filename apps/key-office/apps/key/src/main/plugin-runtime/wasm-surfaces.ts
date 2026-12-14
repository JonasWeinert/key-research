// Kit surfaces of WASM plugins (world `ui-plugin`, K8) in Key's own UI. The shell mounts them
// like a JS worker's (main/plugin-runtime/ipc.ts, renderer/plugin-ui/PluginSurface.tsx): it
// may mount only a component the plugin's manifest contributes, and events reach a surface
// only from the window that mounted it. The plugin answers each mount and event with its whole
// next tree (`render`, `on-ui-event` in key-plugin-host), which the host has already checked
// against the kit; it goes to the window as one `root` patch, so the shell draws it with the
// same components as any other plugin's.
import { ipcMain, type WebContents } from "electron";
import type { Manifest } from "@key/plugin-api";
import type { Node } from "../../../../../packages/plugin-ui/src/kit";
import { mountableComponents, type PluginSummary } from "./surfaces-manifest";
import type { SurfaceSink } from "./runtime";

/** What the surfaces need from the WASM host (WasmPluginHost). */
export interface WasmUiHost {
  /** The WASM plugins the host runs, with their manifests (once it has started). */
  manifests(): Promise<Manifest[]>;
  /** Whether the kernel has the plugin on. */
  enabled(pluginId: string): Promise<boolean>;
  render(pluginId: string, surface: string, component: string, props: unknown): Promise<Node | null>;
  uiEvent(pluginId: string, surface: string, handler: string, args: unknown[]): Promise<Node | null>;
}

interface Mounted { pluginId: string; render: string; props: unknown; sink: SurfaceSink }

export class WasmSurfaces {
  private surfaces = new Map<string, Mounted>();
  private known = new Map<string, Manifest>();
  constructor(private readonly host: WasmUiHost) {}

  /** The turned-on WASM plugins that draw kit surfaces, for the shell's contributions. */
  async summaries(): Promise<PluginSummary[]> {
    const manifests = await this.host.manifests().catch(() => [] as Manifest[]);
    const out: PluginSummary[] = [];
    for (const m of manifests) {
      this.known.set(m.id, m);
      if (!mountableComponents(m).size || !(await this.host.enabled(m.id).catch(() => false))) continue;
      out.push({ id: m.id, name: m.name, version: m.version, contributes: m.contributes ?? {}, permissions: m.permissions ?? [] });
    }
    return out;
  }

  /** Whether a plugin is one of the WASM host's. */
  ownsPlugin(pluginId: string): boolean { return this.known.has(pluginId); }
  /** The plugin a surface belongs to, for the window that mounted it. */
  surfacePlugin(surface: string, sink: SurfaceSink): string | undefined {
    const m = this.surfaces.get(surface);
    return m && m.sink === sink ? m.pluginId : undefined;
  }

  async mount(surface: string, pluginId: string, render: string, props: unknown, sink: SurfaceSink): Promise<void> {
    const manifest = this.known.get(pluginId);
    if (!manifest || !mountableComponents(manifest).has(render)) return;
    this.surfaces.set(surface, { pluginId, render, props, sink });
    sink.send({ t: "state", surface, state: "starting" });
    await this.draw(surface, () => this.host.render(pluginId, surface, render, props), true);
  }

  update(surface: string, sink: SurfaceSink, props: unknown): void {
    const m = this.surfaces.get(surface);
    if (!m || m.sink !== sink) return;
    m.props = props;
    void this.draw(surface, () => this.host.render(m.pluginId, surface, m.render, props), false);
  }

  unmount(surface: string, sink: SurfaceSink): void {
    if (this.surfaces.get(surface)?.sink === sink) this.surfaces.delete(surface);
  }

  /** A `$handler` in the surface's tree fired in the window that mounted it. */
  event(surface: string, sink: SurfaceSink, handler: string, args: unknown[]): Promise<void> {
    const m = this.surfaces.get(surface);
    if (!m || m.sink !== sink || !Array.isArray(args)) return Promise.resolve();
    return this.draw(surface, () => this.host.uiEvent(m.pluginId, surface, handler, args), false);
  }

  /** A window closed or reloaded: its surfaces go. */
  forget(sink: SurfaceSink): void {
    for (const [id, m] of [...this.surfaces]) if (m.sink === sink) this.surfaces.delete(id);
  }

  private async draw(surface: string, tree: () => Promise<Node | null>, first: boolean): Promise<void> {
    const mounted = this.surfaces.get(surface);
    if (!mounted) return;
    try {
      const node = await tree();
      // The surface may have gone, or been mounted again, while the plugin drew.
      if (this.surfaces.get(surface) !== mounted || !mounted.sink.alive()) return;
      if (first) mounted.sink.send({ t: "state", surface, state: "running" });
      mounted.sink.send({ t: "patch", surface, patches: [{ op: "root", node }] });
    } catch (error) {
      if (this.surfaces.get(surface) !== mounted || !mounted.sink.alive()) return;
      const message = (error instanceof Error ? error.message : String(error)).slice(0, 2000);
      mounted.sink.send(first ? { t: "state", surface, state: "stopped", message } : { t: "error", surface, message });
    }
  }
}

/** One sink per window, forgotten when it closes or navigates away. */
export function windowSinks(forget: (sink: SurfaceSink) => void): (contents: WebContents) => SurfaceSink {
  const sinks = new WeakMap<WebContents, SurfaceSink>();
  return (contents) => {
    let sink = sinks.get(contents);
    if (!sink) {
      const created: SurfaceSink = { send: (m) => !contents.isDestroyed() && contents.send("plugin-ui:message", m), alive: () => !contents.isDestroyed() };
      sinks.set(contents, created);
      contents.once("destroyed", () => forget(created));
      contents.on("did-start-navigation", (_e, _url, inPlace, isMainFrame) => { if (isMainFrame && !inPlace) forget(created); });
      sink = created;
    }
    return sink;
  };
}

/** The shell's plugin-surface IPC when no JS plugin runs (no developer folders): WASM plugins'
 *  surfaces only. With JS plugins, startPluginHost routes WASM surfaces here itself. */
export function wasmSurfaceIpc(wasm: WasmSurfaces, isShell?: (senderId: number) => boolean): void {
  const sinkOf = windowSinks((sink) => wasm.forget(sink));
  const str = (v: unknown, max = 512) => typeof v === "string" && v.length > 0 && v.length <= max;
  const json = (v: unknown) => { try { return JSON.parse(JSON.stringify(v ?? null)); } catch { return null; } };
  const allowed = (sender: WebContents) => !isShell || isShell(sender.id);
  ipcMain.handle("plugin-ui:plugins", (event) => {
    if (!allowed(event.sender)) throw Error("Only a workspace shell may use plugin UI");
    return wasm.summaries();
  });
  ipcMain.on("plugin-ui:mount", (event, surface, pluginId, render, props) => {
    if (allowed(event.sender) && str(surface) && str(pluginId) && str(render)) void wasm.mount(surface, pluginId, render, json(props), sinkOf(event.sender));
  });
  ipcMain.on("plugin-ui:update", (event, surface, props) => { if (allowed(event.sender) && str(surface)) wasm.update(surface, sinkOf(event.sender), json(props)); });
  ipcMain.on("plugin-ui:unmount", (event, surface) => { if (allowed(event.sender) && str(surface)) wasm.unmount(surface, sinkOf(event.sender)); });
  ipcMain.on("plugin-ui:event", (event, surface, handler, args) => {
    if (allowed(event.sender) && str(surface) && str(handler, 128) && Array.isArray(args)) void wasm.event(surface, sinkOf(event.sender), handler, json(args));
  });
}
