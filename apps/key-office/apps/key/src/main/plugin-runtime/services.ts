// The kernel services a sandboxed JS plugin reaches beyond actions (plugins.md §3.3 "API"):
// `key.data` (K2's plugin data, as the `plugin.data.*` actions run as the plugin), `key.events`
// (K6's bus: its own facts out; the facts its manifest subscribes to come in through the
// kernel's wake), `key.net.fetch` (the kernel's `net` service) and `key.settings` (the
// kernel's per-plugin settings store). Every call arrives stamped `plugin:<id>` by the port; the
// kernel decides each one, and nothing a plugin sends names another plugin.
import type { Manifest } from "@key/plugin-api";
import { pluginCaller, type KernelBridge, type KernelReply } from "./kernel-bridge";
import { netRequest, type NetReply, type NetRequest } from "./net";

/** A plugin's own data methods and the actions they run (the plugin is the caller, never a
 *  parameter: key-actions `plugin_data`). */
export const DATA_METHODS: Readonly<Record<string, string>> = {
  "data.field.get": "plugin.data.field.get",
  "data.field.list": "plugin.data.field.list",
  "data.field.set": "plugin.data.field.set",
  "data.field.setMany": "plugin.data.field.setMany",
  "data.field.delete": "plugin.data.field.delete",
  "data.record.get": "plugin.data.record.get",
  "data.record.put": "plugin.data.record.put",
  "data.record.putMany": "plugin.data.record.putMany",
  "data.record.delete": "plugin.data.record.delete",
  "data.record.list": "plugin.data.record.list",
  "data.query": "plugin.data.query",
  "data.cache.clear": "plugin.data.cache.clear",
};

/** The most JSON one service call may carry (a write's value has its own 1 MB limit in the store). */
export const MAX_CALL_BYTES = 2 * 1024 * 1024;
/** The most JSON one published fact may carry. */
export const MAX_FACT_BYTES = 64 * 1024;

/** A plugin's settings, kept by the kernel (`plugins.settings.*`). */
export interface PluginSettingsStore {
  get(pluginId: string): Promise<Record<string, unknown>>;
  /** Validates and saves some values (`null` resets one); answers the values after the write. */
  set(pluginId: string, values: Record<string, unknown>): Promise<Record<string, unknown>>;
}

export interface ServiceDeps {
  kernel: KernelBridge;
  manifest(pluginId: string): Manifest | undefined;
  settings?: PluginSettingsStore;
  net?: { fetch(pluginId: string, request: NetRequest): Promise<NetReply> };
  /** Journals the plugin's own facts on the bus, as it (the kernel checks the name). */
  publish?(pluginId: string, events: { name: string; workspaceId?: string; data?: unknown }[]): Promise<unknown>;
}

const refuse = (action: string, code: string, message: string): KernelReply => ({ ok: false, error: { action, code: code as never, message } });
const size = (value: unknown) => { try { return JSON.stringify(value ?? null).length; } catch { return Infinity; } };
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
/** The kernel's and the hosts' coded failures (`quota_exceeded: …`, `invalid_params: …`) as codes. */
function coded(action: string, error: unknown): KernelReply {
  const message = error instanceof Error ? error.message : String(error);
  const match = /^(invalid_params|quota_exceeded|unknown_action|not_found|scope_denied|rate_limited): ([\s\S]*)$/.exec(message);
  return match ? refuse(action, match[1], match[2]) : refuse(action, "execution_failed", message);
}

/** Whether `method` is one of the services here. */
export const isServiceMethod = (method: string) => method in DATA_METHODS || method.startsWith("events.") || method.startsWith("settings.") || method === "net.fetch";

/** One service call from a plugin's port. `undefined`: not a service method. */
export async function serviceCall(deps: ServiceDeps, pluginId: string, method: string, params: unknown): Promise<KernelReply | undefined> {
  if (!isServiceMethod(method)) return undefined;
  const manifest = deps.manifest(pluginId);
  if (!manifest) return refuse(method, "target_unavailable", `No plugin ${pluginId}`);
  if (size(params) > MAX_CALL_BYTES) return refuse(method, "quota_exceeded", `One call carries at most ${MAX_CALL_BYTES} bytes`);

  const action = DATA_METHODS[method];
  if (action) {
    if (!record(params) || typeof params.workspaceId !== "string") return refuse(method, "invalid_params", `${method} takes {workspaceId, …}`);
    const reply = await deps.kernel.reply(pluginCaller(pluginId), action, params, { workspaceId: params.workspaceId });
    if (!reply.ok && reply.error.code === "execution_failed") return coded(action, reply.error.message);
    return reply;
  }

  if (method === "settings.get" || method === "settings.set") {
    const store = deps.settings;
    if (!store) return refuse(method, "target_unavailable", "No settings store");
    try {
      if (method === "settings.get") return { ok: true, result: await store.get(pluginId) };
      const values = record(params) ? params.values : undefined;
      if (!record(values)) return refuse(method, "invalid_params", "settings.set takes {values}");
      return { ok: true, result: await store.set(pluginId, values) };
    } catch (error) {
      return coded(method, error);
    }
  }

  if (method === "events.publish") {
    if (!deps.publish) return refuse(method, "target_unavailable", "The event bus is not running");
    const p = record(params) ? params : {};
    if (typeof p.name !== "string" || !p.name.startsWith(`${pluginId}.`)) return refuse(method, "scope_denied", `A plugin publishes only its own facts (${pluginId}.*)`);
    if (p.workspaceId !== undefined && typeof p.workspaceId !== "string") return refuse(method, "invalid_params", "workspaceId is text");
    if (size(p.data) > MAX_FACT_BYTES) return refuse(method, "quota_exceeded", `A fact carries at most ${MAX_FACT_BYTES} bytes`);
    try {
      await deps.publish(pluginId, [{ name: p.name, ...(typeof p.workspaceId === "string" ? { workspaceId: p.workspaceId } : {}), ...(p.data === undefined ? {} : { data: p.data }) }]);
      return { ok: true, result: null };
    } catch (error) {
      return coded(method, error);
    }
  }
  if (method === "events.subscriptions") return { ok: true, result: manifest.events ?? [] };
  if (method.startsWith("events.")) return refuse(method, "unknown_action", `No method ${method}`);

  // net.fetch
  if (!deps.net) return refuse(method, "target_unavailable", "Key's network service for plugins is not running");
  const request = netRequest(params);
  if (typeof request === "string") return refuse(method, "invalid_params", request);
  const reply = await deps.net.fetch(pluginId, request);
  return reply.ok ? { ok: true, result: reply.result } : refuse(method, reply.code, reply.message);
}

/** The kernel's per-plugin settings store (`plugins.settings.*`). */
export function kernelSettingsStore(kernel: { invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> }): PluginSettingsStore {
  return {
    get: async (id) => (await kernel.invoke<{ values: Record<string, unknown> }>("plugins.settings.get", { id })).values,
    set: async (id, values) => (await kernel.invoke<{ values: Record<string, unknown> }>("plugins.settings.set", { id, values })).values,
  };
}

/** Moves main's old `userData/plugin-settings.json` into the kernel's store, once: the
 *  plugins the kernel knows go in (what the kernel already holds wins); the others stay in the
 *  old file until they are installed. The file is renamed `.migrated` when nothing is left. */
export async function migratePluginSettings(
  kernel: { invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> },
  file: { read(): string | undefined; write(text: string): void; retire(): void },
): Promise<{ imported: string[]; pending: string[]; dropped: string[] } | undefined> {
  const text = file.read();
  if (text === undefined) return undefined;
  let old: Record<string, unknown>;
  try { old = JSON.parse(text); } catch { return undefined; }
  if (!record(old)) return undefined;
  const result = await kernel.invoke<{ imported: string[]; pending: string[]; dropped: string[] }>("plugins.settings.import", { settings: old });
  if (!result.pending.length) file.retire();
  else file.write(JSON.stringify(Object.fromEntries(result.pending.map((id) => [id, old[id]])), null, 2));
  return result;
}
