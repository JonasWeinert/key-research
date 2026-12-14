// Main's entry, the kernel's (docs/architecture/plugins.md §1): it starts the app (single
// instance, error handlers, quitting) and the kernel's services (the kernel process, the
// scheduler bridge, plugin data, native OS services, the workspace registry, the action
// catalogue, the plugin runtimes, the settings store), then hands them to the shell's entry
// (main/shell-main.ts), which builds the windows, tabs, menus, launcher and browser on them.
// The kernel never imports the shell: it finds the shell's entry by the bundler's glob and
// meets it through main/kernel-services.ts, where the shell answers what the kernel asks of it.
import { fileRequest } from "./file-transport";
import { recordDrag, recordKernelOs, recordShare, testMode } from "./test-mode";
import { startupMark, warmUpExecutable } from "./startup-marks";
import { app, BrowserWindow, webContents, ipcMain } from "electron";
import { existsSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { KernelClient, hasKernel, kernel, useKernel } from "./kernel/client";
import { EventBus } from "./kernel/bus";
import { NativePluginStates } from "./kernel/native-plugins";
import { PluginDataLifecycle } from "./kernel/plugin-data";
import { ThemeService, keyPages } from "./themes";
import { preferredBackend } from "./secrets";
import { AppSettingsStore } from "./app-settings";
import { hostKeyRequests } from "./services/setup";
import { Registry } from "./workspaces";
import { ActionCatalogueService, DESTRUCTIVE_ACTIONS } from "./actions";
import { PACKAGE_MAIN_ACTIONS, PACKAGE_MAIN_SPECS, PACKAGE_SLOW_COMMANDS, MainPlugins } from "./app-plugins";
import { setPackageSlowCommands } from "./rust-bridge";
import { WorkspaceActions } from "./actions-workspace";
import { commandNotifications } from "./actions-events";
import type { OfficeMain } from "../../../../../../plugins/org.key.office/main/api";
import { SchedulerBridge } from "./scheduler-bridge";
import { ElectronPresenter, NativeServices, RecordingPresenter, useNativeServices } from "./native-services";
import { fatal, installErrorHandlers, logLine, notify } from "./app-notices";
import { registerMediaScheme } from "./note-media";
import { devPluginFolders, devRepinIds, hostDigest, installedPluginFolders, loadDevPackage, pinDevPackages, verifiedInstalledFolders } from "./plugin-runtime/dev-loader";
import { legacySettingsFile, startPluginHost } from "./plugin-runtime/ipc";
import { kernelSettingsStore, migratePluginSettings } from "./plugin-runtime/services";
import { ConfirmSheet } from "./kernel/confirm-sheet";
import { connectKernel, gateBridge } from "./plugin-runtime/kernel-wiring";
import { PluginDataUpgrades, type UpgradeRuntime } from "./plugin-runtime/upgrades";
import { pluginGate } from "./kernel/plugin-gate";
import { servicesProvider } from "./services-provider";
import { WasmPluginHost, extractorSocket, packageFolders } from "./plugin-runtime/wasm-host";
import { WasmSurfaces, wasmSurfaceIpc } from "./plugin-runtime/wasm-surfaces";
import { POOL_SCHEME_PRIVILEGES } from "./plugin-runtime/sandbox";
import { WEBVIEW_SCHEME_PRIVILEGES } from "./plugin-runtime/webview";
import type { BrowserManifest } from "./plugin-runtime/browser-contributions";
import { powerStateRequest } from "./power-state";
import type { ShellEntry } from "./kernel-services";

/** The shell's entry (main/shell-main.ts), found by the bundler as app plugins are, so the
 *  kernel names none of the shell's modules. */
const shellEntry: ShellEntry = (() => {
  const found = Object.values(import.meta.glob<{ default: ShellEntry }>("./shell-main.ts", { eager: true }));
  if (found.length !== 1) throw Error("Key's shell (main/shell-main.ts) is missing from this build");
  return found[0].default;
})();
// Packages' slow host commands, for the bridge's slow lane before a host's table arrives.
setPackageSlowCommands(PACKAGE_SLOW_COMMANDS);
const appPlugins = new MainPlugins();
/** Main's event bus (main/kernel/bus.ts): facts the kernel journals and live events, delivered
 *  to app plugins (scoped changes) and to windows (renderer channels). */
const bus = new EventBus(() => (hasKernel() ? kernel() : undefined));
appPlugins.useBus(bus);
bus.on((event) => {
  if (!event.renderer) return;
  const windows = event.windows === "all" ? BrowserWindow.getAllWindows() : shell.windows();
  for (const window of windows) if (!window.isDestroyed()) window.webContents.send(event.renderer, event.payload);
});
/** The office actions (office-actions.ts) over Office's main half: none while Office is off. */
const OFFICE_OFF = "Office is turned off in Settings › Plugins.";
const office = () => appPlugins.service<OfficeMain>("org.key.office.main");
const officeActions = {
  list: async (kind?: string) => (await office()?.actions.list(kind)) ?? [],
  run: (name: string, params: Record<string, unknown>) => {
    const on = office();
    if (!on) throw Error(OFFICE_OFF);
    return on.actions.run(name, params);
  },
};
startupMark("main-evaluated");
/** The kernel's executable (key-kernel-host). */
const kernelExecutable = () =>
  process.env.KEY_KERNEL_EXECUTABLE ??
  (app.isPackaged ? join(process.resourcesPath, "backend/key-kernel-host") : join(resolve(app.getAppPath(), "../../../.."), "target/backend/debug/key-kernel-host"));
/** The workspace host's executable (key-desktop-host). */
const desktopHostExecutable = () =>
  process.env.KEY_HOST_EXECUTABLE ??
  (app.isPackaged ? join(process.resourcesPath, "backend/key-desktop-host") : join(resolve(app.getAppPath(), "../../../.."), "target/backend/debug/key-desktop-host"));
// macOS checks an executable the first time it runs after it was installed or updated (about
// 2 s for the workspace host, longer on a busy Mac), and a fresh profile's first workspace
// waits on its host. Running it once now, with nothing to do, starts that check alongside
// Electron's own start; an executable already checked exits within milliseconds.
// The kernel goes first: main waits for it before anything else.
if (process.platform === "darwin") for (const executable of [kernelExecutable(), desktopHostExecutable()]) warmUpExecutable(executable);
app.setName("Key");
registerMediaScheme(POOL_SCHEME_PRIVILEGES, WEBVIEW_SCHEME_PRIVILEGES);
// The shell's early listeners: key:// links, a second instance, quitting, files given to Key.
const shell = shellEntry.early({ bus, appPlugins });
if (process.env.KEY_USER_DATA)
  app.setPath("userData", process.env.KEY_USER_DATA);
installErrorHandlers();
// Hosts still running for the workspaces window's sake (a summary) end with the app. The
// document engine ends with org.key.office (its stop, with the other plugins'): its documents
// close (their recovery copies go) and it exits once it has written what it was writing.
/** Quitting's stop of the plugins' main halves and the kernel, once begun; `stopped` once done. */
let stopping: Promise<void> | undefined;
let stopped = false;
let kernelClientRef: KernelClient | undefined;
let registryRef: Registry | undefined;
let wasmHostRef: WasmPluginHost | undefined;
// Plugin themes (K10): the kernel keeps the choice; every Key window applies it live.
const themes = new ThemeService({
  kernel: () => kernelClientRef,
  targets: () => keyPages(webContents.getAllWebContents(), join(__dirname, "../renderer")),
  // A live event on the bus (K6): app plugins can follow it; this listener reaches every Key page.
  publish: (theme) => bus.live("theme.changed", theme),
});
bus.on((event) => themes.send(event.payload as Parameters<ThemeService["send"]>[0]), (event) => event.name === "theme.changed");
/** The longest quitting waits for the plugins and the kernel to stop (Office's own steps are 5 s each). */
const QUIT_DEADLINE_MS = 20_000;
app.on("will-quit", (event) => {
  // Quitting stops the plugins' main halves (Office saves and closes its documents and ends its
  // engine), then the kernel, and quits once they are done: a quit asked again meanwhile (the
  // last window closing) waits for them too. With no kernel client yet (a second instance quits
  // before ready) the app still quits, and one that does not stop in time never holds it.
  if (!stopped) {
    event.preventDefault();
    stopping ??= Promise.race([
      (async () => {
        if (appPlugins.running) await appPlugins.stop().catch(() => undefined);
        await wasmHostRef?.stop().catch(() => undefined);
        await Promise.resolve(kernelClientRef?.shutdown()).catch(() => undefined);
      })(),
      new Promise<void>((done) => setTimeout(done, QUIT_DEADLINE_MS).unref()),
    ]).finally(() => {
      stopped = true;
      app.quit();
    });
    return;
  }
  registryRef?.close();
});
if (!app.requestSingleInstanceLock()) app.quit();
else
  app
    .whenReady()
    .then(async () => {
      startupMark("ready");
      // Assigned in order below; callbacks given before then read them when they run.
      let schedulerBridge: SchedulerBridge | undefined;
      let pluginData: PluginDataLifecycle;
      let nativePlugins: NativePluginStates | undefined;
      let registry: Registry;
      let provideService: ((request: unknown) => Promise<void>) | undefined;
      let actionCatalogue: ActionCatalogueService;
      const root = resolve(app.getAppPath(), "../../../..");
      // The kernel authority (crates/key-kernel): every action call is decided there; while it
      // is down nothing runs, a notice says so, and it restarts by itself.
      const secretsChoice = await preferredBackend({ env: process.env, platform: process.platform, isPackaged: app.isPackaged, bundlePath: process.platform === "darwin" ? resolve(app.getPath("exe"), "../../..") : undefined });
      // Key's own WASM plugins (plugins/packages, K8): declared to the kernel, run by key-plugin-host.
      const wasmPackages = app.isPackaged ? join(process.resourcesPath, "plugin-packages") : join(root, "plugins/packages");
      const wasmHostExecutable = process.env.KEY_PLUGIN_HOST_EXECUTABLE ?? (app.isPackaged ? join(process.resourcesPath, "backend/key-plugin-host") : join(root, "target/backend/debug/key-plugin-host"));
      // Workspace hosts reach the `metadata.extractors` seam on the plugin host's socket.
      if (existsSync(wasmHostExecutable)) process.env.KEY_PLUGIN_HOST_SOCKET ??= extractorSocket(app.getPath("userData"));
      const kernelClient = new KernelClient({
        firstPartyPackages: packageFolders(wasmPackages),
        executable: kernelExecutable(),
        dataDir: join(app.getPath("userData"), "kernel"),
        // The first-party manifests; the packages' (plugins/org.key.*/manifest.json) sit beside them.
        plugins: join(app.isPackaged ? join(process.resourcesPath, "plugins") : join(root, "plugins"), "first-party"),
        // Developer mode's plugin packages are declared to the kernel (plugin-runtime/dev-loader.ts).
        packages: devPluginFolders(),
        secretsDir: join(app.getPath("userData"), "kernel"),
        secretsBackend: secretsChoice.backend,
        // Test mode records native OS calls instead of making them.
        ...(testMode ? { osPlatform: "fake" as const } : {}),
        onDown: (error) => notify("error", "Key's kernel stopped. Actions are paused until it restarts.", error.message),
        onUp: () => { notify("info", "Key's kernel restarted. Actions run again."); void bus.flush(); },
        onEvent: (name, result) => {
          if (schedulerBridge?.kernelEvent(name, result)) return;
          // A plugin asked to run its job now (a window got focus): the due jobs run at once.
          if (name === "scheduler.jobs.wake") { pluginData?.wake(); return; }
          themes.kernelEvent(name);
          // A revoked API client: a live event, so the local API closes its streams.
          if (name === "client.revoked") { bus.live("client.revoked", result); return; }
          // A plugin's Services menu entry was chosen in another app (services-provider.ts).
          if (name === "os.services.requested") { void provideService?.(result); return; }
          if (name !== "plugin.stateChanged") return;
          void appPlugins.stateChanged(result as { id: string; state: string });
          // Every window's shell shows or hides the plugin's contributions and actions.
          bus.emit("plugin-state-changed", result);
          void pluginData.stateChanged(result as { id: string; state: string });
          void nativePlugins?.stateChanged(result as { id: string; state: string });
        },
      });
      kernelClientRef = kernelClient;
      if (testMode) recordKernelOs(() => kernelClient.os.fakeCalls());
      useKernel(kernelClient);
      // Workspace hosts take background slots from the kernel's ledger and report to it.
      schedulerBridge = new SchedulerBridge({
        kernel,
        // Only to a running host: the ledger's answer to a host that retired meanwhile must not
        // start it again (what it held went back when it stopped).
        toHost: (workspaceId, args) => (registry.isRunning(workspaceId) ? registry.invoke("scheduler_remote", args, workspaceId) : Promise.resolve(null)),
        running: () => registry?.running() ?? [],
      });
      if (kernelClient.available()) await schedulerBridge.start();
      // Plugin data: declarations ahead of everything in each host, and the ledger's due jobs.
      // Plugins' own upgrade functions take their old data to the current version (K5, K8).
      const upgradeRuntimes: UpgradeRuntime[] = [];
      const dataUpgrades = new PluginDataUpgrades({ invoke: (workspaceId, command, args) => registry.invoke(command, args, workspaceId), runtimes: () => upgradeRuntimes });
      pluginData = new PluginDataLifecycle({ kernel, actions: () => actionCatalogue, running: () => registry?.running() ?? [], upgrades: dataUpgrades });
      if (kernelClient.available()) pluginData.start();
      // Plugin settings live in the kernel's store; main's old file moves there once (what the
      // kernel does not know yet stays in it for the next start).
      if (kernelClient.available()) {
        void migratePluginSettings(kernelClient, legacySettingsFile(join(app.getPath("userData"), "plugin-settings.json")))
          .then((moved) => { if (moved?.imported.length) console.log(`[plugins] settings moved to the kernel: ${moved.imported.join(", ")}`); })
          .catch((error) => console.error(`[plugins] settings not moved: ${error instanceof Error ? error.message : error}`));
      }
      // Native OS services: the kernel decides and builds them; main only draws window-bound ones.
      const presenter = testMode
        ? new RecordingPresenter({
            share: (share) => recordShare({ filePaths: "filePaths" in share.item ? share.item.filePaths : [], urls: "urls" in share.item ? share.item.urls : [], texts: "texts" in share.item ? share.item.texts : [] }),
            drag: recordDrag,
          })
        : new ElectronPresenter((message) => logLine("dialog", message));
      useNativeServices(new NativeServices({ kernel, presenter: () => presenter }));
      // Compiled-in plugin packages run in each workspace host: it hears which are off.
      nativePlugins = new NativePluginStates(kernel, (command, args) => registry.broadcast(command, args));
      await nativePlugins.refresh().catch(() => undefined);
      if (!kernelClient.available()) notify("error", "Key's kernel is not built, so no action can run.", "Run npm run build:backend.");
      const workspaceParent =
        process.env.KEY_WORKSPACE_PARENT ?? join(app.getPath("documents"), "Key");
      // Library hosts read the chosen citation style from the settings file and keep
      // installed styles in one app-wide folder.
      process.env.KEY_APP_SETTINGS_FILE = join(app.getPath("userData"), "app-settings.json");
      // The DOCX editor's engine; library hosts run it too, to read documents for search
      // (`key-office-host --extract`, key-index).
      process.env.KEY_OFFICE_HOST_EXECUTABLE ??= app.isPackaged ? join(process.resourcesPath, "backend/key-office-host") : join(root, "target/backend/debug/key-office-host");
      process.env.KEY_CITATION_STYLES_DIR = join(app.getPath("userData"), "citation-styles");
      // Site icons, shared by every workspace and stored once per icon (key-favicons).
      process.env.KEY_ICON_DIR ??= join(app.getPath("userData"), "icons");
      // The shipped CSL styles and locales (CC BY-SA data files, read by the host on demand).
      process.env.KEY_CITATION_DATA_DIR ??= app.isPackaged ? join(process.resourcesPath, "citation") : join(root, "data/citation");
      // The DOCX editor's bundled Language packs (spelling and hyphenation beyond English; separate
      // data files under their own licences, vendor/craft-i18n, LICENSES.md).
      process.env.KEY_DOCX_LANGUAGE_PACKS ??= app.isPackaged ? join(process.resourcesPath, "language-packs") : join(root, "vendor/craft-i18n/language-packs");
      registry = new Registry({
        registryDir: join(app.getPath("userData"), "workspaces"),
        defaultWorkspaceParent: workspaceParent,
        hostExecutable: desktopHostExecutable(),
        pdfiumPath:
          process.env.PDFIUM_DYNAMIC_LIB_PATH ??
          (app.isPackaged
            ? join(process.resourcesPath, "backend/libpdfium.dylib")
            : join(root, "vendor/pdfium/lib/libpdfium.dylib")),
        prelude: () => [...(schedulerBridge && kernelClient?.available() ? [schedulerBridge.prelude()] : []), ...hostKeyRequests(), ...(nativePlugins ? [nativePlugins.request()] : []), ...appPlugins.preludeRequests(), powerStateRequest(), ...pluginData.preludeRequests()],
        // Background lookups filled sources in: open views refresh (the host throttles it).
        // The kernel journals the facts and names their channels (crates/key-kernel/src/facts.rs);
        // the scheduler's permits and reports go to the kernel's ledger (main/scheduler-bridge.ts).
        onHostEvent: (workspaceId, name, result) => {
          if (schedulerBridge?.hostEvent(workspaceId, name, result)) return;
          void bus.host(workspaceId, name, result);
        },
        // What a stopped host held on the ledger goes back to it.
        onHostClosed: (workspaceId) => schedulerBridge?.hostClosed(workspaceId),
        // A workspace no window shows keeps no host between its background syncs.
        shown: (workspaceId) => shell.openWorkspaces().includes(workspaceId),
      });
      registryRef = registry;
      const notifyCommand = commandNotifications({ bus, followSharedFiles: (workspaceId) => shell.followSharedFiles(workspaceId) });
      const workspaceActions = new WorkspaceActions({ registry, refreshWorkspaces: () => shell.refreshWorkspaces(), launcherChanged: () => shell.launcherChanged() });
      actionCatalogue = new ActionCatalogueService({
        // Commands that change which folders are watched have org.key.files' watcher follow too.
        completed: async (dispatch, workspaceId, result) => { await notifyCommand(dispatch.command, dispatch.args, result, workspaceId); appPlugins.commandCompleted(dispatch.command, dispatch.args, result, workspaceId); },
        desktop: (command, args, workspaceId, options) => { const request = fileRequest(command, args, options); return registry.invoke(command, request.args, workspaceId, request.options); },
        office: officeActions,
        // Main's own workspace actions, and packages' main-side actions (their main/plugin.ts).
        main: {
          handles: (name) => workspaceActions.handles(name) || appPlugins.handlesAction(name),
          list: async (workspaceId) => [...await workspaceActions.list(workspaceId), ...appPlugins.actionSpecs()],
          run: (name, params, options) => appPlugins.handlesAction(name) ? appPlugins.runAction(name, params, options) : workspaceActions.run(name, params, options),
          packageActions: () => PACKAGE_MAIN_ACTIONS,
          shellOnly: (name) => !!PACKAGE_MAIN_SPECS.find((s) => s.name === name && (s as { shellOnly?: boolean }).shellOnly),
          frontWindow: () => shell.frontWindow(),
        },
        // The shell's ui.* actions (main/actions-ui.ts).
        ui: shell.ui,
        // Where an uninstalled plugin's data step runs.
        workspaces: async () => (await registry.known()).map((w) => w.id),
      });
      if (testMode) (globalThis as { __keyShows?: () => unknown }).__keyShows = () => office()?.shows.list() ?? [];
      // Third-party JS plugins: off unless the developer flag names packages (plugin-runtime/).
      const devFolders = devPluginFolders();
      // One gate for every sandboxed runtime: each takes the `<pluginId>.*` route for its own plugins.
      let wasmManifests: BrowserManifest[] = [];
      let pluginHost: ReturnType<typeof startPluginHost> | undefined;
      // A plugin's first call in a workspace asks the person in the native question sheet (Q13,
      // K9); a destructive, sealed or other confirmation in Key's own sheet over the window.
      const pluginName = (id: string) => wasmManifests.find((m) => m.id === id)?.name ?? (pluginHost?.runtime.manifest(id) as { name?: string } | undefined)?.name ?? id;
      const workspaceName = (id: string) => shell.knownWorkspaces().find((w) => w.id === id)?.name ?? id;
      const confirmSheet = new ConfirmSheet({
        target: () => {
          const contents = shell.frontContents();
          if (!contents || contents.isDestroyed()) return undefined;
          return {
            id: contents.id,
            send: (channel, request) => { if (!contents.isDestroyed()) contents.send(channel, request); },
            isDestroyed: () => contents.isDestroyed(),
            onGone: (listener) => { contents.once("destroyed", listener); return () => contents.removeListener("destroyed", listener); },
          };
        },
        pluginName, workspaceName,
        actionTitle: async (action, workspaceId) => {
          const ws = workspaceId ?? shell.focusedWorkspace() ?? shell.knownWorkspaces()[0]?.id;
          return ws ? (await actionCatalogue.describe(action, ws))?.title : undefined;
        },
      });
      ipcMain.on("plugin-ui:confirm-answer", (event, id: unknown, allowed: unknown) => confirmSheet.answer(event.sender.id, id, allowed));
      app.on("before-quit", () => confirmSheet.dismissAll());
      const runtimeGate = pluginGate(actionCatalogue, {
        window: () => BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0],
        pluginName, workspaceName, confirm: confirmSheet.ask,
      });
      runtimeGate.useDataUpgrades((pluginId, workspaceId) => dataUpgrades.ensure(pluginId, workspaceId));
      // The developer flag's packages: JS ones run in the worker pool, WASM ones in the plugin
      // host once the kernel pinned their digests (K7, plugin-runtime/dev-loader.ts).
      // And the packages the person installed (Settings › Plugins › Install Plugin…), in the
      // sideloaded tier; they stay as the person switched them.
      // Each only while its files are what was installed (the kernel checks the digest it
      // recorded; a changed one stays listed, off, with the reason).
      const installedChecked = kernelClient.available()
        ? await verifiedInstalledFolders(installedPluginFolders(join(app.getPath("userData"), "kernel")), (id) => kernelClient.verifyInstalled(id))
        : { load: [], issues: [] };
      for (const issue of installedChecked.issues) { console.error(`[plugins] ${issue}`); notify("error", "An installed plugin was not loaded.", issue); }
      const installedFolders = installedChecked.load;
      const devLoaded = await Promise.allSettled([...devFolders.map((folder) => loadDevPackage(folder)), ...installedFolders.map((folder) => loadDevPackage(folder, "sideloaded"))]);
      for (const failed of devLoaded) if (failed.status === "rejected") console.error(`[plugins] ${failed.reason instanceof Error ? failed.reason.message : failed.reason}`);
      const devPackages = devLoaded.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
      const devWasm = devPackages.flatMap((p) => (p.kind === "wasm" ? [p.package] : []));
      const pinnedDev = devWasm.length && existsSync(wasmHostExecutable) && kernelClient.available()
        ? await pinDevPackages(devWasm, { digest: hostDigest(wasmHostExecutable), pin: (id, sha256, repin) => kernelClient.invoke("packages.pin", { id, sha256, repin }), repin: devRepinIds() })
        : { load: [], issues: [] };
      // Installed packages are not turned on for the person: their switch is theirs (Q10).
      const installedIds = new Set(devLoaded.flatMap((r, i) => (r.status === "fulfilled" && i >= devFolders.length ? [r.value.kind === "wasm" ? r.value.package.manifest.id : r.value.plugin.manifest.id] : [])));
      for (const issue of pinnedDev.issues) { console.error(`[plugins] ${issue}`); notify("error", "A developer plugin was not loaded.", issue); }
      // Plugins' Services menu entries run for the person through the same gate.
      provideService = servicesProvider({
        run: (action, params) => runtimeGate.reply({ kind: "main" }, action, params),
        reply: (args) => kernelClient.invoke("os.services.reply", args),
      });
      // WASM plugins (crates/key-plugin-host), on the kernel's grants, limits and ledger.
      const wasmHost = new WasmPluginHost({
        executable: wasmHostExecutable, kernel: kernelClient, gate: runtimeGate,
        packages: [wasmPackages], devPackages: pinnedDev.load, socket: process.env.KEY_PLUGIN_HOST_SOCKET,
        log: (pluginId, level, message) => console.log(`[plugin ${pluginId}] ${level}: ${message}`),
        crashed: (pluginId, message, quarantined) => notify("error", quarantined ? `${pluginId} stopped after crashing repeatedly.` : `${pluginId} stopped with an error.`, message),
      });
      wasmHostRef = wasmHost;
      upgradeRuntimes.push(wasmHost);
      if (wasmHost.available()) void wasmHost.start().then(({ plugins, issues }) => {
        wasmManifests = plugins.map((p) => p.manifest as BrowserManifest); for (const issue of issues) console.error(`[plugins] ${issue}`);
        // The developer flag is the person's allowance for the packages it names (Q10).
        for (const { id } of pinnedDev.load) if (!installedIds.has(id)) void kernelClient.enable(id).catch((error) => console.error(`[plugins] ${id} could not be turned on: ${error instanceof Error ? error.message : error}`));
      }).catch((error) => console.error(`[plugins] The WASM plugin host could not start: ${error instanceof Error ? error.message : error}`));
      const isAppSurface = (senderId: number) => shell.ownsAppSurface?.(senderId) ?? true;
      // WASM plugins' kit surfaces (world `ui-plugin`) in Key's own UI, beside JS plugins' ones.
      const wasmSurfaces = new WasmSurfaces(wasmHost);
      const devPlugins = devPackages.flatMap((p) => (p.kind === "jsWorker" ? [p.plugin] : []));
      if (devPlugins.length) {
        const catalogue = actionCatalogue;
        const ledger = kernelClient;
        // Every call from a plugin's worker or webview goes through the kernel's decide.
        const gate = runtimeGate;
        const plugins = devPlugins;
        pluginHost = startPluginHost({
          preloadDir: dirname(join(__dirname, "../preload/index.js")),
          run: (name, params, options) => catalogue.reply(name, params, options),
          destructive: (name) => DESTRUCTIVE_ACTIONS.has(name),
          kernel: gateBridge(gate),
          activated: (id) => void ledger.activate(id).catch(() => undefined),
          window: (contents) => BrowserWindow.fromWebContents(contents),
          log: (pluginId, level, message) => console.log(`[plugin ${pluginId}] ${level}: ${message}`),
          settings: kernelSettingsStore(ledger),
          net: { fetch: (pluginId, request) => wasmHost ? wasmHost.net.fetch(pluginId, request) : Promise.resolve({ ok: false as const, code: "target_unavailable", message: "Key's network service for plugins is not running" }) },
          publish: (pluginId, events) => ledger.events.publish(events, { kind: "plugin", pluginId }),
          wasm: wasmSurfaces,
          isShell: isAppSurface,
        }, plugins);
        connectKernel(pluginHost.runtime, gate, ledger, { enable: plugins.map((p) => p.manifest.id).filter((id) => !installedIds.has(id)) });
        const runtime = pluginHost.runtime;
        upgradeRuntimes.push({ owns: (id) => runtime.manifest(id) !== undefined, upgradeRecord: (id, version, value) => runtime.upgradeRecord(id, version, value) });
        if (testMode) (globalThis as { __keyPlugins?: unknown }).__keyPlugins = pluginHost;
      } else wasmSurfaceIpc(wasmSurfaces, isAppSurface);
      // App settings (app-settings.json), for the shell and the services it starts.
      const appSettings = new AppSettingsStore(join(app.getPath("userData"), "app-settings.json"));
      await appSettings.load();
      // The shell: its services, windows, menus and IPC, on the kernel's (main/shell-main.ts).
      return shellEntry.start({
        bus, appPlugins, themes, kernelClient, schedulerBridge, pluginData, nativePlugins: nativePlugins!, registry, workspaceParent,
        actionCatalogue, officeActions, workspaceActions, notifyCommand, runtimeGate, wasmHost, wasmManifests: () => wasmManifests, pluginHost, appSettings,
      });
    })
    .catch((error) => {
      fatal("Key could not start", error);
      app.quit();
    });
