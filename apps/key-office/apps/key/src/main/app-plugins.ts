// Main-process app plugins (docs/architecture/plugins.md §8). The kernel activates them through
// this context and never imports them: each plugin is a `main/<dir>/plugin.ts`, or a plugin
// package's `plugins/<id>/main/plugin.ts` (docs/architecture/plugin-packages.md), whose default
// export is a MainPlugin, found by the bundler's glob, so the layer lint's direction holds.
import type { BrowserWindow, IpcMain } from "electron";
import type { ActionCatalogueService } from "./actions";
import type { HostRequest } from "./rust-bridge";
import { hasKernel, kernel } from "./kernel/client";
import type { EventBus } from "./kernel/bus";
import type { BusEvent } from "../shared/kernel";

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
  /** Every registered workspace with its folder (hidden ones too); never creates one. */
  workspaceFolders(): Promise<{ id: string; root: string }[]>;
  /** The folder new workspaces are made in. */
  workspaceParent(): string;
  /** A native question sheet with several buttons and a checkbox, on the workspace's window (or
   *  the front window when none is named), brought forward; undefined when no window is open. */
  ask(workspaceId: string | undefined, prompt: { message: string; detail: string; buttons: string[]; defaultId: number; cancelId: number; checkbox?: string }): Promise<{ response: number; checked: boolean; workspaceId: string } | undefined>;
  ipc: Pick<IpcMain, "handle" | "removeHandler">;
  /** Throws unless the sender is a workspace shell (Settings lives there). */
  requireShell(sender: number): void;
  onWorkspaceChange(listener: (workspaceId: string, name: string) => void): () => void;
  /** The event bus (K6): listen to facts and live events, announce the plugin's own. Listeners
   *  end with the plugin. */
  events: {
    on(listener: (event: BusEvent) => void, filter?: (event: BusEvent) => boolean): () => void;
    emit: EventBus["emit"];
    live: EventBus["live"];
    fact: EventBus["fact"];
  };
  onOfficeHostStart(listener: () => void): () => void;
  /** A renderer page in a window of its own (index.html#<hash>) with the shell's preload. */
  openPage(hash: string, options: PageWindowOptions): BrowserWindow;
  /** Seams a plugin defines under its own id (plugins.md §2.3): the provider registers the
   *  service; a consumer asks for it by seam name when it needs it, never by provider. */
  provide(seam: string, service: object): () => void;
  service<T extends object>(seam: string): T | undefined;
  /** A request every workspace host runs when it starts, ahead of any other (its prelude),
   *  for as long as the plugin is on. */
  hostPrelude(request: () => HostRequest): () => void;
  /** Sends one of the plugin's own host commands to every running workspace host. */
  broadcast(command: string, args: Record<string, unknown>): Promise<void>;
}
export interface PageWindowOptions { title: string; width: number; height: number; minWidth: number; minHeight: number }
type KernelSupplied = "onWorkspaceChange" | "onOfficeHostStart" | "provide" | "service" | "events" | "hostPrelude";
export interface MainPluginHandle { stop(): Promise<void> }
export interface MainPlugin {
  id: string;
  activate(context: MainPluginContext): Promise<MainPluginHandle>;
}

const modules = {
  ...import.meta.glob<{ default: MainPlugin }>("./*/plugin.ts", { eager: true }),
  ...import.meta.glob<{ default: MainPlugin }>("../../../../../../plugins/org.key.*/main/plugin.ts", { eager: true }),
};

/** The kernel side: change and host-start notices fan out to the active plugins. */
export class MainPlugins {
  private changes = new Set<(workspaceId: string, name: string) => void>();
  private starts = new Set<() => void>();
  private seams = new Map<string, { owner: string; service: object }>();
  private preludes = new Set<() => HostRequest>();
  private active: { id: string; handle: MainPluginHandle; owned: (() => void)[] }[] = [];
  private bus?: EventBus;
  constructor(private readonly plugins: MainPlugin[] = Object.values(modules).map((module) => module.default)) {}
  /** Plugins hear changes and events from this bus (main's, set at start). */
  useBus(bus: EventBus): void { this.bus = bus; }
  /** Without a bus (tests), changes fan out from here. */
  workspaceChanged(workspaceId: string, name: string): void { for (const listener of this.changes) listener(workspaceId, name); }
  officeHostStarted(): void { for (const listener of this.starts) listener(); }
  /** What the active plugins ask a starting workspace host to run first. */
  preludeRequests(): HostRequest[] { return [...this.preludes].map((request) => request()); }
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
      const handle = await plugin.activate({
        ...this.context(plugin.id),
        onWorkspaceChange: (listener) => {
          // A scoped change on the bus: a fact or live event naming a workspace and a change name.
          const off = this.bus
            ? this.bus.on((event) => listener(event.workspaceId!, event.change!), (event) => !!event.change && !!event.workspaceId)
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
  get running(): boolean { return this.active.length > 0; }
  /** Whether the plugin's main half runs now (it is on). */
  isActive(id: string): boolean { return this.active.some((a) => a.id === id); }
  /** A seam an active plugin provides, for the shell's own callers (`ui.zotero.plugin`). */
  service<T extends object>(seam: string): T | undefined { return this.seams.get(seam)?.service as T | undefined; }
  async stop(): Promise<void> {
    const active = this.active.splice(0);
    await Promise.allSettled(active.map(({ handle }) => handle.stop()));
    this.changes.clear(); this.starts.clear(); this.seams.clear(); this.preludes.clear();
  }
}
