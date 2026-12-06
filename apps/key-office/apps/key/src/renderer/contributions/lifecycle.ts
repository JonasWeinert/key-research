// Which plugins run, as the shell sees it (docs/architecture/plugins.md §2.2, §10). The kernel
// owns plugin lifecycle (K1, `crates/key-kernel`): it loads the first-party manifests, starts and
// stops plugins, keeps the choice and undoes a stopped plugin's registrations. The renderer asks
// it through main (`key:kernel-plugins`, `key:kernel-plugin-set`, main/kernel/ipc.ts) and
// applies the answer here, where a switched-off plugin's contributions leave every point at once
// (registry.ts filters by `isPluginEnabled`). A window without the kernel (a specimen, a test)
// keeps the switches in its own storage, so the same two actions work everywhere.
import type { PluginInfo } from "../../shared/kernel";
import { packagedPlugins, pluginManifests, type PluginManifest } from "./plugin-manifests";

/** The kernel's plugin-lifecycle actions, as the renderer calls them. */
export interface KernelPluginActions {
  "kernel.plugins.list": [Record<string, never>, PluginState[]];
  "kernel.plugins.setEnabled": [{ pluginId: string; enabled: boolean }, SetEnabledResult];
}
export interface PluginState {
  id: string;
  enabled: boolean;
  /** Kernel and shell always run; core and app plugins can be switched off. */
  canDisable: boolean;
  /** Why it cannot be switched on or off right now, in a sentence (a dependency is off). */
  blocked?: string;
}
export interface SetEnabledResult {
  pluginId: string;
  enabled: boolean;
  /** Plugins switched with it: those needing it (when turned off) or it needs (when turned on). */
  alsoChanged: string[];
}

const STORAGE = "key.plugins.disabled";
/** App plugins have switches. A core plugin has one once it is a package (plugins/<id>/), whose
 *  move made its views, actions and seams hide while it is off (org.key.media first); the core
 *  areas not moved yet stay on. */
export const SWITCHABLE_LAYERS: readonly string[] = ["app", "user"];
export const isSwitchable = (m: Pick<PluginManifest, "id" | "layer"> | undefined) =>
  !!m && (SWITCHABLE_LAYERS.includes(m.layer) || (m.layer === "core" && packagedPlugins.has(m.id)));

function readDisabled(): Set<string> {
  try {
    const value = JSON.parse(localStorage.getItem(STORAGE) ?? "[]");
    return new Set(Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : []);
  } catch {
    return new Set();
  }
}
let disabled = readDisabled();
let revision = 0;
const listeners = new Set<() => void>();
function store(next: Set<string>, keep = true) {
  disabled = next;
  revision++;
  if (keep) try { localStorage.setItem(STORAGE, JSON.stringify([...next].sort())); } catch { /* private mode: this window only */ }
  listeners.forEach((listener) => listener());
}

/** The kernel through main, when this window has it. */
interface KernelBridge {
  kernelPlugins(): Promise<{ plugins: PluginInfo[] }>;
  setKernelPlugin(id: string, on: boolean): Promise<{ enabled?: string[]; disabled?: string[] }>;
}
const kernel = (): KernelBridge | undefined => {
  const key = (globalThis as { key?: Partial<KernelBridge> }).key;
  return typeof key?.kernelPlugins === "function" && typeof key.setKernelPlugin === "function" ? (key as KernelBridge) : undefined;
};
/** Takes the kernel's word for what is off. */
/** Whether this window has heard the kernel's word yet (a window without the kernel has its own). */
let known = !kernel();
/** Installed (third-party) plugins the kernel knows, which the shell has no manifest copy of:
 *  Settings › Plugins lists them beside Key's own. An uninstalled one leaves with the kernel's word. */
let installed: PluginManifest[] = [];
export const installedPlugins = (): readonly PluginManifest[] => installed;
/** Why Key will not load a plugin, by id: an installed package that changed on disk since it was
 *  installed (M2, the kernel's `blocked`). */
let changed = new Map<string, string>();
export const pluginLoadRefusal = (id: string): string | undefined => changed.get(id);
async function syncFromKernel(bridge: KernelBridge) {
  const { plugins } = await bridge.kernelPlugins();
  known = true;
  changed = new Map(plugins.flatMap((p) => (p.blocked ? [[p.id, p.blocked] as [string, string]] : [])));
  installed = plugins
    .filter((p) => p.layer === "user" && !pluginManifests.some((m) => m.id === p.id))
    .map((p) => ({ id: p.id, name: p.name, version: p.version, layer: "user", publisher: { id: "", name: p.publisher ?? "" }, description: p.description ?? "" }) as PluginManifest);
  store(new Set(plugins.filter((p) => p.state === "disabled").map((p) => p.id)), false);
}
// At start, the kernel's choices replace this window's (a choice made in another window too).
// A plugin started, stopped or was switched in another window: the kernel says so.
{
  const bridge = kernel();
  if (bridge) {
    void syncFromKernel(bridge).catch(() => {});
    (globalThis as { key?: { on?(event: string, callback: () => void): () => void } }).key?.on?.("plugin-state-changed", () => void syncFromKernel(bridge).catch(() => {}));
  }
}

const manifest = (id: string) => pluginManifests.find((m) => m.id === id) ?? installed.find((m) => m.id === id);
const canDisable = (m: PluginManifest | undefined) => isSwitchable(m);
/** The plugins that declare a dependency on `id`. */
export const dependentsOf = (id: string) => pluginManifests.filter((m) => Object.hasOwn(m.dependencies ?? {}, id)).map((m) => m.id);
/** The plugins `id` declares it needs. */
export const dependenciesOf = (id: string) => Object.keys(manifest(id)?.dependencies ?? {});

/** Whether a plugin's contributions show. Unknown owners (tests, a plugin with no manifest yet) do. */
export const isPluginEnabled = (id: string) => !disabled.has(id);
export const subscribePlugins = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
export const pluginsRevision = () => revision;
/** Whether what is off is the kernel's word yet, or this window's last guess (a new window's
 *  first moments): a view that must not show a turned-off plugin's content waits for it. */
export const pluginStatesKnown = () => known;

const nameOf = (id: string) => manifest(id)?.name ?? id;
function stateOf(m: PluginManifest): PluginState {
  const enabled = isPluginEnabled(m.id);
  const off = dependenciesOf(m.id).filter((d) => !isPluginEnabled(d));
  const refused = changed.get(m.id);
  return { id: m.id, enabled, canDisable: canDisable(m), ...(refused ? { blocked: refused } : off.length ? { blocked: `Needs ${off.map(nameOf).join(" and ")}, which ${off.length > 1 ? "are" : "is"} off.` } : {}) };
}

/** The kernel's plugin actions, as the renderer calls them (in a window without the kernel, kept here). */
export const kernelPlugins = {
  async list(): Promise<KernelPluginActions["kernel.plugins.list"][1]> {
    const bridge = kernel();
    if (bridge) await syncFromKernel(bridge);
    return pluginManifests.map(stateOf);
  },
  async setEnabled({ pluginId, enabled }: KernelPluginActions["kernel.plugins.setEnabled"][0]): Promise<KernelPluginActions["kernel.plugins.setEnabled"][1]> {
    const m = manifest(pluginId);
    if (!m) throw new Error(`No plugin "${pluginId}" is installed.`);
    if (!canDisable(m)) throw new Error(`${m.name} is part of Key and cannot be switched off.`);
    const bridge = kernel();
    if (bridge) {
      // The kernel decides, switching what depends on it too, and remembers the choice.
      const answer = await bridge.setKernelPlugin(pluginId, enabled);
      await syncFromKernel(bridge);
      return { pluginId, enabled, alsoChanged: (answer.enabled ?? answer.disabled ?? []).filter((id) => id !== pluginId) };
    }
    const next = new Set(disabled);
    const alsoChanged: string[] = [];
    // Turning a plugin off turns off what needs it; turning it on turns on what it needs.
    const walk = (id: string, seen = new Set<string>()) => {
      if (seen.has(id)) return;
      seen.add(id);
      if (enabled) next.delete(id);
      else next.add(id);
      if (id !== pluginId) alsoChanged.push(id);
      for (const other of enabled ? dependenciesOf(id) : dependentsOf(id)) if (canDisable(manifest(other))) walk(other, seen);
    };
    walk(pluginId);
    store(next);
    return { pluginId, enabled, alsoChanged };
  },
};

/** Test hook: every plugin on again. */
export const resetPluginsForTest = () => store(new Set());
