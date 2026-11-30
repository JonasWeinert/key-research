// K8: the WASM plugin host (crates/key-plugin-host), supervised by main and governed by the
// kernel. It runs each plugin's component under its safety limits with only the interfaces
// its grants allow. What a plugin reaches outside its sandbox arrives here as a `plugin.call`
// event and is decided by the kernel as `plugin:<id>`: actions through `KernelGate.reply`,
// network through `net.decide` and this file's bounded fetch. `<pluginId>.*` actions the
// kernel routes to `plugin` come back through `KernelGate.useRuntime`. The kernel's ledger
// turns plugins on and off and unloads idle instances; workspace hosts reach the
// `metadata.extractors` seam on the host's socket (KEY_PLUGIN_HOST_SOCKET).
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { ActionRunError, type ActionErrorCode, type ActionReply } from "../../shared/actions";
import type { Caller, FactBatch, HookResult, Verdict } from "../../shared/kernel";
import { RustHost } from "../rust-bridge";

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
  /** Package roots: plugins/packages (Key's own) and any developer folders of WASM packages. */
  packages: string[];
  /** The extractor socket for workspace hosts. */
  socket?: string;
  kernel: WasmKernel;
  gate: WasmGate;
  /** The bounded fetch behind the `net` service (tests replace it). */
  fetch?: typeof fetch;
  log?(pluginId: string, level: string, message: string): void;
  crashed?(pluginId: string, message: string, quarantined: boolean): void;
}

interface PluginCall { call: number; pluginId: string; kind: string; action?: string; params?: Record<string, unknown>; request?: NetRequest; name?: string }
interface NetRequest { method: string; url: string; headers: { name: string; value: string }[]; body?: string | null; secret?: unknown }

const MAX_RESPONSE = 8 * 1024 * 1024;
const MAX_REDIRECTS = 5;

type Reply = { ok: true; result: unknown } | { ok: false; code: string; message: string };

export class WasmPluginHost {
  private host?: RustHost;
  private ids = new Set<string>();
  private stopEvents?: () => void;
  constructor(private readonly options: WasmHostOptions) {}

  available(): boolean { return existsSync(this.options.executable); }
  owns(pluginId: string): boolean { return this.ids.has(pluginId); }

  /** Starts the process, learns its verified packages, mirrors the kernel's state into it and
   *  takes the `<pluginId>.*` route for them. Returns the packages and their problems. */
  async start(): Promise<{ plugins: WasmPluginInfo[]; issues: string[] }> {
    if (this.options.socket) mkdirSync(dirname(this.options.socket), { recursive: true, mode: 0o700 });
    const args = this.options.packages.flatMap((p) => ["--packages", p]);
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
    if (call.kind === "net" && call.request) return this.net(call.pluginId, call.request);
    if (call.kind === "secrets.has") return { ok: true, result: false };
    return { ok: false, code: "invalid_params", message: `Unknown plugin request ${call.kind}` };
  }

  /** The `net` service: HTTPS to hosts the kernel allows for the plugin, every redirect
   *  decided again, bounded in size and time, no cookies or credentials of the person's. */
  private async net(pluginId: string, request: NetRequest): Promise<Reply> {
    if (request.secret) return { ok: false, code: "unauthorized", message: "Plugin secrets in requests are not available yet" };
    const doFetch = this.options.fetch ?? fetch;
    let url = request.url;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const verdict = await this.options.kernel.invoke<Verdict>("net.decide", { pluginId, url });
      if (verdict.verdict !== "allow") {
        return { ok: false, code: verdict.verdict === "refuse" ? verdict.code : "scope_denied", message: verdict.verdict === "refuse" ? verdict.message : `${url} is outside the plugin's network grant` };
      }
      const response = await doFetch(url, {
        method: hop === 0 ? request.method : "GET",
        headers: Object.fromEntries(request.headers.filter((h) => !/^(cookie|authorization|host)$/i.test(h.name)).map((h) => [h.name, h.value])),
        body: hop === 0 && request.body ? Buffer.from(request.body, "base64") : undefined,
        redirect: "manual", credentials: "omit", signal: AbortSignal.timeout(30_000),
      });
      const location = response.headers.get("location");
      if (response.status >= 300 && response.status < 400 && location) {
        url = new URL(location, url).toString();
        continue;
      }
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.byteLength > MAX_RESPONSE) return { ok: false, code: "execution_failed", message: "The response is larger than 8 MB" };
      const headers: { name: string; value: string }[] = [];
      response.headers.forEach((value, name) => headers.push({ name, value }));
      return { ok: true, result: { status: response.status, headers, body: Buffer.from(bytes).toString("base64") } };
    }
    return { ok: false, code: "execution_failed", message: "Too many redirects" };
  }
}
