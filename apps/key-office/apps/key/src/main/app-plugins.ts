// Main-process app plugins (docs/architecture/plugins.md §8). The kernel activates them through
// this context and never imports them: each plugin is a `main/<dir>/plugin.ts` whose default
// export is a MainPlugin, found by the bundler's glob, so the layer lint's direction holds.
import type { IpcMain } from "electron";
import type { ActionCatalogueService } from "./actions";

/** What the kernel lends an app plugin in main. Nothing here names a plugin. */
export interface MainPluginContext {
  /** The plugin's own folder for its state, under Key's user data. */
  directory: string;
  catalogue: Pick<ActionCatalogueService, "list" | "reply" | "describe">;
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
  /** A native question sheet with several buttons and a checkbox, on the workspace's window (or
   *  the front window when none is named), brought forward; undefined when no window is open. */
  ask(workspaceId: string | undefined, prompt: { message: string; detail: string; buttons: string[]; defaultId: number; cancelId: number; checkbox?: string }): Promise<{ response: number; checked: boolean; workspaceId: string } | undefined>;
  ipc: Pick<IpcMain, "handle" | "removeHandler">;
  /** Throws unless the sender is a workspace shell (Settings lives there). */
  requireShell(sender: number): void;
  onWorkspaceChange(listener: (workspaceId: string, name: string) => void): () => void;
  onOfficeHostStart(listener: () => void): () => void;
}
export interface MainPluginHandle { stop(): Promise<void> }
export interface MainPlugin {
  id: string;
  activate(context: MainPluginContext): Promise<MainPluginHandle>;
}

const modules = import.meta.glob<{ default: MainPlugin }>("./*/plugin.ts", { eager: true });

/** The kernel side: change and host-start notices fan out to the active plugins. */
export class MainPlugins {
  private changes = new Set<(workspaceId: string, name: string) => void>();
  private starts = new Set<() => void>();
  private active: { id: string; handle: MainPluginHandle }[] = [];
  constructor(private readonly plugins: MainPlugin[] = Object.values(modules).map((module) => module.default)) {}
  workspaceChanged(workspaceId: string, name: string): void { for (const listener of this.changes) listener(workspaceId, name); }
  officeHostStarted(): void { for (const listener of this.starts) listener(); }
  /** Activates every plugin; one failing plugin is reported and the others still start. */
  async activate(context: (id: string) => Omit<MainPluginContext, "onWorkspaceChange" | "onOfficeHostStart">): Promise<void> {
    for (const plugin of this.plugins) {
      try {
        const handle = await plugin.activate({
          ...context(plugin.id),
          onWorkspaceChange: (listener) => { this.changes.add(listener); return () => this.changes.delete(listener); },
          onOfficeHostStart: (listener) => { this.starts.add(listener); return () => this.starts.delete(listener); },
        });
        this.active.push({ id: plugin.id, handle });
      } catch (error) {
        console.warn(`${plugin.id} could not start:`, error);
      }
    }
  }
  get running(): boolean { return this.active.length > 0; }
  async stop(): Promise<void> {
    const active = this.active.splice(0);
    await Promise.allSettled(active.map(({ handle }) => handle.stop()));
    this.changes.clear(); this.starts.clear();
  }
}
