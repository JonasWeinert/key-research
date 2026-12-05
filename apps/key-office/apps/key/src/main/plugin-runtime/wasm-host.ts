// K8: the WASM plugin host (crates/key-plugin-host), supervised by main and governed by the
// kernel. It runs each plugin's component under its safety limits with only the interfaces
// its grants allow. What a plugin reaches outside its sandbox arrives here as a `plugin.call`
// event and is decided by the kernel as `plugin:<id>`: actions through `KernelGate.reply`,
// network through `net.decide` and the host's own one-hop safe HTTP (net.ts, shared with JS
// workers' `key.net.fetch`). `<pluginId>.*` actions the
// kernel routes to `plugin` come back through `KernelGate.useRuntime`. The kernel's ledger
// turns plugins on and off and unloads idle instances; workspace hosts reach the
// `metadata.extractors` seam on the host's socket (KEY_PLUGIN_HOST_SOCKET).
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { ActionRunError, type ActionErrorCode, type ActionReply } from "../../shared/actions";
import type { Caller, FactBatch, HookResult, Verdict } from "../../shared/kernel";
import type { Manifest } from "@key/plugin-api";
import type { Node } from "../../../../../packages/plugin-ui/src/kit";
import { RustHost } from "../rust-bridge";
import type { SecretPlaced } from "../kernel/client";
import { PluginNet, type NetRequest, type NetResponse } from "./net";

/** The package folders under a packages root (each with a manifest.json). */
export function packageFolders(root: string): string[] {
  try {
    return readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory() && existsSync(join(root, e.name, "manifest.json"))).map((e) => join(root, e.name)).sort();
  } catch { return []; }
}

export interface WasmPluginInfo { id: string; sha256: string; dir: string; manifest: { id: string; name: string; contributes?: { browser?: unknown } } }

/** What the host needs from the kernel (KernelClient). */
export interface WasmKernel {
  invoke<T>(command: string, args?: Record<string, unknown>): Promise<T>;
  plugins(): Promise<{ plugins: { id: string; state: string }[] }>;
  onEvent(listener: (name: string, result?: unknown) => void): () => void;
}

/** What the host needs from the gate (KernelGate). */
export interface WasmGate {
  reply(caller: Caller, action: string, params: Record<string, unknown>, options?: { gesture?: boolean; workspaceId?: string }): Promise<ActionReply>;
  useRuntime(run: (pluginId: string, name: string, params: Record<string, unknown>) => Promise<unknown>, owns?: (pluginId: string) => boolean): void;
  useHooks?(run: (pluginId: string, hook: string, value: unknown) => Promise<HookResult>, owns?: (pluginId: string) => boolean): void;
}

export interface WasmHostOptions {
  executable: string;
  /** Package roots that pin their packages in `digests.json`: plugins/packages (Key's own). */
  packages: string[];
  /** Third-party WASM packages from developer folders, each with the digest the kernel pinned
   *  when it was first loaded (dev-loader.ts `pinDevPackages`, K7). */
  devPackages?: { root: string; pin: string }[];
  /** The extractor socket for workspace hosts. */
  socket?: string;
  kernel: WasmKernel;
  gate: WasmGate;
  log?(pluginId: string, level: string, message: string): void;
  crashed?(pluginId: string, message: string, quarantined: boolean): void;
}

interface PluginCall { call: number; pluginId: string; kind: string; action?: string; params?: Record<string, unknown>; request?: NetRequest; name?: string }

type Reply = { ok: true; result: unknown } | { ok: false; code: string; message: string };

/** Where the host serves the extractor socket: under `userData`, or, when that path is past
 *  the 104 bytes a Unix socket's path may have (SUN_LEN; a deep profile folder), in a folder of
 *  its own (the host makes the socket's folder private) named after `userData` in the temp
 *  folder, or in /tmp when that is deep too. A host that cannot open its socket does not start. */
export function extractorSocket(userData: string): string {
  const fits = (path: string) => Buffer.byteLength(path) < 104;
  const at = join(userData, "plugin-host", "extract.sock");
  if (fits(at)) return at;
  const folder = `key-plugin-host-${createHash("sha256").update(userData).digest("hex").slice(0, 16)}`;
  const temp = join(tmpdir(), folder, "extract.sock");
  return fits(temp) ? temp : join("/tmp", folder, "extract.sock");
}

export class WasmPluginHost {
  private host?: RustHost;
  private ids = new Set<string>();
  private stopEvents?: () => void;
  /** The `net` service: the kernel decides each hop, this process fetches it. */
  readonly net: PluginNet;
  constructor(private readonly options: WasmHostOptions) {
    this.net = new PluginNet({
      decide: (pluginId, url) => this.options.kernel.invoke<Verdict>("net.decide", { pluginId, url }),
      place: (pluginId, url, secret) => this.options.kernel.invoke<SecretPlaced>("secrets.plugin.place", { pluginId, url, secret }),
      hop: (pluginId, request) => this.invoke<{ ok: true; result: NetResponse & { location?: string } } | { ok: false; code: string; message: string }>("net.fetch", { pluginId, request }),
      // Each hop's bytes go on the plugin's account in the kernel's ledger.
      book: (pluginId, bytes) => void this.options.kernel.invoke("scheduler.report", { reports: [{ kind: "usage", plugin: pluginId, usage: { cpuMs: 0, wallMs: 0, netBytes: bytes, tokens: 0 } }] }).catch(() => undefined),
    });
  }
  /** Whether the process that fetches for plugins is up. */
  running(): boolean { return !!this.host; }

  available(): boolean { return existsSync(this.options.executable); }
  owns(pluginId: string): boolean { return this.ids.has(pluginId); }

  private starting?: Promise<{ plugins: WasmPluginInfo[]; issues: string[] }>;
  /** Starts the process, learns its verified packages, mirrors the kernel's state into it and
   *  takes the `<pluginId>.*` route for them. Returns the packages and their problems. */
  start(): Promise<{ plugins: WasmPluginInfo[]; issues: string[] }> {
    this.starting ??= this.begin();
    return this.starting;
  }

  /** The packages' manifests once the host started (none when it did not). */
  async manifests(): Promise<Manifest[]> {
    const started = await this.starting?.catch(() => undefined);
    return (started?.plugins ?? []).map((p) => p.manifest as unknown as Manifest);
  }

  /** Whether the kernel has the plugin on. */
  async enabled(pluginId: string): Promise<boolean> {
    const { plugins } = await this.options.kernel.plugins();
    const state = plugins.find((p) => p.id === pluginId)?.state;
    return !!state && state !== "disabled" && state !== "declared";
  }

  /** A kit surface's tree (world `ui-plugin`), checked against the kit by the host. */
  async render(pluginId: string, surface: string, component: string, props: unknown): Promise<Node | null> {
    const reply = await this.invoke<Reply>("ui.render", { pluginId, surface, component, props: props ?? null });
    if (!reply.ok) throw new ActionRunError({ action: `${pluginId}.ui.render`, code: (reply.code as ActionErrorCode) ?? "execution_failed", message: reply.message });
    return reply.result as Node | null;
  }

  /** A handler in a surface's tree fired: the surface's next tree. */
  async uiEvent(pluginId: string, surface: string, handler: string, args: unknown[]): Promise<Node | null> {
    const reply = await this.invoke<Reply>("ui.event", { pluginId, surface, handler, args });
    if (!reply.ok) throw new ActionRunError({ action: `${pluginId}.ui.event`, code: (reply.code as ActionErrorCode) ?? "execution_failed", message: reply.message });
    return reply.result as Node | null;
  }

  private async begin(): Promise<{ plugins: WasmPluginInfo[]; issues: string[] }> {
    if (this.options.socket) mkdirSync(dirname(this.options.socket), { recursive: true, mode: 0o700 });
    const args = [...this.options.packages.flatMap((p) => ["--packages", p]), ...(this.options.devPackages ?? []).flatMap((p) => ["--package", p.root, "--pin", p.pin])];
    if (this.options.socket) args.push("--socket", this.options.socket);
    this.host = new RustHost({
      executable: this.options.executable, args, label: "Plugin host",
      onEvent: (name, result) => void this.onEvent(name, result),
      // A restarted host has lost its instances and state: mirror the kernel again.
      onExit: () => { this.synced = false; },
    });
    const listed = await this.host.invoke<{ plugins: WasmPluginInfo[]; issues: string[] }>("plugins.list", {});
    this.ids = new Set(listed.plugins.map((p) => p.id));
    await this.sync();
    this.options.gate.useRuntime((pluginId, name, params) => this.run(pluginId, name, params), (id) => this.owns(id));
    // K6: before-hooks run in the plugin; facts its filters matched are handed over in order.
    this.options.gate.useHooks?.((pluginId, hook, value) => this.hook(pluginId, hook, value), (id) => this.owns(id));
    this.stopEvents = this.options.kernel.onEvent((name, result) => {
      if (name === "events.wake") {
        const { plugin } = (result ?? {}) as { plugin?: string };
        if (plugin && this.owns(plugin)) void this.drain(plugin);
        return;
      }
      if (name !== "plugin.stateChanged") return;
      const { id, state } = (result ?? {}) as { id?: string; state?: string };
      if (!id || !this.owns(id)) return;
      if (state === "idle") void this.invoke("plugins.unload", { id });
      else void this.invoke("plugins.set", { id, enabled: state !== "disabled" });
    });
    return listed;
  }

  private synced = false;
  /** The kernel's on/off state and safety limits for every package. */
  private async sync(): Promise<void> {
    const { plugins } = await this.options.kernel.plugins();
    const state = new Map(plugins.map((p) => [p.id, p.state]));
    for (const id of this.ids) {
      const s = state.get(id);
      await this.host!.invoke("plugins.set", { id, enabled: !!s && s !== "disabled" && s !== "declared" });
      const { limits } = await this.options.kernel.invoke<{ limits: { callMs: number; memoryMb: number } }>("plugins.limits", { id }).catch(() => ({ limits: undefined as never }));
      if (limits && (limits.callMs > 5000 || limits.memoryMb > 32)) await this.host!.invoke("plugins.limits", { id, ...limits });
    }
    this.synced = true;
  }

  private async invoke<T>(command: string, args: Record<string, unknown>): Promise<T> {
    if (!this.host) throw new Error("The plugin host is not running");
    if (!this.synced && command !== "calls.reply") await this.sync();
    return this.host.invoke<T>(command, args);
  }

  /** A `<pluginId>.*` action the kernel approved. */
  async run(pluginId: string, name: string, params: Record<string, unknown>): Promise<unknown> {
    const reply = await this.invoke<Reply>("actions.run", { pluginId, action: name, params });
    if (!reply.ok) throw new ActionRunError({ action: name, code: (reply.code as ActionErrorCode) ?? "execution_failed", message: reply.message });
    return reply.result;
  }

  /** A before-hook in a WASM listener (out-of-process listeners never act after). */
  async hook(pluginId: string, hook: string, value: unknown): Promise<HookResult> {
    const reply = await this.invoke<Reply>("hooks.run", { pluginId, hook, value }).catch((error) => ({ ok: false as const, code: "execution_failed", message: error instanceof Error ? error.message : String(error) }));
    return reply.ok ? (reply.result as HookResult) : { kind: "error", message: reply.message };
  }

  /** One step of the plugin's own data upgrade (its `data-upgrade` export; upgrades.ts). */
  async upgradeRecord(pluginId: string, version: number, value: unknown): Promise<unknown> {
    const reply = await this.invoke<Reply>("data.upgrade", { pluginId, version, record: value ?? null });
    if (!reply.ok) throw new ActionRunError({ action: `${pluginId}.upgrade`, code: (reply.code as ActionErrorCode) ?? "execution_failed", message: reply.message });
    return reply.result;
  }

  private draining = new Map<string, Promise<void>>();
  /** Hands a woken plugin its unread facts, acknowledging each batch it took. */
  drain(pluginId: string): Promise<void> {
    const running = this.draining.get(pluginId);
    if (running) return running;
    const run = (async () => {
      for (let round = 0; round < 50; round++) {
        const batch = await this.options.kernel.invoke<FactBatch>("events.read", { consumer: pluginId, limit: 100 });
        if (!batch.events.length) return;
        const reply = await this.invoke<Reply>("events.deliver", { pluginId, events: batch.events });
        if (!reply.ok) return; // not acknowledged: handed again after a restart
        await this.options.kernel.invoke("events.ack", { consumer: pluginId, cursor: batch.cursor });
        if (!batch.more) return;
      }
    })().catch(() => undefined).finally(() => this.draining.delete(pluginId));
    this.draining.set(pluginId, run);
    return run;
  }

  /** Raises a plugin's safety limits (the kernel checks they are not below the defaults). */
  async setLimits(id: string, limits: { callMs: number; memoryMb: number }): Promise<void> {
    await this.options.kernel.invoke("plugins.limits.set", { id, ...limits });
    await this.invoke("plugins.limits", { id, ...limits });
  }

  /** Every turned-on extractor's proposals for a page snapshot (the add-on's capabilities). */
  extract(snapshot: Record<string, unknown>): Promise<{ proposals: unknown[]; errors: unknown[] }> {
    return this.invoke("extract.page", { snapshot });
  }

  status(): Promise<unknown> { return this.invoke("host.status", {}); }

  async stop(): Promise<void> {
    this.stopEvents?.();
    await this.host?.shutdown();
    this.host = undefined;
  }

  private async onEvent(name: string, result: unknown): Promise<void> {
    const r = (result ?? {}) as Record<string, unknown>;
    if (name === "plugin.call") {
      const call = r as unknown as PluginCall;
      const reply = await this.answer(call).catch((error) => ({ ok: false as const, code: "execution_failed", message: error instanceof Error ? error.message : String(error) }));
      await this.host?.invoke("calls.reply", { call: call.call, ...(reply.ok ? { ok: true, result: reply.result } : { ok: false, code: reply.code, message: reply.message }) }).catch(() => undefined);
    } else if (name === "plugin.usage") {
      void this.options.kernel.invoke("plugins.usage", { id: r.pluginId, wallMs: r.wallMs, memoryBytes: r.memoryBytes, ok: r.ok }).catch(() => undefined);
    } else if (name === "plugin.log") {
      this.options.log?.(String(r.pluginId), String(r.level), String(r.message));
    } else if (name === "plugin.crashed") {
      this.options.crashed?.(String(r.pluginId), String(r.message), r.quarantined === true);
    }
  }

  /** One request a plugin made, decided by the kernel as `plugin:<id>`. */
  private async answer(call: PluginCall): Promise<Reply> {
    const caller: Caller = { kind: "plugin", pluginId: call.pluginId };
    if (call.kind === "action" && call.action) {
      const reply = await this.options.gate.reply(caller, call.action, call.params ?? {});
      return reply.ok ? { ok: true, result: reply.result } : { ok: false, code: reply.error.code, message: reply.error.message };
    }
    if (call.kind === "net" && call.request) return this.net.fetch(call.pluginId, call.request);
    // Only whether one of its own secrets is set (kernel.secrets per plugin; false without the grant).
    if (call.kind === "secrets.has") {
      const { has } = await this.options.kernel.invoke<{ has: boolean }>("secrets.plugin.has", { pluginId: call.pluginId, name: call.name ?? "" });
      return { ok: true, result: has };
    }
    return { ok: false, code: "invalid_params", message: `Unknown plugin request ${call.kind}` };
  }
}
