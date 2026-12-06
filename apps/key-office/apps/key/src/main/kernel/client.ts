// The kernel authority's client in main (docs/architecture/kernel-api.md). One supervised
// `key-kernel-host` decides every action call; this class only carries requests to it. While
// the process is down every call fails with `kernel_unavailable` (fail closed), the person
// sees a notice, and the supervisor restarts it with backoff, replaying what it must hold
// again (agent session callers, the TS owners' action facts).
import { existsSync, mkdirSync } from "node:fs";
import { isAbsolute } from "node:path";
import { RustHost, type HostRequest } from "../rust-bridge";
import type { ApiClient, ApiGrant } from "../../../../../../../plugins/org.key.api/ui/api";
import {
  KERNEL_UNAVAILABLE, type AgentSessionInfo, type AuditEntry, type Caller, type CallerActivity, type KernelCall, type KernelDecision, type KernelEffect,
  type OsMail, type OsPrepared, type PluginGrant, type PluginInfo, type SeamInfo, type PluginWorkspaces, type SecretInfo, type SecretsStatus, type SpecFacts, type Verdict, type WindowFacts,
  type BusEvent, type EventFilter, type FactBatch, type HookBegun, type HookResult, type HookStepped, type KernelFact,
} from "../../shared/kernel";

/** A record of main's old credential store (B2's `<userData>/api/clients.json`), for migration. */
/** Where a plugin asks the kernel to put one of its secrets in a `net` request. */
export interface SecretPlacement { name: string; query?: string | null; header?: string | null }
/** The kernel's answer: what to add to that one hop ([name, value]), or a refusal. */
export type SecretPlaced = { verdict: "allow"; insert: { header?: [string, string]; query?: [string, string] } } | Extract<Verdict, { verdict: "refuse" }>;

export interface LegacyApiClient { id: string; name: string; createdAt: string; grant: ApiGrant; digest: string }

export interface KernelClientOptions {
  executable: string;
  /** The kernel's own folder (audit log, plugin choices). Absolute. */
  dataDir: string;
  /** The first-party manifests (plugins/first-party). */
  plugins: string;
  /** Third-party plugin package folders in developer mode (K5): declared, off until enabled. */
  packages?: string[];
  /** Key's own WASM plugin packages (plugins/packages, K8): declared like first-party manifests. */
  firstPartyPackages?: string[];
  /** Where kernel.secrets keeps its file; secrets commands fail without it. */
  secretsDir?: string;
  secretsBackend?: "local" | "keychain";
  /** "fake": the kernel records native OS calls instead of making them, and its ledger reads
   *  no Mac signals (a user at the keyboard on power): tests and test mode. */
  osPlatform?: "fake";
  onEvent?(name: string, result?: unknown): void;
  /** The kernel stopped: nothing runs until it is back. */
  onDown?(error: Error): void;
  onUp?(): void;
  /** Restart backoff, first and longest (ms). */
  backoff?: [number, number];
}

export interface PluginDataDeclaration { plugin: string; data: Record<string, unknown> }
/** A job the ledger woke: `scope` app runs once, workspace (the default) in each running workspace. */
export interface DueJob { plugin: string; job: string; action: string; class: string; scope?: "workspace" | "app" }

/** A conflict a syncing plugin's run kept open (kernel.sync.conflicts). */
export interface SyncConflictReport { id: string; title: string; what: string; detail: string; choices: string[]; data?: Record<string, unknown> }
export interface SyncConflictListed extends SyncConflictReport { owner: string; workspaceId: string }

export class KernelUnavailableError extends Error {
  readonly code = KERNEL_UNAVAILABLE;
  constructor(cause?: string) { super(`Key's kernel is not running${cause ? ` (${cause})` : ""}; nothing runs until it restarts`); this.name = "KernelUnavailableError"; }
}

export class KernelClient {
  private host?: RustHost;
  private down?: Error;
  private restarting?: ReturnType<typeof setTimeout>;
  private delay: number;
  private stopped = false;
  private agents = new Map<string, { sessionId: string; workspaceId: string; folder: string | null; name?: string; openedAt?: string }>();
  private facts = new Map<string, SpecFacts>();
  private listeners = new Set<(name: string, result?: unknown) => void>();
  restarts = 0;
  constructor(private readonly options: KernelClientOptions) {
    if (!isAbsolute(options.dataDir)) throw new Error("The kernel's data folder must be absolute");
    this.delay = options.backoff?.[0] ?? 250;
  }

  available(): boolean { return existsSync(this.options.executable); }
  /** True while the process is down and not yet restarted. */
  isDown(): boolean { return !!this.down; }
  onEvent(listener: (name: string, result?: unknown) => void): () => void { this.listeners.add(listener); return () => this.listeners.delete(listener); }

  private process(): RustHost {
    if (this.host) return this.host;
    mkdirSync(this.options.dataDir, { recursive: true });
    const args = ["--data-dir", this.options.dataDir, "--plugins", this.options.plugins, ...(this.options.packages ?? []).flatMap((p) => ["--plugin-package", p]), ...(this.options.firstPartyPackages ?? []).flatMap((p) => ["--first-party-package", p])];
    if (this.options.secretsDir) args.push("--secrets-dir", this.options.secretsDir, "--secrets-backend", this.options.secretsBackend ?? "local");
    const host: RustHost = new RustHost({
      executable: this.options.executable, args, label: "Key's kernel",
      ...(this.options.osPlatform === "fake" ? { env: { KEY_KERNEL_OS: "fake", KEY_SCHEDULER_SIGNALS: "off" } } : {}),
      prelude: () => this.prelude(),
      onEvent: (name, result) => {
        try { this.options.onEvent?.(name, result); } catch {}
        for (const listener of this.listeners) try { listener(name, result); } catch {}
      },
      onExit: (error) => { if (this.host === host) this.failed(error); },
    });
    this.host = host;
    return host;
  }

  /** What a restarted kernel must hold again before any other request. */
  private prelude(): HostRequest[] {
    const requests: HostRequest[] = [...this.agents.values()].map((a) => ({ command: "callers.openAgent", args: a }));
    if (this.facts.size) requests.push({ command: "actions.sync", args: { actions: [...this.facts.values()] } });
    return requests;
  }

  private failed(error: Error): void {
    this.host?.close();
    this.host = undefined;
    if (this.stopped) return;
    const first = !this.down;
    this.down = error;
    if (first) try { this.options.onDown?.(error); } catch {}
    this.scheduleRestart();
  }

  private scheduleRestart(): void {
    if (this.restarting || this.stopped) return;
    this.restarting = setTimeout(async () => {
      this.restarting = undefined;
      try {
        await this.process().invoke("kernel.status", {});
        this.down = undefined;
        this.restarts++;
        this.delay = this.options.backoff?.[0] ?? 250;
        try { this.options.onUp?.(); } catch {}
      } catch (error) {
        this.delay = Math.min(this.delay * 2, this.options.backoff?.[1] ?? 5_000);
        this.host?.close(); this.host = undefined;
        this.down ??= error instanceof Error ? error : new Error(String(error));
        this.scheduleRestart();
      }
    }, this.delay);
    this.restarting.unref?.();
  }

  /** One command. Fails with KernelUnavailableError while the kernel is down or not built. */
  async invoke<T>(command: string, args: Record<string, unknown> = {}): Promise<T> {
    if (this.stopped) throw new KernelUnavailableError("stopped");
    if (this.down) throw new KernelUnavailableError(this.down.message.split("\n")[0]);
    if (!this.available()) throw new KernelUnavailableError("key-kernel-host is not built");
    try {
      return await this.process().invoke<T>(command, args, { priority: "interactive" });
    } catch (error) {
      if (this.down || !this.host) throw new KernelUnavailableError(error instanceof Error ? error.message.split("\n")[0] : String(error));
      throw error;
    }
  }

  decide(call: KernelCall): Promise<KernelDecision> { return this.invoke("actions.decide", call as unknown as Record<string, unknown>); }
  complete(decision: number, outcome: "ok" | "error" | "declined", code?: string): Promise<void> {
    return this.invoke<void>("actions.complete", { decision, outcome, ...(code ? { code } : {}) });
  }
  async visible(caller: Caller, actions: SpecFacts[], grant?: ApiGrant): Promise<{ name: string; mutates: boolean }[]> {
    return (await this.invoke<{ actions: { name: string; mutates: boolean }[] }>("actions.visible", { caller, actions, ...(grant ? { grant } : {}) })).actions;
  }
  /** Facts of actions the TypeScript owners define (UI, Office); kept and replayed on restart. */
  async sync(actions: SpecFacts[]): Promise<void> {
    const fresh = actions.filter((a) => JSON.stringify(this.facts.get(a.name)) !== JSON.stringify(a));
    if (!fresh.length) return;
    for (const a of fresh) this.facts.set(a.name, a);
    await this.invoke("actions.sync", { actions: fresh });
  }
  owner(name: string): Promise<{ action: string; owner: string | null; route: string | null; interceptors: string[] }> { return this.invoke("actions.owner", { name }); }
  async scopeWindows(caller: Caller, windows: WindowFacts[], grant?: ApiGrant): Promise<Set<number>> {
    const reply = await this.invoke<{ windowIds?: number[] } & Partial<Verdict>>("scope.windows", { caller, windows, ...(grant ? { grant } : {}) });
    if (!reply.windowIds) throw Object.assign(new Error((reply as { message?: string }).message ?? "Refused"), reply);
    return new Set(reply.windowIds);
  }
  /** With `call`, a refusal is audited as that call's decision (it shows in the caller's activity). */
  scopeWorkspace(caller: Caller, workspaceId: string, grant?: ApiGrant, call?: { action: string; via?: string }): Promise<Verdict> {
    return this.invoke("scope.workspace", { caller, workspaceId, ...(grant ? { grant } : {}), ...(call ? { action: call.action, ...(call.via ? { via: call.via } : {}) } : {}) });
  }
  /** Opens an agent session caller: the kernel canonicalises the folder and defines the grant. */
  async openAgent(sessionId: string, workspaceId: string, folder: string | null, name?: string): Promise<ApiGrant> {
    const entry = { sessionId, workspaceId, folder, ...(name ? { name } : {}) };
    const { grant } = await this.invoke<{ grant: ApiGrant }>("callers.openAgent", entry);
    // A restarted kernel gets the same session back, with the time it first opened.
    this.agents.set(sessionId, { ...entry, openedAt: new Date().toISOString() });
    return grant;
  }
  /** The agent sessions the kernel holds. */
  async agentSessions(): Promise<AgentSessionInfo[]> { return (await this.invoke<{ agents: AgentSessionInfo[] }>("callers.list")).agents; }
  /** `kernel.permissions`: API and CLI clients, their hashed tokens and grants. */
  readonly clients = {
    list: async () => (await this.invoke<{ clients: ApiClient[] }>("clients.list")).clients,
    get: async (id: string) => (await this.invoke<{ client: ApiClient | null }>("clients.get", { id })).client ?? undefined,
    issue: (name: string, grant: ApiGrant, kind: "api" | "cli" = "api") => this.invoke<{ client: ApiClient; token: string }>("clients.issue", { name, grant, kind }),
    /** The client a bearer token belongs to, and the caller main stamps for it. */
    authenticate: (token: string) => this.invoke<{ client: ApiClient | null; caller: Caller | null }>("clients.authenticate", { token }),
    update: async (id: string, grant: ApiGrant) => (await this.invoke<{ client: ApiClient }>("clients.update", { id, grant })).client,
    revoke: async (id: string) => (await this.invoke<{ revoked: boolean }>("clients.revoke", { id })).revoked,
    import: async (clients: LegacyApiClient[]) => (await this.invoke<{ imported: number }>("clients.import", { clients })).imported,
    activity: async (id: string, limit = 50) => (await this.invoke<{ activity: CallerActivity[] }>("clients.activity", { id, limit })).activity,
  };
  /** A caller's recent calls (an agent session's, a plugin's). */
  async callerActivity(caller: Caller, limit = 50): Promise<CallerActivity[]> { return (await this.invoke<{ activity: CallerActivity[] }>("callers.activity", { caller, limit })).activity; }
  readonly grants = {
    plugin: async (plugin: string) => (await this.invoke<{ grant: PluginGrant | null }>("grants.plugin.get", { plugin })).grant ?? undefined,
    setPlugin: (plugin: string, grant: PluginGrant) => this.invoke<void>("grants.plugin.set", { plugin, ...grant }),
  };
  async closeCaller(caller: Caller): Promise<void> {
    if (caller.kind === "agent") this.agents.delete(caller.sessionId);
    await this.invoke("callers.close", { caller }).catch(() => undefined);
  }
  plugins(): Promise<{ plugins: PluginInfo[]; issues: { file: string; message: string }[] }> { return this.invoke("plugins.list"); }
  /** The enabled plugins' data declarations (manifest `data`), for each workspace (K2). */
  async dataDeclarations(): Promise<PluginDataDeclaration[]> { return (await this.invoke<{ declarations: PluginDataDeclaration[] }>("plugins.data")).declarations; }
  /** Jobs the app-wide ledger says are due now; report each with `jobDone`. */
  async dueJobs(): Promise<DueJob[]> { return (await this.jobsDue()).jobs; }
  /** Due jobs, and how long until the ledger would wake the next one (null: none can run now). */
  async jobsDue(): Promise<{ jobs: DueJob[]; nextInMs: number | null }> {
    const r = await this.invoke<{ jobs: DueJob[]; nextInMs?: number | null }>("scheduler.jobs.due");
    return { jobs: r.jobs, nextInMs: typeof r.nextInMs === "number" ? r.nextInMs : null };
  }
  /** A job ran; `nextInMs` is its own pace (run next this many ms from now) when it asked for one. */
  jobDone(plugin: string, job: string, ok: boolean, nextInMs?: number): Promise<void> {
    return this.invoke("scheduler.jobs.done", nextInMs === undefined ? { plugin, job, ok } : { plugin, job, ok, nextInMs });
  }
  async enable(id: string): Promise<string[]> { return (await this.invoke<{ enabled: string[] }>("plugins.enable", { id })).enabled; }
  async disable(id: string): Promise<string[]> { return (await this.invoke<{ disabled: string[] }>("plugins.disable", { id })).disabled; }
  /** M2: an installed package checked against the digest recorded at install, before its code loads. */
  verifyInstalled(id: string): Promise<{ ok: true } | { ok: false; reason: string }> { return this.invoke("plugins.verifyInstalled", { id }); }
  activate(id: string): Promise<void> { return this.invoke("plugins.activate", { id }); }
  idle(id: string): Promise<void> { return this.invoke("plugins.idle", { id }); }
  /** The ledger's activity; asking also ticks idle unload (`plugin.stateChanged` events follow). */
  activity(): Promise<unknown> { return this.invoke("scheduler.activity.list"); }
  register(plugin: string, effect: KernelEffect): Promise<{ effects: KernelEffect[] }> { return this.invoke("plugins.register", { plugin, effect }); }
  seams(): Promise<{ seams: SeamInfo[] }> { return this.invoke("seams.list"); }
  chooseProvider(seam: string, plugin: string): Promise<void> { return this.invoke("seams.choose", { seam, plugin }); }
  audit(after?: number, limit = 100): Promise<{ entries: AuditEntry[]; last: number }> { return this.invoke("audit.read", { ...(after === undefined ? {} : { after }), limit }); }
  /** The event bus (K6): facts journaled with cursors, read and acknowledged by consumers. */
  readonly events = {
    /** A host command that succeeded: its facts, journaled, and how main delivers each. */
    command: (command: string, args: unknown, result: unknown, workspaceId: string) =>
      this.invoke<{ notices: BusEvent[]; followSharedFiles: boolean }>("events.command", { command, args: projected(args), result: projected(result), workspaceId }),
    /** A desktop host's own event (`library-changed`, `database-changed`). */
    host: (workspaceId: string, name: string, result: unknown) => this.invoke<{ notices: BusEvent[] }>("events.host", { workspaceId, name, result: projected(result) }),
    /** `source`: the plugin publishing (the kernel takes only its own `<id>.*` facts from it). */
    publish: async (events: { name: string; workspaceId?: string; context?: Record<string, unknown>; data?: unknown }[], source?: Caller) => (await this.invoke<{ events: KernelFact[] }>("events.publish", { events, ...(source ? { source } : {}) })).events,
    subscribe: (consumer: string, filters: EventFilter[] = [], from?: number) => this.invoke<{ cursor: number; last: number }>("events.subscribe", { consumer, filters, ...(from === undefined ? {} : { from }) }),
    read: (consumer: string, limit = 100, redeliver = false) => this.invoke<FactBatch>("events.read", { consumer, limit, redeliver }),
    replay: (after: number, filters: EventFilter[] = [], limit = 100) => this.invoke<FactBatch>("events.replay", { after, filters, limit }),
    ack: async (consumer: string, cursor: number) => (await this.invoke<{ cursor: number }>("events.ack", { consumer, cursor })).cursor,
    live: (name: string) => this.invoke<void>("events.live", { name }),
  };
  /** Hooks (K6): main steps through out-of-process listeners; the kernel decides each answer. */
  readonly hooks = {
    begin: (args: { hook: string; subject?: string; caller?: Caller; workspaceId?: string; context?: Record<string, unknown>; value: unknown; decision?: number }) => this.invoke<HookBegun>("hooks.begin", args as unknown as Record<string, unknown>),
    step: (run: number, plugin: string, result: HookResult, elapsedMs?: number) => this.invoke<HookStepped>("hooks.step", { run, plugin, result, ...(elapsedMs === undefined ? {} : { elapsedMs }) }),
    list: async () => (await this.invoke<{ listeners: { plugin: string; hook: string; priority: number; order: number; sandboxed: boolean; when?: string }[] }>("hooks.list")).listeners,
  };
  readonly secrets = {
    status: () => this.invoke<SecretsStatus>("secrets.status"),
    list: async () => (await this.invoke<{ secrets: SecretInfo[] }>("secrets.list")).secrets,
    values: async () => (await this.invoke<{ values: Record<string, string> }>("secrets.values")).values,
    set: (name: string, value: string) => this.invoke<void>("secrets.set", { name, value }),
    delete: (name: string) => this.invoke<{ deleted: boolean }>("secrets.delete", { name }),
    clear: () => this.invoke<void>("secrets.clear"),
    unlock: () => this.invoke<SecretsStatus>("secrets.unlock"),
    import: async (secrets: Record<string, { value: string; updatedAt?: number }>) => (await this.invoke<{ imported: number }>("secrets.import", { secrets })).imported,
    /** kernel.secrets per plugin (crates/key-kernel/src/plugin_secrets.rs): `has` and `place`
     *  for a plugin's runtime (main stamps the plugin), the rest for the person in Settings. */
    plugin: {
      has: async (pluginId: string, name: string) => (await this.invoke<{ has: boolean }>("secrets.plugin.has", { pluginId, name })).has,
      list: async (pluginId: string) => (await this.invoke<{ secrets: SecretInfo[] }>("secrets.plugin.list", { pluginId })).secrets,
      set: async (pluginId: string, name: string, value: string) => (await this.invoke<{ secrets: SecretInfo[] }>("secrets.plugin.set", { pluginId, name, value })).secrets,
      delete: async (pluginId: string, name?: string) => (await this.invoke<{ deleted: number }>("secrets.plugin.delete", { pluginId, ...(name ? { name } : {}) })).deleted,
      place: (pluginId: string, url: string, secret: SecretPlacement) => this.invoke<SecretPlaced>("secrets.plugin.place", { pluginId, url, secret }),
    },
  };
  /** kernel.sync.conflicts (crates/key-kernel/src/conflicts.rs): the syncing plugins report what
   *  their runs kept open, the person settles a conflict, the owner takes the choices. */
  readonly syncConflicts = {
    report: (owner: string, workspaceId: string, conflicts: SyncConflictReport[], replace = false) => this.invoke<{ open: number }>("sync.conflicts.report", { owner, workspaceId, conflicts, replace }),
    list: async (workspaceId?: string) => (await this.invoke<{ conflicts: SyncConflictListed[] }>("sync.conflicts.list", workspaceId ? { workspaceId } : {})).conflicts,
    resolve: (owner: string, workspaceId: string, id: string, choice: string) => this.invoke<void>("sync.conflicts.resolve", { owner, workspaceId, id, choice }),
    take: async (owner: string, workspaceId: string) => (await this.invoke<{ settled: { id: string; choice: string; data: Record<string, unknown>; at: number }[] }>("sync.conflicts.take", { owner, workspaceId })).settled,
  };
  /** The one scheduler ledger (crates/key-kernel/src/ledger.rs). */
  readonly scheduler = {
    /** A `scheduler.*` action (activity, pause, resume, unload, limits, resident slots, a
     *  plugin's own job now); the caller goes with it (`scheduler.job.run` is the caller's). */
    action: <T = unknown>(name: string, params: Record<string, unknown>, caller?: Caller) => this.invoke<T>("scheduler.action", caller ? { name, params, caller } : { name, params }),
    request: (host: string, ticket: number, plugin: string, kind?: { class?: string; kind?: string }) =>
      this.invoke<{ task: number | null; granted: boolean }>("scheduler.permit.request", { host, ticket, plugin, ...kind }),
    finish: (task: number, usage: unknown, ok: boolean) => this.invoke<void>("scheduler.permit.finish", { task, usage, ok }),
    release: (host: string) => this.invoke<void>("scheduler.permits.release", { host }),
    report: (reports: unknown[]) => this.invoke<{ booked: number }>("scheduler.report", { reports }),
    held: () => this.invoke<{ held: string[]; backgroundLimit: number }>("scheduler.held"),
    tick: () => this.invoke<{ unload: string[]; waiting: number }>("scheduler.tick"),
  };
  /** Per-workspace grants for plugins (Q13). `workspaceId` undefined: All workspaces. */
  readonly workspaceGrants = {
    get: (plugin: string) => this.invoke<PluginWorkspaces>("grants.workspaces.get", { id: plugin }),
    set: (plugin: string, workspaceId: string | undefined, granted: boolean) => this.invoke<PluginWorkspaces>("grants.workspaces.set", { plugin, ...(workspaceId ? { workspaceId } : {}), granted }),
  };
  readonly os = {
    open: (path: string, caller?: Caller) => this.invoke<void>("os.file.open", { path, ...(caller ? { caller } : {}) }),
    reveal: (path: string, caller?: Caller) => this.invoke<void>("os.file.reveal", { path, ...(caller ? { caller } : {}) }),
    openWith: (path: string, app: string, caller?: Caller) => this.invoke<void>("os.file.openWith", { path, app, ...(caller ? { caller } : {}) }),
    apps: async (path: string) => (await this.invoke<{ apps: { id: string; title: string }[] }>("os.file.apps", { path })).apps,
    /** An approved decision's presenter instruction (window-bound services). */
    prepare: (decision: number, request: object) => this.invoke<OsPrepared>("os.prepare", { decision, request }),
    /** The presenter's result; the kernel validates and audits it and answers the caller's result. */
    finish: <T = Record<string, unknown>>(ticket: number, result: object) => this.invoke<T>("os.finish", { ticket, result }),
    /** Where to write a copy made only to share (the kernel removes it after the sheet). */
    copyPath: async (decision: number, name: string, extension: string) => (await this.invoke<{ path: string }>("os.share.copyPath", { decision, name, extension })).path,
    mail: (decision: number, request: OsMail) => this.invoke<{ composed: boolean }>("os.mail.compose", { decision, request: request as Record<string, unknown> }),
    service: (decision: number, request: { service: string; text: string }) => this.invoke<{ text: string | null }>("os.services.invoke", { decision, request }),
    /** What the fake platform recorded (KEY_KERNEL_OS=fake). */
    fakeCalls: async () => (await this.invoke<{ calls: Record<string, unknown>[] }>("os.fake.calls")).calls,
  };

  /** Stops the process for a crash test or quit; the supervisor restarts it unless `final`. */
  kill(): void { (this.host as unknown as { child?: { kill(signal?: string): void } } | undefined)?.child?.kill("SIGKILL"); }
  async shutdown(): Promise<void> {
    this.stopped = true;
    clearTimeout(this.restarting);
    const host = this.host; this.host = undefined;
    await host?.shutdown(2000);
  }
}

/** A bounded copy of a command's arguments or result for the kernel's facts table: plain
 *  values, a few levels deep, long strings and lists cut (frames stay small). */
export function projected(value: unknown, depth = 4): unknown {
  if (value === null || typeof value === "boolean" || typeof value === "number") return value;
  if (typeof value === "string") return value.length > 1024 ? value.slice(0, 1024) : value;
  if (depth === 0 || typeof value !== "object") return undefined;
  if (Array.isArray(value)) return value.slice(0, 64).map((v) => projected(v, depth - 1) ?? null);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value).slice(0, 64)) { const p = projected(v, depth - 1); if (p !== undefined) out[k] = p; }
  return out;
}

let current: KernelClient | undefined;
/** Main's kernel: set once at startup (index.ts) or by the test setup. */
export function useKernel(client: KernelClient | undefined): void { current = client; }
export function kernel(): KernelClient {
  if (!current) throw new KernelUnavailableError("not started");
  return current;
}
export function hasKernel(): boolean { return !!current; }
