/** Catalogue federation and transport plumbing. Data schemas/logic remain in Rust. */
import { ActionRunError, unwrapActionReply, type ActionErrorCode, type ActionCatalogue, type ActionReply, type ActionSpec, type ActionTransportOptions, type ActionDispatch } from "../shared/actions";
import type { OfficeActions } from "../../../../../../plugins/org.key.office/main/office-actions";
import registerTable from "../../../../../../crates/key-actions/fixtures/register.json";
import routes from "../../../../../../crates/key-kernel/fixtures/routes.json";
import { KernelUnavailableError, kernel as processKernel, type KernelClient } from "./kernel/client";
import { KERNEL_UNAVAILABLE, type Caller, type HookOutcome, type HookResult, type KernelCall, type KernelDecision, type KernelRoute, type SpecFacts } from "../shared/kernel";

/** Deprecated names (plugins.md §7), from key-actions' register table: old → new, never listed. */
export const ACTION_ALIASES: Readonly<Record<string, string>> = registerTable.aliases;
/** Writes that lose data beyond undo, for every owner (the register's `destructive` fact). */
export const DESTRUCTIVE_ACTIONS: ReadonlySet<string> = new Set(registerTable.destructive);
/** The current name for an action: itself unless it is a deprecated alias. */
export const resolveActionAlias = (name: string): string => ACTION_ALIASES[name] ?? name;
/** Office's register names (office.*) ↔ the office host's own command names. */
const OFFICE_REGISTER = new Map(Object.entries(ACTION_ALIASES).filter(([, current]) => current.startsWith("office.")));
// A deprecated office.* name is no host name (office.citation.zoteroField → office.citation.field),
// and of two host names for one action (an old one kept as an alias) the first, sorted, wins.
const OFFICE_HOST = new Map([...OFFICE_REGISTER].filter(([host]) => !host.startsWith("office.")).map(([host, current]) => [current, host] as const).reverse());
export const officeRegisterName = (host: string) => OFFICE_REGISTER.get(host) ?? `office.${host}`;
const officeHostName = (name: string) => OFFICE_HOST.get(name) ?? name.slice("office.".length);
/** Actions that run as the calling plugin (plugin data's own calls, plugins.md §2.8): the
 *  desktop host refuses them unless the kernel's caller is that plugin. */
export const PLUGIN_CALLER_ACTIONS: ReadonlySet<string> = new Set(registerTable.pluginCaller);
/** Where a current name executes, from the kernel's register (crates/key-kernel, routes.json).
 *  The kernel's decision carries the same route; the catalogue's discovery uses this table. */
export function actionRoute(name: string): KernelRoute | null {
  if (routes.uiNamespaces.some(prefix => name.startsWith(prefix))) return "ui";
  if (routes.mainActions.includes(name)) return "main";
  if (name.startsWith(routes.officePrefix)) return "office";
  if (routes.desktopNamespaces.some(prefix => name.startsWith(prefix))) return "desktop";
  return null;
}
const isDesktopName = (name: string) => routes.desktopNamespaces.some(prefix => name.startsWith(prefix));
const isUiName = (name: string) => actionRoute(name) === "ui";

export interface ActionHosts {
  /** The host's actual validated dispatch, used only for existing main UI notifications. */
  completed?(dispatch: ActionDispatch, workspaceId: string, result: unknown): void | Promise<void>;
  desktop<T>(command: string, args: Record<string, unknown>, workspaceId: string, options?: Pick<ActionTransportOptions, "gesture" | "priority">): Promise<T>;
  office: Pick<OfficeActions, "list" | "run">;
  ui?: { list(): ActionSpec[]; run(name: string, params: Record<string, unknown>, decision?: number): Promise<unknown> };
  main?: {
    handles(name: string): boolean; list(workspaceId: string): Promise<ActionSpec[]>; run(name: string, params: Record<string, unknown>, options?: ActionTransportOptions): Promise<unknown>; packageActions?(): ReadonlySet<string>;
    /** A manifest's `shellOnly` action: Key's windows run it from the shell. */
    shellOnly?(name: string): boolean;
    /** Brings the frontmost workspace window forward, opening one when none is open: where
     *  another caller's (approved) call of a `shellOnly` action runs. */
    frontWindow?(): unknown;
  };
  /** A plugin's own runtime (K5 workers, K8 WASM) for `<pluginId>.*` actions. */
  runtime?: { run(pluginId: string, name: string, params: Record<string, unknown>): Promise<unknown> };
  /** The kernel that decides every call; the process kernel by default. */
  kernel?: () => KernelClient;
  /** Runs one plugin's hook listener in its runtime (K5 workers, K8 WASM, main's own). */
  /** `budgetMs`: the hook's budget per listener (`hooks.begin`), for a runner that can stop waiting. */
  hooks?: { run(pluginId: string, hook: string, value: unknown, budgetMs?: number): Promise<HookResult> };
  /** Every workspace Key knows: where `plugin.uninstall`'s data step runs. */
  workspaces?(): Promise<string[]>;
}
/** The kernel's answer to `plugin.uninstall`, with how its data step went in each workspace. */
export interface Uninstalled {
  plugin: string; name: string; turnedOff: string[];
  data: { action: string; params: Record<string, unknown> };
  workspaces?: { workspaceId: string; ok: boolean; error?: string }[];
}
/** What a call carries to the kernel beyond its caller, name and parameters. */
export type DecideExtra = Omit<KernelCall, "caller" | "action" | "params">;
const fail = (action: string, code: ActionErrorCode, message: string): never => { throw new ActionRunError({ action, code, message }); };
function transportOptions(action: string, value: unknown): ActionTransportOptions | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object" || Array.isArray(value)) return fail(action, "invalid_params", "Transport options must be an object");
  for (const [key, entry] of Object.entries(value)) {
    if (entry === undefined && ["gesture", "priority", "background", "supersede"].includes(key)) continue;
    if ((key === "gesture" || key === "background") && typeof entry === "boolean") continue;
    if (key === "supersede" && typeof entry === "string" && entry.length > 0 && entry.length <= 512) continue;
    if (key === "priority" && ["interactive", "foreground", "visible", "background", "idle"].includes(entry as string)) continue;
    return fail(action, "invalid_params", `Invalid transport option: ${key}`);
  }
  return { ...value };
}
export function actionWorkspace(action: string, value: unknown): string {
  if (typeof value !== "string" || !value.trim() || value === "all") return fail(action, "invalid_params", "workspaceId must name one workspace");
  return value;
}
/** `packageMain`: plugin packages' actions their main part runs (`"target": "main"` in their
 *  manifests), which may sit in a desktop namespace (`library.review.aiSuggest`). */
export function mergeCatalogues(desktop: ActionCatalogue, office: ActionSpec[], ui: ActionSpec[] = [], main: ActionSpec[] = [], packageMain: ReadonlySet<string> = new Set()): ActionCatalogue {
  if (desktop.version !== 1) throw Error(`Unsupported action catalogue version ${desktop.version}`);
  if (desktop.actions.some(spec => spec.target !== "desktop")) throw Error("Desktop host returned an action owned by another target");
  if (ui.some(spec => !(spec.name.startsWith("ui.") || spec.name.startsWith("os.")) || !["main", "renderer"].includes(spec.target))) throw Error("UI catalogue returned an action owned by another target");
  if (main.some(spec => spec.target !== "main" || isUiName(spec.name) || spec.name.startsWith("office.") || isDesktopName(spec.name) && !packageMain.has(spec.name))) throw Error("Main catalogue returned an action owned by another target");
  const actions = [...desktop.actions, ...office, ...ui, ...main], names = new Set<string>();
  for (const spec of actions) {
    if (names.has(spec.name)) throw Error(`Duplicate action: ${spec.name}`);
    if (spec.name in ACTION_ALIASES) throw Error(`Deprecated action name listed: ${spec.name}`);
    names.add(spec.name);
  }
  // The register's destructive fact covers every owner; Rust's own specs already carry it.
  return structuredClone({ version: 1, actions: actions.map(spec => DESTRUCTIVE_ACTIONS.has(spec.name) ? { ...spec, destructive: true } : spec) });
}

/** M2: when a seam's default provider answered instead of the one the person picked, the reply
 *  says why (`notice`), beside the result's own fields. */
export function withNotice<T>(result: T, notice: string | undefined): T {
  if (!notice) return result;
  if (result && typeof result === "object" && !Array.isArray(result) && !("notice" in result)) return { ...result, notice } as T;
  return result;
}

export class ActionCatalogueService {
  private desktopCatalogue?: Promise<ActionCatalogue>;
  constructor(private readonly hosts: ActionHosts) {}
  private desktop(workspaceId: string): Promise<ActionCatalogue> {
    const pending = this.desktopCatalogue ??= this.hosts.desktop<ActionCatalogue>("actions_list", {}, workspaceId);
    return pending.catch(error => { if (this.desktopCatalogue === pending) this.desktopCatalogue = undefined; throw error; });
  }
  /** The desktop catalogue checked and merged once per listing it came from: one action's call
   *  or description reads it, never mutates it, and no longer clones every spec each time. */
  private desktopMerged?: { from?: Promise<ActionCatalogue>; merged: ActionCatalogue };
  private async desktopChecked(workspaceId: string): Promise<ActionCatalogue> {
    const listed = await this.desktop(workspaceId), from = this.desktopCatalogue;
    if (!this.desktopMerged || this.desktopMerged.from !== from) this.desktopMerged = { from, merged: mergeCatalogues(listed, []) };
    return this.desktopMerged.merged;
  }
  private async office(): Promise<ActionSpec[]> {
    const specs = (await this.hosts.office.list()).map(spec => {
      if (["library.", "ui.", "os.", "workspace.", "office."].some(prefix => spec.name.startsWith(prefix))) throw Error(`Office action uses a reserved namespace: ${spec.name}`);
      return { ...spec, name: officeRegisterName(spec.name), target: "office" as const, contexts: ["document"] };
    });
    // Office's facts for the kernel's register (its specs live in the Office host).
    this.officeFacts = new Map(specs.map(spec => [spec.name, { name: spec.name, mutates: spec.mutates, destructive: DESTRUCTIVE_ACTIONS.has(spec.name), target: "office" as const }]));
    return specs;
  }
  /** Discovery needs an explicitly chosen workspace host, not the focused window. */
  async list(workspaceId: string): Promise<ActionCatalogue> {
    actionWorkspace("actions.list", workspaceId);
    const [desktop, office, main] = await Promise.all([this.desktop(workspaceId), this.office(), this.hosts.main?.list(workspaceId)]);
    return mergeCatalogues(desktop, office, this.hosts.ui?.list(), main, this.hosts.main?.packageActions?.());
  }
  /** The catalogue as a caller may see it: the kernel leaves out actions of switched-off
   *  plugins and those the caller is not allowed (`actions.visible`). A kernel that is down
   *  shows nothing, as it would run nothing. */
  async listFor(caller: Caller, workspaceId: string): Promise<ActionCatalogue> {
    const catalogue = await this.list(workspaceId);
    let visible: Set<string>;
    try {
      visible = new Set((await this.kernel().visible(caller, catalogue.actions.map((spec) => ({ name: spec.name, mutates: spec.mutates, destructive: DESTRUCTIVE_ACTIONS.has(spec.name) })))).map((a) => a.name));
    } catch {
      return { ...catalogue, actions: [] };
    }
    return { ...catalogue, actions: catalogue.actions.filter((spec) => visible.has(spec.name)) };
  }
  /** Metadata for one intent, retaining the same reserved-owner independence as run(). */
  async describe(name: string, workspaceId: string): Promise<ActionSpec | undefined> {
    actionWorkspace("actions.describe", workspaceId);
    name = resolveActionAlias(name);
    let spec: ActionSpec | undefined;
    const route = actionRoute(name);
    if (route === "ui") spec = this.hosts.ui?.list().find(spec => spec.name === name);
    else if (this.hosts.main?.handles(name)) spec = (await this.hosts.main.list(workspaceId)).find(spec => spec.name === name);
    else if (route === "office") spec = (await this.office()).find(spec => spec.name === name);
    else spec = (await this.desktopChecked(workspaceId)).actions.find(spec => spec.name === name);
    return spec && structuredClone(spec);
  }
  /** Where plugins' hook listeners run. */
  useHooks(hooks: ActionHosts["hooks"]): void { this.hosts.hooks = hooks; }
  /** `action.run` before an approved call runs: the kernel names its interceptors in order and
   *  decides each answer (rewritten params are decided again). Out-of-process listeners act
   *  before the call only. */
  private async intercept(decision: KernelDecision, hook = "action.run"): Promise<{ params: unknown } | { answer: unknown }> {
    const done = await this.runHook(decision, hook, { action: decision.action, params: decision.params });
    if (!done) return { params: decision.params };
    if (done.outcome === "answered") return { answer: done.value };
    if (done.outcome === "vetoed") return fail(decision.action, "vetoed", done.reason);
    return { params: (done.value as { params?: unknown } | null)?.params ?? decision.params };
  }
  /** A hook over an approved call, through its out-of-process listeners; the kernel decides
   *  each answer (and rewritten params again). Undefined when no listener ran. */
  private async runHook(decision: KernelDecision, hook: string, initial: unknown): Promise<HookOutcome | undefined> {
    const begun = await this.kernel().hooks.begin({ hook, subject: decision.action, value: initial, decision: decision.id });
    const run = begun.run;
    let next: string | undefined = begun.listeners[0]?.plugin, value: unknown = initial;
    if (run === undefined || !next) return undefined;
    while (next) {
      const started = Date.now();
      let result: HookResult;
      try { result = this.hosts.hooks ? await this.hosts.hooks.run(next, hook, value, begun.budgetMs) : { kind: "error", message: "The plugin's runtime is not running" }; }
      catch (error) { result = { kind: "error", message: error instanceof Error ? error.message : String(error) }; }
      const stepped = await this.kernel().hooks.step(run, next, result, Date.now() - started);
      value = stepped.value;
      if (stepped.done) return stepped.done;
      next = stepped.next;
    }
    return { outcome: "continue", value };
  }
  /** `search.rank` and the like: listeners reorder or trim what the call answered. */
  private async rerank<T>(decision: KernelDecision, hook: string, result: T): Promise<T> {
    const done = await this.runHook(decision, hook, { action: decision.action, params: decision.params, result });
    if (!done || done.outcome === "vetoed") return result;
    const value = done.outcome === "answered" ? done.value : (done.value as { result?: unknown } | null)?.result;
    return value === undefined ? result : value as T;
  }
  /** Where `<pluginId>.*` actions run (K5's worker pool, K8's WASM host). */
  useRuntime(runtime: ActionHosts["runtime"]): void { this.hosts.runtime = runtime; }
  private kernel(): KernelClient { return (this.hosts.kernel ?? processKernel)(); }
  /** Catalogue facts for a name main knows without asking a host (UI specs, Office's once listed). */
  private officeFacts?: Map<string, SpecFacts>;
  private factsOf(name: string): SpecFacts | undefined {
    const ui = actionRoute(name) === "ui" ? this.hosts.ui?.list().find(spec => spec.name === name) : undefined;
    if (ui) return { name, mutates: ui.mutates, destructive: !!ui.destructive, target: ui.target };
    return this.officeFacts?.get(name);
  }
  /** The kernel's decision for a call. A kernel that is down refuses (fail closed). */
  async decide(caller: Caller, name: string, params: unknown, extra: DecideExtra = {}): Promise<KernelDecision> {
    const spec = extra.spec ?? (typeof name === "string" ? this.factsOf(resolveActionAlias(name)) : undefined);
    try {
      return await this.kernel().decide({ caller, action: name, params, ...extra, ...(spec ? { spec } : {}) });
    } catch (error) {
      const message = error instanceof KernelUnavailableError ? error.message : `Key's kernel could not decide: ${error instanceof Error ? error.message : String(error)}`;
      return { id: 0, action: name, params, owner: null, route: null, known: false, mutates: false, verdict: "refuse", status: 503, code: KERNEL_UNAVAILABLE, message };
    }
  }
  /** Runs a call the kernel approved, on the decision's route, and records how it ended. */
  async execute<T = unknown>(decision: KernelDecision, transport?: ActionTransportOptions, caller?: Caller): Promise<T> {
    if (decision.verdict !== "allow") return fail(decision.action, decision.verdict === "refuse" ? decision.code as ActionErrorCode : "confirmation_required", decision.verdict === "refuse" ? decision.message : "The person using Key has not approved this action");
    let outcome: "ok" | "error" = "error", code: string | undefined;
    try {
      if (decision.interceptors?.length && decision.id) {
        const intercepted = await this.intercept(decision);
        if ("answer" in intercepted) { outcome = "ok"; return intercepted.answer as T; }
        decision = { ...decision, params: intercepted.params };
      }
      // The operation's own hooks (`item.create`, `export.write`, …), in the kernel's order.
      for (const { hook } of decision.id ? (decision.hooks ?? []).filter((h) => h.stage === "before") : []) {
        const intercepted = await this.intercept(decision, hook);
        if ("answer" in intercepted) { outcome = "ok"; return intercepted.answer as T; }
        decision = { ...decision, params: intercepted.params };
      }
      let result = await this.route<T>(decision, transport, caller);
      for (const { hook } of decision.id ? (decision.hooks ?? []).filter((h) => h.stage === "result") : []) result = await this.rerank(decision, hook, result);
      outcome = "ok";
      return withNotice(result, decision.notice);
    } catch (error) {
      code = error instanceof ActionRunError ? error.failure.code : "execution_failed";
      throw error;
    } finally {
      if (decision.id) void this.kernel().complete(decision.id, outcome, code).catch(() => undefined);
    }
  }
  /** Decide, then execute: the path for the person's windows, main itself and plugins. */
  async runAs<T = unknown>(caller: Caller, name: string, params: Record<string, unknown>, transport?: ActionTransportOptions, extra: DecideExtra = {}): Promise<T> {
    if (typeof name !== "string" || !name) return fail("actions.run", "invalid_params", "Name an action");
    if (!params || typeof params !== "object" || Array.isArray(params)) return fail(name, "invalid_params", "Parameters must be an object");
    transportOptions(name, transport);
    return this.execute<T>(await this.decide(caller, name, params, extra), transport, caller);
  }
  /** Main's own call (menus, deep links, residency): decided for `main`. */
  run<T = unknown>(name: string, params: Record<string, unknown>, transport?: ActionTransportOptions): Promise<T> {
    return this.runAs<T>({ kind: "main" }, name, params, transport);
  }
  private async route<T>(decision: KernelDecision, transport?: ActionTransportOptions, caller?: Caller): Promise<T> {
    const name = decision.action;
    const params = decision.params as Record<string, unknown>;
    try {
      if (!params || typeof params !== "object" || Array.isArray(params)) return fail(name, "invalid_params", "Parameters must be an object");
      const options = transportOptions(name, transport);
      // Native OS services (os.*) are presented by main over an explicit window, as UI actions are.
      if (decision.route === "ui") {
        if (!this.hosts.ui) return fail(name, "unknown_action", "No such UI action");
        return await this.hosts.ui.run(name, params, decision.id || undefined) as T;
      }
      if (decision.route === "main" && this.hosts.main?.handles(name)) {
        // Every action is reachable (2026-12-04): a client's shell-only call, once the person
        // allowed it, runs in the frontmost workspace window.
        if (caller?.kind !== "ui" && this.hosts.main.shellOnly?.(name)) await this.hosts.main.frontWindow?.();
        return await this.hosts.main.run(name, params, options) as T;
      }
      if (decision.route === "plugin" && decision.owner) {
        if (!this.hosts.runtime) return fail(name, "target_unavailable", "The plugin's runtime is not running");
        return await this.hosts.runtime.run(decision.owner, name, params) as T;
      }
      // The scheduler's ledger is the kernel's (crates/key-kernel/src/ledger.rs): its actions run
      // there, not in a workspace host. A database's residency still runs in its host, which
      // reports it to the kernel.
      // Uninstalling a plugin is the kernel's too; main then runs the data step it names
      // (keep, export then delete, or delete) in every workspace. So is installing one (M2).
      if (decision.owner === "org.key.kernel" && ((name.startsWith("scheduler.") && name !== "scheduler.residency.set") || name === "plugin.uninstall" || name === "plugin.install")) {
        let result: T;
        try { result = await this.kernel().scheduler.action<T>(name, params, caller); }
        catch (error) {
          // The kernel checks the closed input as the host did, and answers its code.
          const coded = /^(invalid_params|unknown_action|not_found): ([\s\S]*)$/.exec(error instanceof Error ? error.message : String(error));
          if (coded) return fail(name, coded[1] as ActionErrorCode, coded[2]);
          throw error;
        }
        return name === "plugin.uninstall" ? await this.uninstallData(result as Uninstalled) as T : result;
      }
      if (name.startsWith("workspace.") && decision.route !== "desktop") return fail(name, "unknown_action", "No such workspace action");
      // Desktop edits must not start or depend on the Office engines for discovery.
      if (decision.route === "desktop") return await this.runDesktop<T>(name, params, options, caller);
      // Office keeps its original schemas/implementation and works without inventing a
      // workspace parameter for engine-only actions (office.document.new, …).
      if (decision.route === "office") {
        const officeSpec = (await this.office()).find(spec => spec.name === name);
        if (!officeSpec) return fail(name, "unknown_action", "No such action");
        if ((officeSpec.params.required as string[] | undefined)?.includes("workspaceId")) actionWorkspace(name, params.workspaceId);
        try { return await this.hosts.office.run(officeHostName(name), params) as T; }
        catch (error) {
          // The host names its own command; the caller sees the register's name.
          if (error instanceof ActionRunError && error.failure.action === officeHostName(name)) throw new ActionRunError({ ...error.failure, action: name });
          throw error;
        }
      }
      return fail(name, "unknown_action", "No such action");
    } catch (error) {
      if (error instanceof ActionRunError) throw error;
      return fail(name, "execution_failed", error instanceof Error ? error.message : String(error));
    }
  }
  /** `plugin.uninstall`'s data step, in each workspace in turn (an uninstall is rare; one at a
   *  time keeps the hosts it starts few). A workspace that fails is reported, not retried. */
  private async uninstallData(done: Uninstalled): Promise<Uninstalled> {
    const workspaces: NonNullable<Uninstalled["workspaces"]> = [];
    for (const workspaceId of await this.hosts.workspaces?.() ?? []) {
      try {
        await this.run(done.data.action, { ...done.data.params, workspaceId }, { background: true });
        workspaces.push({ workspaceId, ok: true });
      } catch (error) {
        workspaces.push({ workspaceId, ok: false, error: error instanceof Error ? error.message : String(error) });
      }
    }
    return { ...done, workspaces };
  }
  private async runDesktop<T>(name: string, params: Record<string, unknown>, options?: ActionTransportOptions, caller?: Caller): Promise<T> {
    const workspaceId = actionWorkspace(name, params.workspaceId);
    const catalogue = await this.desktopChecked(workspaceId);
    if (!catalogue.actions.some(spec => spec.name === name)) return fail(name, "unknown_action", "No such action");
    // A plugin's own data calls run as that plugin: the kernel's caller, stamped for the host.
    // Any other caller is never stamped; the host checks its parameters first, as for every
    // action, then refuses it unless it names the plugin (key-actions `prepare_as`).
    const plugin = caller?.kind === "plugin" ? caller.pluginId : undefined;
    // An agent session's calls are journaled under its caller (`agent:<sessionId>`), so the
    // thread that made a library change can list and undo it (org.key.agent Changes).
    const actor = caller?.kind === "agent" ? `agent:${caller.sessionId}` : undefined;
    const args = { action: name, params, ...(plugin === undefined ? {} : { $plugin: plugin }), ...(actor === undefined ? {} : { $actor: actor }),...(options?.background === undefined ? {} : { $background: options.background }), ...(options?.supersede === undefined ? {} : { $supersede: options.supersede }) };
    const hints = options && { ...(options.gesture === undefined ? {} : { gesture: options.gesture }), ...(options.priority === undefined ? {} : { priority: options.priority }) };
    const reply = await (hints && Object.keys(hints).length ? this.hosts.desktop<ActionReply<T>>("actions_run", args, workspaceId, hints) : this.hosts.desktop<ActionReply<T>>("actions_run", args, workspaceId));
    const result = unwrapActionReply(reply);
    // The caller has its answer now; what the command changed is journaled and delivered after,
    // in order (the bus's chain), with nobody waiting on it.
    if (reply.ok && reply.dispatch) this.complete(reply.dispatch, workspaceId, result);
    return result;
  }
  private delivering: Promise<void> = Promise.resolve();
  /** Resolves once every completion begun so far is journaled and delivered. */
  delivered(): Promise<void> {
    return this.delivering;
  }
  private complete(dispatch: ActionDispatch, workspaceId: string, result: unknown): void {
    if (!this.hosts.completed) return;
    let done: Promise<void>;
    try { done = Promise.resolve(this.hosts.completed(dispatch, workspaceId, result)); }
    catch (error) { done = Promise.reject(error); }
    const settled = done.catch(error => console.warn(`Key could not deliver what ${dispatch.command} changed:`, error));
    this.delivering = Promise.all([this.delivering, settled]).then(() => undefined);
  }
  /** Preserve structured failures across Electron's error serialization boundary. `decision`:
   *  a call the kernel already approved for its caller (B2's dispatcher decides with the
   *  client's grant first); otherwise main's own call, decided for `main`. */
  async reply(name: string, params: Record<string, unknown>, options?: ActionTransportOptions, decision?: KernelDecision, caller?: Caller): Promise<ActionReply> {
    return this.settle(name, decision ? this.execute(decision, options, caller) : this.run(name, params, options));
  }
  /** `runAs` with failures as data: the IPC, plugin-port and API paths. */
  replyAs(caller: Caller, name: string, params: Record<string, unknown>, options?: ActionTransportOptions, extra?: DecideExtra): Promise<ActionReply> {
    return this.settle(name, this.runAs(caller, name, params, options, extra));
  }
  private async settle(name: string, pending: Promise<unknown>): Promise<ActionReply> {
    try { return { ok: true, result: await pending }; }
    catch (error) {
      return { ok: false, error: error instanceof ActionRunError ? error.failure : { action: name, code: "execution_failed", message: String(error) } };
    }
  }
}
