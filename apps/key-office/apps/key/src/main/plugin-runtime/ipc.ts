// Sets up sandboxed JS plugins in main: the pool, the router, the kernel bridge, webviews and
// the IPC the shell's plugin surfaces use. The shell may mount only a component the plugin's
// manifest contributes, and events reach a surface only from the window that mounted it.
import { app, ipcMain, type BrowserWindow, type WebContents } from "electron";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { extname } from "node:path";
import type { ActionReply } from "../../shared/actions";
import { mountableComponents, webviewEntries, type PluginSummary } from "./surfaces-manifest";
import { InterimKernel, type KernelBridge, type PluginCaller } from "./kernel-bridge";
import { RendererPool, type PoolOptions } from "./pool";
import { cleanSettings, PluginRuntime, type PluginSettingsStore, type RuntimeOptions, type SurfaceSink } from "./runtime";
import { ElectronSandbox, electronChannel } from "./sandbox";
import { packageFile, WebviewHost } from "./webview";
import type { DevPlugin } from "./dev-loader";
import type { WasmSurfaces } from "./wasm-surfaces";

export interface PluginHostDeps {
  preloadDir: string;
  run(name: string, params: Record<string, unknown>, options: { gesture?: boolean }): Promise<ActionReply>;
  destructive(name: string): boolean;
  window(contents: WebContents): BrowserWindow | null;
  pool?: Partial<PoolOptions>;
  /** Wall time for one call into a plugin (default 30 s). */
  callBudgetMs?: number;
  /** Crashes in the window after which a plugin stops instead of restarting (default 3). */
  stopAfterCrashes?: number;
  /** K1's gate when it lands; the interim kernel otherwise. */
  kernel?: KernelBridge;
  log?(pluginId: string, level: string, message: string): void;
  /** The kernel's per-plugin settings store. */
  settings?: PluginSettingsStore;
  /** `key.net.fetch`: the kernel's net service. */
  net?: RuntimeOptions["net"];
  /** `key.events.publish`: the plugin's own facts on the kernel's bus. */
  publish?: RuntimeOptions["publish"];
  /** The kernel's ledger: a worker started on demand. */
  activated?(pluginId: string): void;
  /** Every plugin call the kernel answered (K1's sealed audit log takes this over). */
  audit?(caller: PluginCaller, action: string, ok: boolean): void;
  /** WASM plugins' kit surfaces (wasm-surfaces.ts): their mounts and events go there. */
  wasm?: WasmSurfaces;
  /** Guards `plugin-ui:*` IPC to internal Key shell/tab renderers. */
  isShell?(senderId: number): boolean;
}

/** The settings file main kept before the kernel's store (userData/plugin-settings.json), for
 *  `migratePluginSettings`: what is left after the import stays in it; an emptied file is
 *  renamed `plugin-settings.json.migrated`. */
export function legacySettingsFile(path: string) {
  return {
    read: () => (existsSync(path) ? readFileSync(path, "utf8") : undefined),
    write: (text: string) => writeFileSync(path, text, { mode: 0o600 }),
    retire: () => renameSync(path, `${path}.migrated`),
  };
}

export { mountableComponents, webviewEntries, type PluginSummary } from "./surfaces-manifest";

const IMAGE_TYPES: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif", ".svg": "image/svg+xml" };

export function startPluginHost(deps: PluginHostDeps, plugins: DevPlugin[]) {
  const sandboxes = new Set<ElectronSandbox>();
  const pool = new RendererPool((tier, _solo, label) => {
    const sandbox = new ElectronSandbox({ tier, label, preloadDir: deps.preloadDir });
    sandbox.workerError = (id, message) => deps.log?.(id, "error", message);
    sandboxes.add(sandbox);
    sandbox.onExit(() => sandboxes.delete(sandbox));
    return sandbox;
  }, deps.pool, { crashed: (_renderer, lost, reason) => runtime.lost(lost, reason) });
  const decide: KernelBridge = deps.kernel ?? new InterimKernel({
    manifest: (id) => runtime.manifest(id),
    run: deps.run,
    destructive: deps.destructive,
    pluginAction: (id, name, params) => runtime.runAction(id, name, params),
    pluginIds: () => runtime.pluginIds(),
  });
  const kernel: KernelBridge = {
    reply: async (caller, action, params, options) => {
      const reply = await decide.reply(caller, action, params, options);
      deps.audit?.(caller, action, reply.ok);
      return reply;
    },
  };
  const runtime: PluginRuntime = new PluginRuntime({ pool, kernel, channel: electronChannel, callBudgetMs: deps.callBudgetMs, stopAfterCrashes: deps.stopAfterCrashes, activated: deps.activated, log: deps.log, settings: deps.settings, net: deps.net, publish: deps.publish });
  const roots = new Map<string, string>();
  for (const plugin of plugins) {
    runtime.register(plugin);
    roots.set(plugin.manifest.id, plugin.root);
  }
  const webviews = new WebviewHost({ preloadDir: deps.preloadDir, packageRoot: (id) => roots.get(id), connect: (id, port) => runtime.connectPort(id, port) });

  const sinks = new WeakMap<WebContents, SurfaceSink>();
  const sinkOf = (contents: WebContents) => {
    let sink = sinks.get(contents);
    if (!sink) {
      const created: SurfaceSink = { send: (m) => !contents.isDestroyed() && contents.send("plugin-ui:message", m), alive: () => !contents.isDestroyed() };
      sinks.set(contents, created);
      const forget = () => { runtime.forget(created); deps.wasm?.forget(created); };
      contents.once("destroyed", forget);
      contents.on("did-start-navigation", (_e, _url, inPlace, isMainFrame) => { if (isMainFrame && !inPlace) forget(); });
      sink = created;
    }
    return sink;
  };
  const str = (v: unknown, max = 512) => typeof v === "string" && v.length > 0 && v.length <= max;
  const json = (v: unknown) => { try { return JSON.parse(JSON.stringify(v ?? null)); } catch { return null; } };

  const allowedSender = (sender: WebContents) => !deps.isShell || deps.isShell(sender.id);
  const requireUiSender = (sender: WebContents) => {
    if (!allowedSender(sender)) throw Error("Only a workspace shell may use plugin UI");
  };

  ipcMain.handle("plugin-ui:plugins", async (event): Promise<PluginSummary[]> => {
    requireUiSender(event.sender);
    return [...runtime.pluginIds().map((id) => {
      const m = runtime.manifest(id)!;
      return { id, name: m.name, version: m.version, contributes: m.contributes ?? {}, permissions: m.permissions ?? [] };
    }), ...(deps.wasm ? await deps.wasm.summaries() : [])];
  });
  ipcMain.on("plugin-ui:mount", (event, surface, pluginId, render, props) => {
    if (!allowedSender(event.sender)) return;
    if (deps.wasm && str(pluginId) && !runtime.manifest(pluginId) && deps.wasm.ownsPlugin(pluginId)) {
      if (str(surface) && str(render)) void deps.wasm.mount(surface, pluginId, render, json(props), sinkOf(event.sender));
      return;
    }
    const manifest = str(pluginId) ? runtime.manifest(pluginId) : undefined;
    if (!str(surface) || !manifest || !mountableComponents(manifest).has(render)) return;
    void runtime.mount(surface, pluginId, render, json(props), sinkOf(event.sender));
  });
  const wasmSurface = (surface: unknown, contents: WebContents) => !!deps.wasm && str(surface) && !!deps.wasm.surfacePlugin(surface as string, sinkOf(contents));
  ipcMain.on("plugin-ui:update", (event, surface, props) => {
    if (!allowedSender(event.sender)) return;
    if (wasmSurface(surface, event.sender)) return deps.wasm!.update(surface, sinkOf(event.sender), json(props));
    if (str(surface) && runtime.surfacePlugin(surface, sinkOf(event.sender))) runtime.update(surface, json(props));
  });
  ipcMain.on("plugin-ui:unmount", (event, surface) => {
    if (!allowedSender(event.sender)) return;
    if (wasmSurface(surface, event.sender)) return deps.wasm!.unmount(surface, sinkOf(event.sender));
    if (str(surface) && runtime.surfacePlugin(surface, sinkOf(event.sender))) runtime.unmount(surface);
  });
  ipcMain.on("plugin-ui:event", (event, surface, handler, args) => {
    if (!allowedSender(event.sender)) return;
    if (wasmSurface(surface, event.sender)) { if (str(handler, 128) && Array.isArray(args)) void deps.wasm!.event(surface, sinkOf(event.sender), handler, json(args)); return; }
    if (str(surface) && str(handler, 128) && Array.isArray(args)) runtime.event(surface, sinkOf(event.sender), handler, json(args));
  });
  ipcMain.handle("plugin-ui:action", (event, surface, name, params) => {
    requireUiSender(event.sender);
    return str(surface) && str(name, 256) ? runtime.surfaceAction(surface, sinkOf(event.sender), name, (json(params) ?? {}) as Record<string, unknown>) : { ok: false, error: { action: String(name), code: "invalid_params", message: "Bad action" } };
  });
  ipcMain.handle("plugin-ui:menu", (event, pluginId, name, params) => {
    requireUiSender(event.sender);
    const manifest = str(pluginId) ? runtime.manifest(pluginId) : undefined;
    // Only an action one of the plugin's own menu entries names.
    if (!manifest || !(manifest.contributes?.menus ?? []).some((m) => m.action === name)) return { ok: false, error: { action: String(name), code: "unknown_action", message: "Not a menu action of this plugin" } };
    return runtime.menuAction(pluginId, name, (json(params) ?? {}) as Record<string, unknown>);
  });
  ipcMain.handle("plugin-ui:settings", async (event, pluginId, values) => {
    requireUiSender(event.sender);
    const manifest = str(pluginId) ? runtime.manifest(pluginId) : undefined;
    if (!manifest || !deps.settings) return null;
    try {
      if (values !== undefined) {
        const clean = cleanSettings(manifest, json(values));
        if (clean && Object.keys(clean).length) return await deps.settings.set(pluginId, clean);
      }
      return await deps.settings.get(pluginId);
    } catch (error) {
      // The kernel refused a value (type, range, size): the form shows what is kept.
      deps.log?.(pluginId, "warn", `settings: ${(error as Error).message}`);
      return await deps.settings.get(pluginId).catch(() => null);
    }
  });
  ipcMain.on("plugin-ui:restart", (event, pluginId) => { if (allowedSender(event.sender) && str(pluginId) && runtime.manifest(pluginId)) runtime.restart(pluginId); });
  ipcMain.handle("plugin-ui:asset", async (event, pluginId, path) => {
    requireUiSender(event.sender);
    const root = str(pluginId) ? roots.get(pluginId) : undefined;
    const file = root && str(path) ? await packageFile(root, path) : undefined;
    const type = file && IMAGE_TYPES[extname(file).toLowerCase()];
    if (!file || !type || (await stat(file)).size > 2 * 1024 * 1024) return null;
    return `data:${type};base64,${(await readFile(file)).toString("base64")}`;
  });
  ipcMain.on("plugin-ui:webview", (event, op, id, payload) => {
    if (!allowedSender(event.sender) || !str(id)) return;
    const p = (payload ?? {}) as { pluginId?: string; entry?: string; bounds?: Electron.Rectangle; tokens?: Record<string, string> };
    const bounds = p.bounds && ["x", "y", "width", "height"].every((k) => Number.isFinite((p.bounds as unknown as Record<string, number>)[k])) ? { x: Math.round(p.bounds.x), y: Math.round(p.bounds.y), width: Math.max(0, Math.round(p.bounds.width)), height: Math.max(0, Math.round(p.bounds.height)) } : undefined;
    if (op === "close") webviews.close(id);
    else if (op === "move" && bounds) webviews.move(id, bounds);
    else if (op === "show" && bounds && str(p.pluginId) && str(p.entry)) {
      const manifest = runtime.manifest(p.pluginId!);
      const window = deps.window(event.sender);
      if (manifest && window && webviewEntries(manifest).has(p.entry!)) webviews.show(id, window, p.pluginId!, p.entry!, bounds, (json(p.tokens) ?? {}) as Record<string, string>);
    }
  });

  app.on("before-quit", () => { webviews.closeAll(); runtime.dispose(); pool.dispose(); });
  return { runtime, pool, sandboxes, webviews };
}
