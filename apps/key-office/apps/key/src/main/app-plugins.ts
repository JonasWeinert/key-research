// Main-process app plugins (docs/architecture/plugins.md §8). The kernel activates them through
// this context and never imports them: each plugin is a `main/<dir>/plugin.ts`, or a plugin
// package's `plugins/<id>/main/plugin.ts` (docs/architecture/plugin-packages.md), whose default
// export is a MainPlugin, found by the bundler's glob, so the layer lint's direction holds.
import type { BrowserWindow, IpcMain, MenuItemConstructorOptions } from "electron";
import type { ActionCatalogueService } from "./actions";
import type { HostRequest } from "./rust-bridge";
import { hasKernel, kernel } from "./kernel/client";
import type { EventBus } from "./kernel/bus";
import type { BusEvent } from "../shared/kernel";
import { ActionRunError, type ActionSpec, type ActionTransportOptions } from "../shared/actions";

/** What the kernel lends an app plugin in main. Nothing here names a plugin. */
export interface MainPluginContext {
  /** The plugin's own folder for its state, under Key's user data. */
  directory: string;
  catalogue: Pick<ActionCatalogueService, "list" | "reply" | "describe" | "decide" | "replyAs">;
  workspaceExists(workspaceId: string): Promise<boolean>;
  /** The workspace whose view shows an open Office document, if one does. */
  officeDocumentOwner(doc: number): string | undefined;
  officeDocumentInfo(doc: number): Promise<{ path?: string | null }>;
  /** A native confirmation sheet on that workspace's window; false when it has none. */
  confirm(workspaceId: string, prompt: { message: string; detail: string; allow: string }): Promise<boolean>;
  /** Key's version (app.getVersion()). */
  appVersion: string;
  /** The registered workspaces that aren't hidden, with their names. */
  workspaces(): Promise<{ id: string; name: string }[]>;
  /** Every registered workspace with its folder (hidden ones too) and whether its host is
   *  running now; never creates one or starts a host. */
  workspaceFolders(): Promise<{ id: string; root: string; running?: boolean }[]>;
  /** The folder new workspaces are made in. */
  workspaceParent(): string;
  /** A native question sheet with several buttons and a checkbox, on the workspace's window (or
   *  the front window when none is named), brought forward; undefined when no window is open. */
  ask(workspaceId: string | undefined, prompt: { message: string; detail: string; buttons: string[]; defaultId: number; cancelId: number; checkbox?: string }): Promise<{ response: number; checked: boolean; workspaceId: string } | undefined>;
  /** Main's IPC. What the plugin registers through it goes when the plugin stops (removing a
   *  handler itself first is fine). */
  ipc: Pick<IpcMain, "handle" | "removeHandler" | "on" | "removeListener">;
  /** Entries in the app's menus while the plugin is on, at a slot the menu keeps for plugins;
   *  `items` is asked each time the menu is built, and the menu is built again when entries come
   *  or go. */
  menu(slot: MainMenuSlot, items: () => MenuItemConstructorOptions[]): () => void;
  /** Shell tab actions (`key:tab-action`) the plugin answers, by name: each gets the window the
   *  action came from (hand it back to the app's services) and its parameters; answering
   *  undefined answers with the window's tabs, as the shell's own actions do. */
  tabActions(handlers: Record<string, MainTabAction>): () => void;
  /** What the plugin does for tabs that show its content section: File › Save and Save As, and
   *  closing one (answering false keeps it open). */
  content(section: string, handler: MainContentHandler): () => void;
  /** Throws unless the sender is a workspace shell (Settings lives there). */
  requireShell(sender: number): void;
  /** `seq` is the kernel's cursor when the change is a fact it journaled. */
  onWorkspaceChange(listener: (workspaceId: string, name: string, seq?: number) => void): () => void;
  /** The event bus (K6): listen to facts and live events, announce the plugin's own. Listeners
   *  end with the plugin. */
  events: {
    on(listener: (event: BusEvent) => void, filter?: (event: BusEvent) => boolean): () => void;
    emit: EventBus["emit"];
    live: EventBus["live"];
    fact: EventBus["fact"];
  };
  onOfficeHostStart(listener: () => void): () => void;
  /** A workspace host command finished (a typed action's step, or one main ran itself), with its
   *  arguments and result: org.key.files' watcher follows the folders a command changed. */
  onCommand(listener: (command: string, args: Record<string, unknown>, result: unknown, workspaceId: string) => void): () => void;
  /** The workspaces shown in windows now (their linked folders are watched). */
  shownWorkspaces(): string[];
  /** A renderer page in a window of its own (index.html#<hash>) with the shell's preload. */
  openPage(hash: string, options: PageWindowOptions): BrowserWindow;
  /** Seams a plugin defines under its own id (plugins.md §2.3): the provider registers the
   *  service; a consumer asks for it by seam name when it needs it, never by provider. */
  provide(seam: string, service: object): () => void;
  service<T extends object>(seam: string): T | undefined;
  /** A request every workspace host runs when it starts, ahead of any other (its prelude),
   *  for as long as the plugin is on; none when the request answers undefined (not ready yet). */
  hostPrelude(request: () => HostRequest | undefined): () => void;
  /** Sends one of the plugin's own host commands to every running workspace host. */
  broadcast(command: string, args: Record<string, unknown>): Promise<void>;
  /** Runs one of the plugin's own host commands in one workspace's host (its main-side actions'
   *  steps there). */
  invoke<T = unknown>(workspaceId: string, command: string, args: Record<string, unknown>, options?: { binary?: Uint8Array }): Promise<T>;
  /** Runs the plugin's own `target: "main"` manifest actions (plugin-packages.md §5): the kernel
   *  decides each call, its closed parameters are checked here, then the handler runs. */
  actions(handlers: Record<string, MainActionHandler>): () => void;
  /** Books usage outside a call to the plugin itself on the kernel's ledger (the activity
   *  monitor's numbers): AI tokens its asks used, network bytes it sent and received. */
  usage(usage: { tokens?: number; netBytes?: number }): void;
}
/** A package's main-side action: parameters checked against its manifest, workspaceId included
 *  unless it is about the whole app (manifest `scope: "app"`). */
export type MainActionHandler = (params: Record<string, unknown>, options?: ActionTransportOptions) => Promise<unknown>;
/** Where the app's menus take plugins' entries: the File menu's group after Open… (new and open
 *  entries) and its group after Share… (print and export entries). */
export type MainMenuSlot = "file.open" | "file.share";
/** A window of the shell's, as the app hands it to a plugin: opaque, given back to the app. */
export type ShellWindowRef = object;
export type MainTabAction = (window: ShellWindowRef, params: Record<string, any>) => unknown;
export interface MainContentHandler {
  save?(window: ShellWindowRef, viewId: string, saveAs: boolean): Promise<boolean>;
  canClose?(window: ShellWindowRef, viewId: string): Promise<boolean>;
}
export interface PageWindowOptions { title: string; width: number; height: number; minWidth: number; minHeight: number }
export type KernelSupplied = "onWorkspaceChange" | "onOfficeHostStart" | "onCommand" | "provide" | "service" | "events" | "hostPrelude" | "actions" | "menu" | "tabActions" | "content" | "usage";

/** A plugin's own usage as the kernel's ledger reads it (`scheduler.report`, kind `usage`). */
export function usageReport(plugin: string, usage: { tokens?: number; netBytes?: number }) {
  const whole = (n?: number) => (Number.isFinite(n) && n! > 0 ? Math.round(n!) : 0);
  const tokens = whole(usage.tokens), netBytes = whole(usage.netBytes);
  return tokens || netBytes ? { kind: "usage", plugin, usage: { cpuMs: 0, wallMs: 0, netBytes, tokens } } : undefined;
}
export interface MainPluginHandle { stop(): Promise<void> }
export interface MainPlugin {
  id: string;
  activate(context: MainPluginContext): Promise<MainPluginHandle>;
}

const modules = {
  ...import.meta.glob<{ default: MainPlugin }>("./*/plugin.ts", { eager: true }),
  ...import.meta.glob<{ default: MainPlugin }>("../../../../../../plugins/org.key.*/main/plugin.ts", { eager: true }),
};

const packageManifests = import.meta.glob<{ default: { id: string; contributes?: { actions?: (Omit<ActionSpec, "kinds" | "contexts" | "target"> & { target?: string })[] }; scheduling?: { commands?: { command: string; slow?: boolean }[] } } }>(
  "../../../../../../plugins/org.key.*/manifest.json", { eager: true },
);
/** Packages' actions their main part runs (`"target": "main"`), in the catalogue's shape. */
export const PACKAGE_MAIN_SPECS: readonly (ActionSpec & { plugin: string })[] = Object.values(packageManifests).flatMap(({ default: manifest }) =>
  (manifest.contributes?.actions ?? []).filter((a) => a.target === "main").map(({ target: _target, ...a }) => ({
    ...a, destructive: a.destructive ?? false, kinds: ["library"], contexts: ["workspace"], target: "main" as const, plugin: manifest.id,
  })),
);
export const PACKAGE_MAIN_ACTIONS: ReadonlySet<string> = new Set(PACKAGE_MAIN_SPECS.map((s) => s.name));
/** Packages' host commands that wait on the network (manifest `scheduling.commands`): the
 *  bridge's slow lane before a host's priority table arrives (rust-bridge.ts). */
export const PACKAGE_SLOW_COMMANDS: readonly string[] = Object.values(packageManifests).flatMap(({ default: manifest }) =>
  (manifest.scheduling?.commands ?? []).filter((c) => c.slow).map((c) => c.command),
);

/** The JSON Schema subset manifests use (as key-plugin's `check`): type, enum, properties,
 *  required, additionalProperties: false, items. */
export function checkSchema(schema: Record<string, any>, value: unknown, path = "params"): string | undefined {
  const types: string[] = schema.type === undefined ? [] : Array.isArray(schema.type) ? schema.type : [schema.type];
  const is = (t: string) => t === "object" ? !!value && typeof value === "object" && !Array.isArray(value) : t === "array" ? Array.isArray(value) : t === "null" ? value === null
    : t === "integer" ? Number.isInteger(value) : typeof value === t;
  if (types.length && !types.some(is)) return `${path} must be ${types.join(" or ")}`;
  if (Array.isArray(schema.enum) && !schema.enum.some((o: unknown) => JSON.stringify(o) === JSON.stringify(value))) return `${path} must be one of ${schema.enum.map((o: unknown) => JSON.stringify(o)).join(", ")}`;
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const object = value as Record<string, unknown>, properties = (schema.properties ?? {}) as Record<string, Record<string, unknown>>;
    for (const name of (schema.required ?? []) as string[]) if (!(name in object)) return `${path}.${name} is required`;
    for (const [key, item] of Object.entries(object)) {
      if (properties[key]) { const failed = checkSchema(properties[key], item, `${path}.${key}`); if (failed) return failed; }
      else if (schema.additionalProperties === false) return `${path}.${key} is not a parameter${Object.keys(properties).length ? ` (parameters: ${Object.keys(properties).sort().join(", ")})` : ""}`;
    }
  }
  if (Array.isArray(value) && schema.items) for (const [i, item] of value.entries()) { const failed = checkSchema(schema.items, item, `${path}[${i}]`); if (failed) return failed; }
  return undefined;
}

/** The kernel side: change and host-start notices fan out to the active plugins. */
export class MainPlugins {
  private changes = new Set<(workspaceId: string, name: string) => void>();
  private starts = new Set<() => void>();
  private commands = new Set<(command: string, args: Record<string, unknown>, result: unknown, workspaceId: string) => void>();
  private seams = new Map<string, { owner: string; service: object }>();
  private preludes = new Set<() => HostRequest | undefined>();
  private handlers = new Map<string, { owner: string; run: MainActionHandler }>();
  private active: { id: string; handle: MainPluginHandle; owned: (() => void)[] }[] = [];
  private menus: { slot: MainMenuSlot; items: () => MenuItemConstructorOptions[] }[] = [];
  private menuListeners = new Set<() => void>();
  private tabHandlers = new Map<string, { owner: string; run: MainTabAction }>();
  private contents = new Map<string, { owner: string; handler: MainContentHandler }>();
  private bus?: EventBus;
  constructor(private readonly plugins: MainPlugin[] = Object.values(modules).map((module) => module.default)) {}
  /** Plugins hear changes and events from this bus (main's, set at start). */
  useBus(bus: EventBus): void { this.bus = bus; }
  /** Without a bus (tests), changes fan out from here. */
  workspaceChanged(workspaceId: string, name: string): void { for (const listener of this.changes) listener(workspaceId, name); }
  officeHostStarted(): void { for (const listener of this.starts) listener(); }
  /** A host command finished: the active plugins that listen hear it. */
  commandCompleted(command: string, args: Record<string, unknown>, result: unknown, workspaceId: string): void { for (const listener of this.commands) listener(command, args, result, workspaceId); }
  /** What the active plugins ask a starting workspace host to run first. */
  preludeRequests(): HostRequest[] { return [...this.preludes].flatMap((request) => request() ?? []); }
  private context?: (id: string) => Omit<MainPluginContext, KernelSupplied>;
  /** Activates every plugin the kernel has on; one failing plugin is reported and the others
   *  still start. The kernel's `plugin.stateChanged` starts and stops them later. */
  async activate(context: (id: string) => Omit<MainPluginContext, KernelSupplied>): Promise<void> {
    this.context = context;
    const off = await this.disabledInKernel();
    for (const plugin of this.plugins) if (!off.has(plugin.id)) await this.start(plugin);
  }
  private async disabledInKernel(): Promise<Set<string>> {
    if (!hasKernel()) return new Set();
    try { return new Set((await kernel().plugins()).plugins.filter((p) => p.state === "disabled").map((p) => p.id)); }
    catch { return new Set(); }
  }
  private async start(plugin: MainPlugin): Promise<void> {
    if (!this.context || this.active.some((a) => a.id === plugin.id)) return;
    const owned: (() => void)[] = [];
    try {
      const base = this.context(plugin.id);
      const ipc = base.ipc;
      const handle = await plugin.activate({
        ...base,
        // What the plugin registers on main's IPC goes with it.
        ipc: ipc && {
          handle: (channel, listener) => { ipc.handle(channel, listener); owned.push(() => ipc.removeHandler(channel)); },
          removeHandler: (channel) => ipc.removeHandler(channel),
          on: (channel, listener) => { ipc.on(channel, listener); owned.push(() => void ipc.removeListener(channel, listener)); return ipc as IpcMain; },
          removeListener: (channel, listener) => { ipc.removeListener(channel, listener); return ipc as IpcMain; },
        },
        menu: (slot, items) => {
          const entry = { slot, items };
          this.menus.push(entry);
          this.menuChanged();
          const off = () => { const at = this.menus.indexOf(entry); if (at >= 0) { this.menus.splice(at, 1); this.menuChanged(); } };
          owned.push(off);
          return off;
        },
        tabActions: (handlers) => {
          const offs = Object.entries(handlers).map(([name, run]) => {
            if (this.tabHandlers.has(name)) throw new Error(`The tab action ${name} already has a handler`);
            const entry = { owner: plugin.id, run };
            this.tabHandlers.set(name, entry);
            return () => { if (this.tabHandlers.get(name) === entry) this.tabHandlers.delete(name); };
          });
          const off = () => { for (const o of offs) o(); };
          owned.push(off);
          return off;
        },
        content: (section, handler) => {
          if (this.contents.has(section)) throw new Error(`The ${section} tabs already have a handler`);
          const entry = { owner: plugin.id, handler };
          this.contents.set(section, entry);
          const off = () => { if (this.contents.get(section) === entry) this.contents.delete(section); };
          owned.push(off);
          return off;
        },
        onWorkspaceChange: (listener) => {
          // A scoped change on the bus: a fact or live event naming a workspace and a change name.
          const off = this.bus
            ? this.bus.on((event) => listener(event.workspaceId!, event.change!, event.seq), (event) => !!event.change && !!event.workspaceId)
            : (this.changes.add(listener), () => { this.changes.delete(listener); });
          owned.push(off);
          return off;
        },
        events: {
          on: (listener, filter) => {
            if (!this.bus) return () => {};
            const off = this.bus.on(listener, filter);
            owned.push(off);
            return off;
          },
          emit: (channel, payload, windows) => this.bus?.emit(channel, payload, windows),
          live: (name, payload, workspaceId, change) => this.bus?.live(name, payload, workspaceId, change),
          fact: (name, workspaceId, change, data) => this.bus ? this.bus.fact(name, workspaceId, change, data) : change && this.workspaceChanged(workspaceId, change),
        },
        onOfficeHostStart: (listener) => { this.starts.add(listener); const off = () => { this.starts.delete(listener); }; owned.push(off); return off; },
        onCommand: (listener) => { this.commands.add(listener); const off = () => { this.commands.delete(listener); }; owned.push(off); return off; },
        provide: (seam, service) => {
          if (!seam.startsWith(`${plugin.id}.`)) throw new Error(`${plugin.id} can only provide seams under its own id`);
          if (this.seams.has(seam)) throw new Error(`${seam} already has a provider`);
          const entry = { owner: plugin.id, service };
          this.seams.set(seam, entry);
          // The kernel's seam registry records the provider too (sealed seams are refused there).
          if (hasKernel()) void kernel().register(plugin.id, { kind: "external", label: `provides ${seam}` }).catch(() => undefined);
          const off = () => { if (this.seams.get(seam) === entry) this.seams.delete(seam); };
          owned.push(off);
          return off;
        },
        service: <T extends object>(seam: string) => this.seams.get(seam)?.service as T | undefined,
        hostPrelude: (request) => { this.preludes.add(request); const off = () => { this.preludes.delete(request); }; owned.push(off); return off; },
        usage: (usage) => {
          const report = usageReport(plugin.id, usage);
          if (report && hasKernel()) void kernel().scheduler.report([report]).catch(() => undefined);
        },
        actions: (handlers) => {
          const offs = Object.entries(handlers).map(([name, run]) => {
            const spec = PACKAGE_MAIN_SPECS.find((s) => s.name === name);
            if (!spec || spec.plugin !== plugin.id) throw new Error(`${plugin.id} has no main action ${name}`);
            const entry = { owner: plugin.id, run };
            this.handlers.set(name, entry);
            return () => { if (this.handlers.get(name) === entry) this.handlers.delete(name); };
          });
          const off = () => { for (const o of offs) o(); };
          owned.push(off);
          return off;
        },
      });
      this.active.push({ id: plugin.id, handle, owned });
    } catch (error) {
      for (const off of owned.reverse()) off();
      console.warn(`${plugin.id} could not start:`, error);
    }
  }
  /** The kernel turned a plugin on or off: start it, or stop it and undo what it registered. */
  async stateChanged(change: { id: string; state: string }): Promise<void> {
    const plugin = this.plugins.find((p) => p.id === change.id);
    if (!plugin) return;
    if (change.state === "disabled") {
      const index = this.active.findIndex((a) => a.id === change.id);
      if (index < 0) return;
      const [entry] = this.active.splice(index, 1);
      await entry.handle.stop().catch(() => undefined);
      for (const off of entry.owned.reverse()) off();
    } else if (change.state === "enabled") await this.start(plugin);
  }
  /** Seams the app itself provides for areas not packaged yet (the AI service), under their
   *  area's id; plugins ask for them by name as for any seam. */
  provideHost(seam: string, service: object): () => void {
    const entry = { owner: "kernel", service };
    this.seams.set(seam, entry);
    return () => { if (this.seams.get(seam) === entry) this.seams.delete(seam); };
  }
  /** Main's action host for packages' main-side actions (ActionHosts.main, beside the
   *  workspace actions): known while the package's main part is running. */
  handlesAction(name: string): boolean { return PACKAGE_MAIN_ACTIONS.has(name); }
  actionSpecs(): ActionSpec[] { return PACKAGE_MAIN_SPECS.map(({ plugin: _plugin, ...spec }) => structuredClone(spec)); }
  async runAction(name: string, params: Record<string, unknown>, options?: ActionTransportOptions): Promise<unknown> {
    const spec = PACKAGE_MAIN_SPECS.find((s) => s.name === name);
    if (!spec) throw new ActionRunError({ action: name, code: "unknown_action", message: "No such action" });
    const invalid = checkSchema(spec.params, params);
    if (invalid) throw new ActionRunError({ action: name, code: "invalid_params", message: invalid });
    // An app action (manifest `scope: "app"`: threads, pairings, syncs over every workspace)
    // names no workspace; any other names one.
    if (spec.scope !== "app" && (typeof params.workspaceId !== "string" || !params.workspaceId.trim() || params.workspaceId === "all")) throw new ActionRunError({ action: name, code: "invalid_params", message: "workspaceId must name one workspace" });
    const handler = this.handlers.get(name);
    if (!handler) throw new ActionRunError({ action: name, code: "target_unavailable", message: "Its plugin is not running" });
    return handler.run(params, options);
  }
  /** The active plugins' entries for a menu slot, in the order they started. */
  menuItems(slot: MainMenuSlot): MenuItemConstructorOptions[] { return this.menus.filter((m) => m.slot === slot).flatMap((m) => m.items()); }
  /** The app builds its menu again when plugins' entries come or go. */
  onMenuChange(listener: () => void): () => void { this.menuListeners.add(listener); return () => { this.menuListeners.delete(listener); }; }
  private menuChanged(): void { for (const listener of this.menuListeners) listener(); }
  /** An active plugin's handler for a shell tab action. */
  tabAction(name: string): MainTabAction | undefined { return this.tabHandlers.get(name)?.run; }
  /** An active plugin's handler for tabs showing a content section. */
  contentHandler(section: string | undefined): MainContentHandler | undefined { return section ? this.contents.get(section)?.handler : undefined; }
  get running(): boolean { return this.active.length > 0; }
  /** Whether the plugin's main half runs now (it is on). */
  isActive(id: string): boolean { return this.active.some((a) => a.id === id); }
  /** A seam an active plugin provides, for the shell's own callers (`ui.zotero.plugin`). */
  service<T extends object>(seam: string): T | undefined { return this.seams.get(seam)?.service as T | undefined; }
  async stop(): Promise<void> {
    const active = this.active.splice(0);
    await Promise.allSettled(active.map(({ handle }) => handle.stop()));
    for (const { owned } of active) for (const off of owned.reverse()) off();
    this.changes.clear(); this.starts.clear(); this.seams.clear(); this.preludes.clear();
  }
}
