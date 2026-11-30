// Which plugins run, as the shell sees it (docs/architecture/plugins.md §2.2, §10). The kernel
// owns plugin lifecycle (K1, `crates/key-kernel`): it loads the first-party manifests, starts and
// stops plugins and undoes a stopped plugin's registrations. Until K1's lifecycle reaches the
// renderer, this module is the typed stand-in for its two actions, `kernel.plugins.list` and
// `kernel.plugins.setEnabled`: it keeps the switches in this window's storage and applies them
// in the renderer, where a switched-off plugin's contributions leave every point at once
// (registry.ts filters by `isPluginEnabled`). Swapping the stub for the kernel's actions changes
// nothing for its callers: Settings › Plugins and the contribution points.
import { pluginManifests, type PluginManifest } from "./plugin-manifests";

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
/** Only app plugins have switches until K1's lifecycle can stop core plugins (K7). */
export const SWITCHABLE_LAYERS: readonly string[] = ["app"];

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
function store(next: Set<string>) {
  disabled = next;
  revision++;
  try { localStorage.setItem(STORAGE, JSON.stringify([...next].sort())); } catch { /* private mode: this window only */ }
  listeners.forEach((listener) => listener());
}

const manifest = (id: string) => pluginManifests.find((m) => m.id === id);
const canDisable = (m: PluginManifest | undefined) => !!m && SWITCHABLE_LAYERS.includes(m.layer);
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

const nameOf = (id: string) => manifest(id)?.name ?? id;
function stateOf(m: PluginManifest): PluginState {
  const enabled = isPluginEnabled(m.id);
  const off = dependenciesOf(m.id).filter((d) => !isPluginEnabled(d));
  return { id: m.id, enabled, canDisable: canDisable(m), ...(off.length ? { blocked: `Needs ${off.map(nameOf).join(" and ")}, which ${off.length > 1 ? "are" : "is"} off.` } : {}) };
}

/** The renderer's stand-in for the kernel's plugin actions; K1 replaces its body, not its type. */
export const kernelPlugins = {
  async list(): Promise<KernelPluginActions["kernel.plugins.list"][1]> {
    return pluginManifests.map(stateOf);
  },
  async setEnabled({ pluginId, enabled }: KernelPluginActions["kernel.plugins.setEnabled"][0]): Promise<KernelPluginActions["kernel.plugins.setEnabled"][1]> {
    const m = manifest(pluginId);
    if (!m) throw new Error(`No plugin "${pluginId}" is installed.`);
    if (!canDisable(m)) throw new Error(`${m.name} is part of Key and cannot be switched off.`);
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
