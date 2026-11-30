// The plugin side of the port: `definePlugin` registers a plugin's surfaces (React components
// the shell mounts into its contribution points) and its actions, and gives it the `key` API.
// Every API call is a message on the worker's one port; main stamps the caller and the kernel
// decides (plugins.md §3.3). Hooks and state run here, in the worker.
import { createElement, type ComponentType } from "react";
import type { Json } from "./kit";
import { PROTOCOL_VERSION, type Failure, type FromPlugin, type HostChannel, type ToPlugin } from "./protocol";
import { createSurface, type Surface } from "./reconciler";

export class KeyError extends Error {
  constructor(readonly code: string, message: string) { super(message); this.name = "KeyError"; }
}

/** The API a plugin reaches Key through. */
export interface KeyApi {
  readonly plugin: { readonly id: string; readonly version: string };
  readonly actions: { run<T = unknown>(name: string, params?: Record<string, unknown>): Promise<T> };
  readonly log: { debug(message: string): void; info(message: string): void; warn(message: string): void; error(message: string): void };
  /** Any kernel method by name (`data.get`, `settings.get`, `net.fetch`, …), for the services
   *  that land after the first API (they answer `unknown_method` until then). */
  call<T = unknown>(method: string, params?: Json): Promise<T>;
}

export interface PluginDefinition {
  /** Components the shell mounts by name (a contribution's `ui: {kind: "tree", render}`). */
  surfaces?: Record<string, ComponentType<never>>;
  /** Handlers for the plugin's own actions, by the name after `<pluginId>.`. */
  actions?: Record<string, (params: never, key: KeyApi) => unknown>;
  activate?(key: KeyApi): void | Promise<void>;
}

const failure = (error: unknown): Failure =>
  error instanceof KeyError ? { code: error.code, message: error.message } : { code: "execution_failed", message: error instanceof Error ? error.message : String(error) };

let current: KeyApi | undefined;
/** The running plugin's API (inside surfaces and handlers). */
export function useKey(): KeyApi {
  if (!current) throw new Error("useKey outside a running plugin");
  return current;
}

/** Starts a plugin on a channel (the worker bootstrap's, or a test's). */
export function runPlugin(definition: PluginDefinition, channel: HostChannel): void {
  const pending = new Map<number, { resolve(v: unknown): void; reject(e: unknown): void }>();
  const surfaces = new Map<string, { surface: Surface; render: string }>();
  let seq = 0;
  const post = (message: FromPlugin) => channel.post(message);
  const call = <T,>(method: string, params: Json = null) =>
    new Promise<T>((resolve, reject) => {
      const id = ++seq;
      pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      post({ t: "call", id, method, params });
    });
  const log = (level: "debug" | "info" | "warn" | "error") => (message: string) => post({ t: "log", level, message: String(message) });
  let plugin = { id: "", version: "" };
  const key: KeyApi = Object.freeze({
    get plugin() { return plugin; },
    actions: Object.freeze({ run: <T,>(name: string, params: Record<string, unknown> = {}) => call<T>("actions.run", { name, params: params as Json }) }),
    log: Object.freeze({ debug: log("debug"), info: log("info"), warn: log("warn"), error: log("error") }),
    call,
  });
  current = key;

  const element = (render: string, props: Json) => {
    const component = definition.surfaces?.[render];
    if (!component) throw new Error(`No surface ${render}`);
    return createElement(component as ComponentType<Record<string, unknown>>, (props ?? {}) as Record<string, unknown>);
  };

  const handle = async (message: ToPlugin) => {
    switch (message.t) {
      case "activate":
        plugin = Object.freeze({ ...message.plugin });
        try { await definition.activate?.(key); } catch (error) { post({ t: "log", level: "error", message: `activate: ${failure(error).message}` }); }
        post({ t: "ready", protocol: PROTOCOL_VERSION, surfaces: Object.keys(definition.surfaces ?? {}), actions: Object.keys(definition.actions ?? {}) });
        return;
      case "reply": {
        const waiting = pending.get(message.id);
        if (!waiting) return;
        pending.delete(message.id);
        if (message.ok) waiting.resolve(message.result); else waiting.reject(new KeyError(message.error.code, message.error.message));
        return;
      }
      case "ui.mount": {
        surfaces.get(message.surface)?.surface.unmount();
        const surface = createSurface({
          commit: (patches) => post({ t: "ui.commit", surface: message.surface, patches }),
          error: (error) => post({ t: "ui.error", surface: message.surface, message: failure(error).message }),
        });
        surfaces.set(message.surface, { surface, render: message.render });
        try { surface.render(element(message.render, message.props)); } catch (error) { post({ t: "ui.error", surface: message.surface, message: failure(error).message }); }
        return;
      }
      case "ui.update": {
        const entry = surfaces.get(message.surface);
        if (entry) try { entry.surface.render(element(entry.render, message.props)); } catch (error) { post({ t: "ui.error", surface: message.surface, message: failure(error).message }); }
        return;
      }
      case "ui.unmount":
        surfaces.get(message.surface)?.surface.unmount();
        surfaces.delete(message.surface);
        return;
      case "ui.event": {
        const entry = surfaces.get(message.surface);
        if (!entry) return;
        try {
          const result = entry.surface.dispatch(message.handler, message.args);
          if (result instanceof Promise) result.catch((error) => post({ t: "log", level: "error", message: failure(error).message }));
        } catch (error) { post({ t: "log", level: "error", message: failure(error).message }); }
        return;
      }
      case "action.run": {
        const handler = definition.actions?.[message.name];
        if (!handler) { post({ t: "action.result", id: message.id, ok: false, error: { code: "unknown_action", message: `No action ${message.name}` } }); return; }
        try {
          const result = await handler(message.params as never, key);
          post({ t: "action.result", id: message.id, ok: true, result: (result ?? null) as Json });
        } catch (error) { post({ t: "action.result", id: message.id, ok: false, error: failure(error) }); }
        return;
      }
    }
  };
  channel.listen((message) => void handle(message));
}

/** A plugin's entry point: `export default definePlugin({...})` in its bundle. It runs on the
 *  channel the worker bootstrap left (`keyPluginHost`), the plugin's only way out. */
export function definePlugin(definition: PluginDefinition): PluginDefinition {
  const host = (globalThis as { keyPluginHost?: HostChannel }).keyPluginHost;
  if (host) runPlugin(definition, host);
  return definition;
}
