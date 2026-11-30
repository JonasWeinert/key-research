/** Catalogue federation and transport plumbing. Data schemas/logic remain in Rust. */
import { ActionRunError, unwrapActionReply, type ActionCatalogue, type ActionReply, type ActionSpec, type ActionTransportOptions, type ActionDispatch } from "../shared/actions";
import type { OfficeActions } from "./office-actions";
import registerTable from "../../../../../../crates/key-actions/fixtures/register.json";

/** Deprecated names (plugins.md §7), from key-actions' register table: old → new, never listed. */
export const ACTION_ALIASES: Readonly<Record<string, string>> = registerTable.aliases;
/** Writes that lose data beyond undo, for every owner (the register's `destructive` fact). */
export const DESTRUCTIVE_ACTIONS: ReadonlySet<string> = new Set(registerTable.destructive);
/** The current name for an action: itself unless it is a deprecated alias. */
export const resolveActionAlias = (name: string): string => ACTION_ALIASES[name] ?? name;
type Params = Record<string, unknown>;
/** Old parameters rewritten for merged actions (register `PARAMETER_MAPPED`). Unknown fields
 *  stay at the top level, so the new action's validator still names them. */
const ALIAS_PARAMETERS: Readonly<Record<string, (old: Params) => Params>> = {
  "ui.content.open": ({ content, ...rest }) => ({ ...rest, ...(content === undefined ? {} : { target: content }) }),
  "ui.source.open": ({ sourceId, title, read, pdf, ...rest }) => ({ ...rest, target: Object.fromEntries(Object.entries({ section: "source", sourceId, title, read, pdf }).filter(([, value]) => value !== undefined)) }),
  "ui.tab.splitRight": (old) => ({ ...old, direction: "right" }),
};
if (Object.keys(ALIAS_PARAMETERS).sort().join() !== [...registerTable.parameterMapped].sort().join()) throw Error("Alias parameter mappings differ from the register");
/** A call under its current name, with a deprecated alias's parameters mapped. */
export function resolveActionCall(name: string, params: Params): { name: string; params: Params } {
  const map = Object.hasOwn(ALIAS_PARAMETERS, name) ? ALIAS_PARAMETERS[name] : undefined;
  return { name: resolveActionAlias(name), params: map && params && typeof params === "object" && !Array.isArray(params) ? map(params) : params };
}
/** Office's register names (office.*) ↔ the office host's own command names. */
const OFFICE_REGISTER = new Map(Object.entries(ACTION_ALIASES).filter(([, current]) => current.startsWith("office.")));
const OFFICE_HOST = new Map([...OFFICE_REGISTER].map(([host, current]) => [current, host]));
export const officeRegisterName = (host: string) => OFFICE_REGISTER.get(host) ?? `office.${host}`;
const officeHostName = (name: string) => OFFICE_HOST.get(name) ?? name.slice("office.".length);
/** Namespaces the desktop host owns (route by owner, plugins.md §2.4). Main and the UI say
 *  which names they own; Office owns office.*; everything here goes to the workspace's host. */
const DESKTOP_NAMESPACES = ["library.", "note.", "database.", "fill.", "metadata.", "search.", "history.", "annotation.", "link.", "scheduler.", "plugin.data.", "workspace.settings.", "workspace.uiState."];
/** Actions that run as the calling plugin (plugin data's own calls, plugins.md §2.8): the
 *  desktop host refuses them unless main or the kernel stamps the caller. */
export const PLUGIN_CALLER_ACTIONS: ReadonlySet<string> = new Set(registerTable.pluginCaller);
/** The caller identity main or the kernel stamps on a call; never taken from a client's
 *  parameters or transport options. K1's kernel supplies it for plugin callers. */
export interface ActionCaller { plugin?: string }
const isDesktopName = (name: string) => DESKTOP_NAMESPACES.some(prefix => name.startsWith(prefix));
const isUiName = (name: string) => name.startsWith("ui.") || name.startsWith("os.");

export interface ActionHosts {
  /** The host's actual validated dispatch, used only for existing main UI notifications. */
  completed?(dispatch: ActionDispatch, workspaceId: string, result: unknown): void | Promise<void>;
  desktop<T>(command: string, args: Record<string, unknown>, workspaceId: string, options?: Pick<ActionTransportOptions, "gesture" | "priority">): Promise<T>;
  office: Pick<OfficeActions, "list" | "run">;
  ui?: { list(): ActionSpec[]; run(name: string, params: Record<string, unknown>): Promise<unknown> };
  main?: { handles(name: string): boolean; list(workspaceId: string): Promise<ActionSpec[]>; run(name: string, params: Record<string, unknown>, options?: ActionTransportOptions): Promise<unknown> };
}
const fail = (action: string, code: "invalid_params" | "unknown_action" | "execution_failed", message: string): never => { throw new ActionRunError({ action, code, message }); };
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
export function mergeCatalogues(desktop: ActionCatalogue, office: ActionSpec[], ui: ActionSpec[] = [], main: ActionSpec[] = []): ActionCatalogue {
  if (desktop.version !== 1) throw Error(`Unsupported action catalogue version ${desktop.version}`);
  if (desktop.actions.some(spec => spec.target !== "desktop")) throw Error("Desktop host returned an action owned by another target");
  if (ui.some(spec => !(spec.name.startsWith("ui.") || spec.name.startsWith("os.")) || !["main", "renderer"].includes(spec.target))) throw Error("UI catalogue returned an action owned by another target");
  if (main.some(spec => spec.target !== "main" || isUiName(spec.name) || spec.name.startsWith("office.") || isDesktopName(spec.name) && !spec.name.startsWith("fill.driver."))) throw Error("Main catalogue returned an action owned by another target");
  const actions = [...desktop.actions, ...office, ...ui, ...main], names = new Set<string>();
  for (const spec of actions) {
    if (names.has(spec.name)) throw Error(`Duplicate action: ${spec.name}`);
    if (spec.name in ACTION_ALIASES) throw Error(`Deprecated action name listed: ${spec.name}`);
    names.add(spec.name);
  }
  // The register's destructive fact covers every owner; Rust's own specs already carry it.
  return structuredClone({ version: 1, actions: actions.map(spec => DESTRUCTIVE_ACTIONS.has(spec.name) ? { ...spec, destructive: true } : spec) });
}

export class ActionCatalogueService {
  private desktopCatalogue?: Promise<ActionCatalogue>;
  constructor(private readonly hosts: ActionHosts) {}
  private desktop(workspaceId: string): Promise<ActionCatalogue> {
    const pending = this.desktopCatalogue ??= this.hosts.desktop<ActionCatalogue>("actions_list", {}, workspaceId);
    return pending.catch(error => { if (this.desktopCatalogue === pending) this.desktopCatalogue = undefined; throw error; });
  }
  private async office(): Promise<ActionSpec[]> {
    return (await this.hosts.office.list()).map(spec => {
      if (["library.", "ui.", "os.", "workspace.", "office."].some(prefix => spec.name.startsWith(prefix))) throw Error(`Office action uses a reserved namespace: ${spec.name}`);
      return { ...spec, name: officeRegisterName(spec.name), target: "office" as const, contexts: ["document"] };
    });
  }
  /** Discovery needs an explicitly chosen workspace host, not the focused window. */
  async list(workspaceId: string): Promise<ActionCatalogue> {
    actionWorkspace("actions.list", workspaceId);
    const [desktop, office, main] = await Promise.all([this.desktop(workspaceId), this.office(), this.hosts.main?.list(workspaceId)]);
    return mergeCatalogues(desktop, office, this.hosts.ui?.list(), main);
  }
  /** Metadata for one intent, retaining the same reserved-owner independence as run(). */
  async describe(name: string, workspaceId: string): Promise<ActionSpec | undefined> {
    actionWorkspace("actions.describe", workspaceId);
    name = resolveActionAlias(name);
    let spec: ActionSpec | undefined;
    if (isUiName(name)) spec = this.hosts.ui?.list().find(spec => spec.name === name);
    else if (this.hosts.main?.handles(name)) spec = (await this.hosts.main.list(workspaceId)).find(spec => spec.name === name);
    else if (name.startsWith("office.")) spec = (await this.office()).find(spec => spec.name === name);
    else spec = mergeCatalogues(await this.desktop(workspaceId), []).actions.find(spec => spec.name === name);
    return spec && structuredClone(spec);
  }
  async run<T = unknown>(name: string, params: Record<string, unknown>, transport?: ActionTransportOptions, caller?: ActionCaller): Promise<T> {
    try {
      if (typeof name !== "string" || !name) return fail("actions.run", "invalid_params", "Name an action");
      if (!params || typeof params !== "object" || Array.isArray(params)) return fail(name, "invalid_params", "Parameters must be an object");
      const options = transportOptions(name, transport);
      ({ name, params } = resolveActionCall(name, params));
      // Native OS services (os.*) are presented by main over an explicit window, as UI actions are.
      if (isUiName(name)) {
        if (!this.hosts.ui) return fail(name, "unknown_action", "No such UI action");
        return await this.hosts.ui.run(name, params) as T;
      }
      if (this.hosts.main?.handles(name)) return await this.hosts.main.run(name, params, options) as T;
      if (name.startsWith("workspace.") && !isDesktopName(name)) return fail(name, "unknown_action", "No such workspace action");
      // Desktop edits must not start or depend on the Office engines for discovery.
      if (isDesktopName(name)) return await this.runDesktop<T>(name, params, options, caller);
      // Office keeps its original schemas/implementation and works without inventing a
      // workspace parameter for engine-only actions (office.document.new, …).
      if (name.startsWith("office.")) {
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
  private async runDesktop<T>(name: string, params: Record<string, unknown>, options?: ActionTransportOptions, caller?: ActionCaller): Promise<T> {
    const workspaceId = actionWorkspace(name, params.workspaceId);
    const catalogue = mergeCatalogues(await this.desktop(workspaceId), []);
    if (!catalogue.actions.some(spec => spec.name === name)) return fail(name, "unknown_action", "No such action");
    if (PLUGIN_CALLER_ACTIONS.has(name) && !caller?.plugin) return fail(name, "invalid_params", "This action runs as a plugin, and no plugin called it");
    const args = { action: name, params, ...(caller?.plugin === undefined ? {} : { $plugin: caller.plugin }), ...(options?.background === undefined ? {} : { $background: options.background }), ...(options?.supersede === undefined ? {} : { $supersede: options.supersede }) };
    const hints = options && { ...(options.gesture === undefined ? {} : { gesture: options.gesture }), ...(options.priority === undefined ? {} : { priority: options.priority }) };
    const reply = await (hints && Object.keys(hints).length ? this.hosts.desktop<ActionReply<T>>("actions_run", args, workspaceId, hints) : this.hosts.desktop<ActionReply<T>>("actions_run", args, workspaceId));
    const result = unwrapActionReply(reply);
    if (reply.ok && reply.dispatch) await this.hosts.completed?.(reply.dispatch, workspaceId, result);
    return result;
  }
  /** Preserve structured failures across Electron's error serialization boundary. */
  async reply(name: string, params: Record<string, unknown>, options?: ActionTransportOptions): Promise<ActionReply> {
    try { return { ok: true, result: await this.run(name, params, options) }; }
    catch (error) {
      return { ok: false, error: error instanceof ActionRunError ? error.failure : { action: name, code: "execution_failed", message: String(error) } };
    }
  }
}
