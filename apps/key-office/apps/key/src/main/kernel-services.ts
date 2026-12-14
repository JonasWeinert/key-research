// The seam between main's two entries: the kernel's (main/index.ts), which starts the app and the
// kernel's services, and the shell's (main/shell-main.ts), which builds the windows, tabs, menus,
// launcher and browser on them. The kernel never imports the shell: it finds the shell's entry
// by the bundler's glob (as it finds app plugins, main/app-plugins.ts) and talks to it only
// through these types. Types only: nothing here runs.
import type { BrowserWindow, WebContents } from "electron";
import type { ActionCatalogueService, ActionHosts } from "./actions";
import type { commandNotifications } from "./actions-events";
import type { WorkspaceActions } from "./actions-workspace";
import type { AppSettingsStore } from "./app-settings";
import type { MainPlugins } from "./app-plugins";
import type { EventBus } from "./kernel/bus";
import type { KernelClient } from "./kernel/client";
import type { KernelGate } from "./kernel/gate";
import type { NativePluginStates } from "./kernel/native-plugins";
import type { PluginDataLifecycle } from "./kernel/plugin-data";
import type { BrowserManifest } from "./plugin-runtime/browser-contributions";
import type { startPluginHost } from "./plugin-runtime/ipc";
import type { WasmPluginHost } from "./plugin-runtime/wasm-host";
import type { SchedulerBridge } from "./scheduler-bridge";
import type { ThemeService } from "./themes";
import type { Registry, WorkspaceInfo } from "./workspaces";

/** What the shell is lent at module evaluation, before the app is ready. */
export interface KernelEarly {
  /** Main's event bus (main/kernel/bus.ts). */
  bus: EventBus;
  /** Main-process app plugins (main/app-plugins.ts). */
  appPlugins: MainPlugins;
}

/** What the kernel asks of the shell: the windows it draws and what they show. The shell
 *  answers from its own state; every call comes after the app is ready. */
export interface ShellHooks {
  /** The open workspace windows. */
  windows(): BrowserWindow[];
  /** The front workspace window's page, if one is open (the kernel's confirmation sheet). */
  frontContents(): WebContents | undefined;
  /** The front workspace window's workspace. */
  focusedWorkspace(): string | undefined;
  /** The workspaces a window shows now. */
  openWorkspaces(): string[];
  /** The frontmost workspace window's id, brought forward (one is opened when none is): where
   *  a client's call of a `shellOnly` action runs. */
  frontWindow(): number;
  /** The workspaces the shell last read from the registry. */
  knownWorkspaces(): WorkspaceInfo[];
  /** Reads the workspaces again (titles, menus, the workspaces window). */
  refreshWorkspaces(): Promise<unknown>;
  /** The workspaces window shows the registry's change. */
  launcherChanged(): void;
  /** Open readers of a linked pair's replaced shared file follow it. */
  followSharedFiles(workspaceId: string): unknown;
  /** The shell's `ui.*` actions (main/actions-ui.ts). */
  ui: NonNullable<ActionHosts["ui"]>;
  /** Whether `senderId` is an internal Key shell, page window, or non-web tab view. */
  ownsAppSurface?(senderId: number): boolean;
}

/** The kernel's services, running, handed to the shell once the app is ready. */
export interface KernelServices extends KernelEarly {
  themes: ThemeService;
  kernelClient: KernelClient;
  schedulerBridge: SchedulerBridge;
  pluginData: PluginDataLifecycle;
  nativePlugins: NativePluginStates;
  registry: Registry;
  /** The folder new workspaces are made in. */
  workspaceParent: string;
  actionCatalogue: ActionCatalogueService;
  /** The office actions over Office's main half (org.key.office.main): none while it is off. */
  officeActions: ActionHosts["office"];
  workspaceActions: WorkspaceActions;
  /** Reports a finished host command (facts, live events, linked files). */
  notifyCommand: ReturnType<typeof commandNotifications>;
  /** The gate every sandboxed runtime's call goes through. */
  runtimeGate: KernelGate;
  wasmHost: WasmPluginHost;
  /** The WASM plugins' manifests, once their host started. */
  wasmManifests(): BrowserManifest[];
  /** Developer mode's JS plugins, when any are named. */
  pluginHost: ReturnType<typeof startPluginHost> | undefined;
  /** App settings (app-settings.json), loaded. */
  appSettings: AppSettingsStore;
}

/** The shell's main entry (main/shell-main.ts's default export). */
export interface ShellEntry {
  /** At module evaluation: the shell's early listeners (deep links, second instance, quitting,
   *  files given to Key); answers what the kernel asks of it. */
  early(kernel: KernelEarly): ShellHooks;
  /** Once the kernel's services run: the shell's services, windows, menus and IPC. */
  start(kernel: KernelServices): Promise<unknown>;
}
