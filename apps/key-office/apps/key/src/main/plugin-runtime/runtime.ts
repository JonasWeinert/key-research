// Main's router for sandboxed JS plugins (plugins.md §3.3). It places a plugin in the pool,
// gives its worker one port, and on that port:
//   - stamps every call with the caller `plugin:<id>` and hands it to the kernel;
//   - relays the plugin's UI patches to the window that mounted the surface, and that
//     window's events back (the window never talks to the worker itself);
//   - runs the plugin's own actions in its worker under a wall-time budget.
// A crashed renderer's plugins re-activate on demand: surfaces still mounted are mounted again.
import type { Manifest } from "@key/plugin-api";
import type { FromPlugin, Patch, PluginEvent, ToPlugin } from "../../../../../packages/plugin-ui/src/protocol";
import type { HookResult } from "../../shared/kernel";
import { pluginCaller, type KernelBridge, type KernelReply } from "./kernel-bridge";
import type { RendererPool, Tier } from "./pool";
import { serviceCall, type PluginSettingsStore, type ServiceDeps } from "./services";

export type { PluginSettingsStore } from "./services";

/** A port as both ends use it (Electron's MessagePortMain, Node's MessagePort in tests). */
export interface PortEnd {
  post(message: unknown): void;
  listen(handler: (message: unknown) => void): void;
  close(): void;
}
export interface PortPair {
  /** Main's end. */
  main: PortEnd;
  /** The end transferred to the worker (opaque to the runtime). */
  remote: unknown;
}

export interface PluginPackage {
  manifest: Manifest;
  tier: Tier;
  /** The worker bundle's source (the manifest's `runtime.entry`, built). */
  bundle: string;
}

/** Where a mounted surface's patches go: a window's renderer. */
export interface SurfaceSink {
  send(message: SurfaceMessage): void;
  alive(): boolean;
}
export type SurfaceMessage =
  | { t: "patch"; surface: string; patches: Patch[] }
  | { t: "error"; surface: string; message: string }
  | { t: "state"; surface: string; state: "starting" | "running" | "restarting" | "stopped"; message?: string }
  /** A value the surface committed (a column type's editor). */
  | { t: "value"; surface: string; value: unknown; done: boolean };

/** The setting names a plugin's pages declare; values for anything else are dropped. */
export function settingNames(manifest: Manifest): Set<string> {
  return new Set((manifest.contributes?.settings ?? []).flatMap((page) => Object.keys((page.schema.properties ?? {}) as object)));
}
export function cleanSettings(manifest: Manifest, values: unknown): Record<string, unknown> | undefined {
  if (!values || typeof values !== "object" || Array.isArray(values)) return undefined;
  const names = settingNames(manifest);
  const kept = Object.fromEntries(Object.entries(values).filter(([k, v]) => names.has(k) && (v === null || ["string", "number", "boolean"].includes(typeof v)) && (typeof v !== "string" || v.length <= 4000)));
  return kept;
}

export interface RuntimeOptions {
  pool: RendererPool;
  kernel: KernelBridge;
  channel(): PortPair;
  /** Wall time for one call into the plugin (activation, an action). */
  callBudgetMs?: number;
  log?(pluginId: string, level: string, message: string): void;
  /** Each plugin's own settings values (its `contributes.settings` pages), kept by the kernel. */
  settings?: PluginSettingsStore;
  /** `key.net.fetch` (the kernel's net service; the WASM plugin host's safe HTTP). */
  net?: ServiceDeps["net"];
  /** `key.events.publish`: the plugin's own facts on the bus. */
  publish?: ServiceDeps["publish"];
  /** Crashes in the window after which a plugin is stopped rather than restarted. */
  stopAfterCrashes?: number;
  /** A worker started (on demand): the kernel's ledger marks the plugin active. */
  activated?(pluginId: string): void;
}

interface Connection {
  pluginId: string;
  port: PortEnd;
  ready: Promise<void>;
  pending: Map<number, { resolve(reply: KernelReply): void; timer: ReturnType<typeof setTimeout> }>;
  closed: boolean;
}
interface MountedSurface { pluginId: string; sink: SurfaceSink; render: string; props: unknown }

export class PluginRuntime {
  private packages = new Map<string, PluginPackage>();
  private connections = new Map<string, Connection>();
  private surfaces = new Map<string, MountedSurface>();
  private crashTimes = new Map<string, number[]>();
  private stopped = new Set<string>();
  private off = new Set<string>();
  private seq = 0;
  private readonly budget: number;

  constructor(private readonly options: RuntimeOptions) {
    this.budget = options.callBudgetMs ?? 30_000;
  }

  register(pkg: PluginPackage) {
    if (pkg.manifest.runtime.kind !== "jsWorker") throw new Error(`${pkg.manifest.id} is not a JS worker plugin`);
    this.packages.set(pkg.manifest.id, pkg);
    this.stopped.delete(pkg.manifest.id);
  }
  unregister(pluginId: string) {
    this.stop(pluginId);
    this.packages.delete(pluginId);
    for (const [id, surface] of [...this.surfaces]) if (surface.pluginId === pluginId) this.surfaces.delete(id);
  }
  manifest = (pluginId: string) => this.packages.get(pluginId)?.manifest;
  pluginIds = () => [...this.packages.keys()];
  running = (pluginId: string) => this.connections.has(pluginId);

  /** Starts the plugin's worker (once) and waits for it to say it is ready. */
  activate(pluginId: string): Promise<void> {
    const existing = this.connections.get(pluginId);
    if (existing) return existing.ready;
    const pkg = this.packages.get(pluginId);
    if (!pkg) return Promise.reject(new Error(`No plugin ${pluginId}`));
    if (this.stopped.has(pluginId)) return Promise.reject(new Error(`${pkg.manifest.name} stopped after repeated crashes`));
    const renderer = this.options.pool.place(pluginId, pkg.tier);
    const { main, remote } = this.options.channel();
    let ready!: () => void, failed!: (e: Error) => void;
    const connection: Connection = { pluginId, port: main, ready: new Promise<void>((res, rej) => { ready = res; failed = rej; }), pending: new Map(), closed: false };
    connection.ready.catch(() => {});
    this.connections.set(pluginId, connection);
    const timer = setTimeout(() => {
      failed(new Error(`${pkg.manifest.name} did not start within ${this.budget} ms`));
      this.overrun(pluginId);
    }, this.budget);
    main.listen((message) => this.received(connection, message as FromPlugin, () => { clearTimeout(timer); ready(); this.options.activated?.(pluginId); }));
    renderer.process.load(pluginId, pkg.bundle, remote).then(
      () => main.post({ t: "activate", plugin: { id: pluginId, version: pkg.manifest.version } } satisfies ToPlugin),
      (error) => { clearTimeout(timer); failed(error instanceof Error ? error : new Error(String(error))); this.disconnect(pluginId); this.options.pool.release(pluginId); },
    );
    return connection.ready;
  }

  /** Mounts a plugin component (`ui: {kind: "tree", render}`) for a window. */
  async mount(surface: string, pluginId: string, render: string, props: unknown, sink: SurfaceSink) {
    this.surfaces.get(surface) && this.unmount(surface);
    this.surfaces.set(surface, { pluginId, sink, render, props });
    sink.send({ t: "state", surface, state: "starting" });
    try {
      await this.activate(pluginId);
    } catch (error) {
      sink.send({ t: "state", surface, state: "stopped", message: (error as Error).message });
      return;
    }
    if (this.surfaces.get(surface)?.sink !== sink) return;
    sink.send({ t: "state", surface, state: "running" });
    this.connections.get(pluginId)?.port.post({ t: "ui.mount", surface, render, props } as ToPlugin);
  }
  update(surface: string, props: unknown) {
    const mounted = this.surfaces.get(surface);
    if (!mounted) return;
    mounted.props = props;
    this.connections.get(mounted.pluginId)?.port.post({ t: "ui.update", surface, props } as ToPlugin);
  }
  unmount(surface: string) {
    const mounted = this.surfaces.get(surface);
    if (!mounted) return;
    this.surfaces.delete(surface);
    this.connections.get(mounted.pluginId)?.port.post({ t: "ui.unmount", surface } as ToPlugin);
  }
  /** An event from the window that mounted the surface (and only that window). */
  event(surface: string, sink: SurfaceSink, handler: string, args: unknown[]) {
    const mounted = this.surfaces.get(surface);
    if (!mounted || mounted.sink !== sink || typeof handler !== "string" || !Array.isArray(args)) return;
    this.connections.get(mounted.pluginId)?.port.post({ t: "ui.event", surface, handler, args } as ToPlugin);
  }
  /** Which plugin a surface belongs to (for the shell's direct `Button.action` calls). */
  surfacePlugin(surface: string, sink: SurfaceSink) {
    const mounted = this.surfaces.get(surface);
    return mounted && mounted.sink === sink ? mounted.pluginId : undefined;
  }
  /** Drops every surface a window mounted (it closed or reloaded). */
  forget(sink: SurfaceSink) {
    for (const [id, surface] of [...this.surfaces]) if (surface.sink === sink) this.unmount(id);
  }

  /** One request to the plugin's worker, answered with `action.result`: starts the worker on
   *  demand; past the call budget the worker is stopped (an overrun counts as a crash). With
   *  `answerWithinMs` (a hook's budget), the caller hears an error at that point while the
   *  worker keeps the rest of the call budget before it is stopped. */
  private async request(pluginId: string, action: string, what: string, message: (id: number) => ToPlugin, answerWithinMs?: number): Promise<KernelReply> {
    try {
      await this.activate(pluginId);
    } catch (error) {
      return { ok: false, error: { action, code: "target_unavailable", message: (error as Error).message } };
    }
    const connection = this.connections.get(pluginId);
    if (!connection) return { ok: false, error: { action, code: "target_unavailable", message: "The plugin stopped" } };
    const id = ++this.seq;
    return new Promise<KernelReply>((resolve) => {
      let answered = false;
      const answer = (reply: KernelReply) => { if (!answered) { answered = true; clearTimeout(early); resolve(reply); } };
      const early = answerWithinMs !== undefined && answerWithinMs < this.budget
        ? setTimeout(() => answer({ ok: false, error: { action, code: "execution_failed", message: `${what} ran longer than ${answerWithinMs} ms` } }), answerWithinMs)
        : undefined;
      const timer = setTimeout(() => {
        connection.pending.delete(id);
        answer({ ok: false, error: { action, code: "execution_failed", message: `${what} ran longer than ${this.budget} ms; the plugin was stopped` } });
        this.overrun(pluginId);
      }, this.budget);
      connection.pending.set(id, { resolve: answer, timer });
      connection.port.post(message(id));
    });
  }

  /** Runs one of the plugin's own actions in its worker. */
  runAction(pluginId: string, name: string, params: unknown): Promise<KernelReply> {
    const action = `${pluginId}.${name}`;
    return this.request(pluginId, action, action, (id) => ({ t: "action.run", id, name, params } as ToPlugin));
  }

  /** Delivers facts the plugin subscribes to (K6) to its worker, starting it on demand; resolves
   *  once its handlers ran (the caller then acknowledges them to the kernel). */
  deliverEvents(pluginId: string, events: PluginEvent[]): Promise<KernelReply> {
    return this.request(pluginId, `${pluginId}.events`, `${pluginId}'s event handlers`, (id) => ({ t: "events", id, events } as ToPlugin));
  }

  /** A before-hook in the plugin's worker (K6), as the kernel's `HookResult`, on par with K8's
   *  WASM listeners: only hooks its manifest registers; a hook without a handler passes the
   *  value on; an error, a refusal to start or an answer later than `budgetMs` (the hook's
   *  budget, from `hooks.begin`) is `error`, which the kernel judges (skipped, or a veto for a
   *  fail-closed hook). The worker keeps the rest of its call budget before it is stopped. */
  async runHook(pluginId: string, hook: string, value: unknown, budgetMs?: number): Promise<HookResult> {
    const manifest = this.manifest(pluginId);
    if (!manifest) return { kind: "error", message: `No plugin ${pluginId}` };
    if (!(manifest.hooks ?? []).some((h) => h.hook === hook)) return { kind: "error", message: `${manifest.name} does not register the hook ${hook}` };
    if (this.off.has(pluginId)) return { kind: "error", message: `${manifest.name} is turned off` };
    const reply = await this.request(pluginId, `${pluginId}.hooks`, `${manifest.name}'s ${hook} hook`, (id) => ({ t: "hook", id, hook, value: (value ?? null) as never } as ToPlugin), budgetMs);
    if (!reply.ok) return { kind: "error", message: reply.error.message };
    const answer = reply.result as { kind?: unknown; value?: unknown; reason?: unknown } | null;
    if (answer?.kind === "next" || answer?.kind === "answer") return { kind: answer.kind, value: answer.value ?? null };
    if (answer?.kind === "veto") return { kind: "veto", reason: String(answer.reason ?? "") };
    return { kind: "error", message: `${manifest.name} answered the ${hook} hook with something that is not a hook answer` };
  }

  /** One step of the plugin's own data upgrade in its worker: `value` as stored at `version`,
   *  at `version + 1` (plugin-runtime/upgrades.ts writes it back through the store). */
  async upgradeRecord(pluginId: string, version: number, value: unknown): Promise<unknown> {
    const reply = await this.request(pluginId, `${pluginId}.upgrade`, `${pluginId}'s data upgrade`, (id) => ({ t: "upgrade", id, version, value: (value ?? null) as never } as ToPlugin));
    if (!reply.ok) throw new Error(reply.error.message);
    return reply.result;
  }

  private received(connection: Connection, message: FromPlugin, ready: () => void) {
    if (connection.closed || !message || typeof message !== "object") return;
    const { pluginId } = connection;
    switch (message.t) {
      case "ready":
        ready();
        return;
      case "call":
        if (typeof message.id !== "number") return;
        void this.call(pluginId, String(message.method), message.params).then((reply) => {
          if (connection.closed) return;
          connection.port.post((reply.ok ? { t: "reply", id: message.id, ok: true, result: reply.result ?? null } : { t: "reply", id: message.id, ok: false, error: { code: reply.error.code, message: reply.error.message } }) as ToPlugin);
        });
        return;
      case "log":
        this.options.log?.(pluginId, String(message.level), String(message.message).slice(0, 4000));
        return;
      case "ui.commit":
      case "ui.error": {
        const mounted = this.surfaces.get(message.surface);
        // A plugin may only draw into its own surfaces.
        if (!mounted || mounted.pluginId !== pluginId || !mounted.sink.alive()) return;
        if (message.t === "ui.commit") mounted.sink.send({ t: "patch", surface: message.surface, patches: message.patches });
        else mounted.sink.send({ t: "error", surface: message.surface, message: String(message.message).slice(0, 2000) });
        return;
      }
      case "ui.value": {
        const mounted = this.surfaces.get(message.surface);
        if (!mounted || mounted.pluginId !== pluginId || !mounted.sink.alive()) return;
        let value: unknown;
        try { value = JSON.parse(JSON.stringify(message.value ?? null)); } catch { return; }
        mounted.sink.send({ t: "value", surface: message.surface, value, done: message.done !== false });
        return;
      }
      case "action.result": {
        const waiting = connection.pending.get(message.id);
        if (!waiting) return;
        connection.pending.delete(message.id);
        clearTimeout(waiting.timer);
        waiting.resolve(message.ok ? { ok: true, result: message.result } : { ok: false, error: { action: pluginId, code: "execution_failed", message: String(message.error?.message) } });
        return;
      }
    }
  }

  /** Connects another runtime's port as this plugin (a webview): the same calls and logs as
   *  a worker's port. Returns its disconnect. */
  connectPort(pluginId: string, port: PortEnd): () => void {
    let closed = false;
    port.listen((raw) => {
      const message = raw as FromPlugin;
      if (closed || !message || typeof message !== "object") return;
      if (message.t === "log") this.options.log?.(pluginId, String(message.level), String(message.message).slice(0, 4000));
      if (message.t !== "call" || typeof message.id !== "number") return;
      void this.call(pluginId, String(message.method), message.params).then((reply) => {
        if (!closed) port.post(reply.ok ? { t: "reply", id: message.id, ok: true, result: reply.result ?? null } : { t: "reply", id: message.id, ok: false, error: { code: reply.error.code, message: reply.error.message } });
      });
    });
    return () => { closed = true; port.close(); };
  }

  /** A shell control's direct action (`Button.action`): run as the plugin, from a gesture. */
  surfaceAction(surface: string, sink: SurfaceSink, name: string, params: Record<string, unknown>): Promise<KernelReply> {
    const pluginId = this.surfacePlugin(surface, sink);
    if (!pluginId) return Promise.resolve({ ok: false, error: { action: name, code: "target_unavailable", message: "No such surface" } });
    return this.options.kernel.reply(pluginCaller(pluginId), name, params, { gesture: true, ...(typeof params.workspaceId === "string" ? { workspaceId: params.workspaceId } : {}) });
  }

  /** A menu entry the plugin declared, chosen by the person. */
  menuAction(pluginId: string, name: string, params: Record<string, unknown>): Promise<KernelReply> {
    if (!this.packages.has(pluginId)) return Promise.resolve({ ok: false, error: { action: name, code: "unknown_action", message: `No plugin ${pluginId}` } });
    return this.options.kernel.reply(pluginCaller(pluginId), name, params, { gesture: true, ...(typeof params.workspaceId === "string" ? { workspaceId: params.workspaceId } : {}) });
  }

  /** A worker's API call, as this plugin: `actions.run` goes to the kernel; `data.*`,
   *  `events.*`, `settings.*` and `net.fetch` are the kernel's services (services.ts). */
  private async call(pluginId: string, method: string, params: unknown): Promise<KernelReply> {
    const service = await serviceCall(
      { kernel: this.options.kernel, manifest: this.manifest, settings: this.options.settings, net: this.options.net, publish: this.options.publish },
      pluginId, method, params,
    );
    if (service) return service;
    if (method !== "actions.run") return { ok: false, error: { action: method, code: "unknown_action", message: `The kernel has no method ${method}` } };
    const p = params as { name?: unknown; params?: unknown } | null;
    const args = p?.params ?? {};
    if (!p || typeof p !== "object" || typeof p.name !== "string" || !args || typeof args !== "object" || Array.isArray(args)) return { ok: false, error: { action: method, code: "invalid_params", message: "actions.run takes {name, params}" } };
    const record = args as Record<string, unknown>;
    return this.options.kernel.reply(pluginCaller(pluginId), p.name, record, typeof record.workspaceId === "string" ? { workspaceId: record.workspaceId } : {});
  }

  private disconnect(pluginId: string) {
    const connection = this.connections.get(pluginId);
    if (!connection) return;
    connection.closed = true;
    this.connections.delete(pluginId);
    for (const [id, waiting] of connection.pending) {
      clearTimeout(waiting.timer);
      waiting.resolve({ ok: false, error: { action: pluginId, code: "target_unavailable", message: "The plugin stopped" } });
      connection.pending.delete(id);
    }
    connection.port.close();
  }

  /** Unloads a plugin's worker (switched off, or idle). */
  stop(pluginId: string) {
    this.disconnect(pluginId);
    this.options.pool.release(pluginId);
  }

  /** A call overran its budget: the worker is terminated and the overrun counts as a crash. */
  private overrun(pluginId: string) {
    this.options.pool.recordCrash(pluginId);
    this.lost([pluginId], "overrun");
    this.options.pool.release(pluginId);
  }

  /** The pool lost these plugins' workers (renderer crash); surfaces re-mount on demand. */
  lost(pluginIds: string[], reason: string) {
    const now = Date.now();
    for (const pluginId of pluginIds) {
      this.disconnect(pluginId);
      const recent = (this.crashTimes.get(pluginId) ?? []).filter((t) => now - t < this.options.pool.options.crashWindowMs);
      recent.push(now);
      this.crashTimes.set(pluginId, recent);
      const stop = recent.length >= (this.options.stopAfterCrashes ?? 3);
      if (stop) this.stopped.add(pluginId);
      const name = this.packages.get(pluginId)?.manifest.name ?? pluginId;
      for (const [id, surface] of [...this.surfaces]) {
        if (surface.pluginId !== pluginId || !surface.sink.alive()) continue;
        if (stop) surface.sink.send({ t: "state", surface: id, state: "stopped", message: `${name} stopped after repeated crashes (${reason})` });
        else {
          surface.sink.send({ t: "state", surface: id, state: "restarting" });
          void this.mount(id, pluginId, surface.render, surface.props, surface.sink);
        }
      }
    }
  }

  /** Plugins with a running worker. */
  runningIds = () => [...this.connections.keys()];
  /** Whether a window shows one of the plugin's surfaces. */
  shown = (pluginId: string) => [...this.surfaces.values()].some((s) => s.pluginId === pluginId && s.sink.alive());

  /** The kernel's ledger unloaded the plugin after idling. A plugin a window still shows keeps
   *  running (and is reported active again); any other is unloaded, to start on demand. */
  idle(pluginId: string): boolean {
    if (!this.connections.has(pluginId)) return false;
    if (this.shown(pluginId)) {
      this.options.activated?.(pluginId);
      return false;
    }
    this.stop(pluginId);
    return true;
  }

  /** The person turned the plugin off: its worker ends and its surfaces say so. */
  turnedOff(pluginId: string) {
    this.stop(pluginId);
    this.stopped.add(pluginId);
    this.off.add(pluginId);
    const name = this.packages.get(pluginId)?.manifest.name ?? pluginId;
    for (const [id, surface] of [...this.surfaces]) if (surface.pluginId === pluginId && surface.sink.alive()) surface.sink.send({ t: "state", surface: id, state: "stopped", message: `${name} is turned off.` });
  }

  /** Lets a stopped plugin start again (the person chose Restart). */
  isTurnedOff = (pluginId: string) => this.off.has(pluginId);
  restart(pluginId: string) {
    this.stopped.delete(pluginId);
    this.off.delete(pluginId);
    this.crashTimes.delete(pluginId);
    for (const [id, surface] of [...this.surfaces]) if (surface.pluginId === pluginId) void this.mount(id, pluginId, surface.render, surface.props, surface.sink);
  }

  dispose() {
    for (const id of [...this.connections.keys()]) this.stop(id);
    this.surfaces.clear();
  }
}
