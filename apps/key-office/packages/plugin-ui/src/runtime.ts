// The plugin side of the port: `definePlugin` registers a plugin's surfaces (React components
// the shell mounts into its contribution points) and its actions, and gives it the `key` API.
// Every API call is a message on the worker's one port; main stamps the caller and the kernel
// decides (plugins.md §3.3). Hooks and state run here, in the worker.
import { createContext, createElement, useContext, type ComponentType } from "react";
import type { Json } from "./kit";
import { PROTOCOL_VERSION, type Failure, type FromPlugin, type HookAnswer, type HostChannel, type PluginEvent, type ToPlugin } from "./protocol";
import { createSurface, type Surface } from "./reconciler";

export class KeyError extends Error {
  constructor(readonly code: string, message: string) { super(message); this.name = "KeyError"; }
}

/** An item a plugin field or record is about. */
export interface ItemRef { kind: string; id: string }
/** A stored plugin value with its revision (`expectedRevision` makes a write optimistic). */
export interface Stored<T = Json> { data: T; revision: number; version?: number; item?: ItemRef | null; id?: string; collection?: string }
export interface Page<T = Json> { records: Stored<T>[]; cursor?: string | null }

/** The plugin's own data in a workspace (K2): fields on items and records in collections its
 *  manifest's `data` section declares, checked against their schemas, within its quota. */
export interface KeyData {
  field: {
    get<T = Json>(workspaceId: string, item: ItemRef, field: string): Promise<Stored<T> | null>;
    list(workspaceId: string, item: ItemRef): Promise<Stored[]>;
    set(workspaceId: string, item: ItemRef, field: string, data: Json, options?: { expectedRevision?: number; undoable?: boolean }): Promise<number>;
    delete(workspaceId: string, item: ItemRef, field: string, options?: { expectedRevision?: number; undoable?: boolean }): Promise<boolean>;
  };
  record: {
    get<T = Json>(workspaceId: string, collection: string, id: string): Promise<Stored<T> | null>;
    put(workspaceId: string, collection: string, data: Json, options?: { id?: string; item?: ItemRef | null; expectedRevision?: number; undoable?: boolean }): Promise<{ id: string; revision: number }>;
    delete(workspaceId: string, collection: string, id: string, options?: { expectedRevision?: number }): Promise<boolean>;
    list<T = Json>(workspaceId: string, collection: string, options?: { itemId?: string; limit?: number; cursor?: string }): Promise<Page<T>>;
  };
  query<T = Json>(workspaceId: string, index: string, equals: Json[], options?: { collection?: string | null; limit?: number; cursor?: string }): Promise<Page<T>>;
  clearCache(workspaceId: string, collection?: string): Promise<number>;
}

/** A response from `key.net.fetch`. `body` is base64; `text()` and `json()` decode it. */
export interface NetResponse {
  status: number;
  headers: { name: string; value: string }[];
  body: string;
  text(): string;
  json<T = unknown>(): T;
}

/** The API a plugin reaches Key through. */
export interface KeyApi {
  readonly plugin: { readonly id: string; readonly version: string };
  readonly actions: { run<T = unknown>(name: string, params?: Record<string, unknown>): Promise<T> };
  readonly log: { debug(message: string): void; info(message: string): void; warn(message: string): void; error(message: string): void };
  readonly data: KeyData;
  /** K6's bus: the facts the manifest's `events` filters subscribe to arrive at `on` handlers;
   *  `publish` journals the plugin's own facts (`<pluginId>.<name>`). */
  readonly events: {
    on(name: string, handler: (event: PluginEvent) => unknown): () => void;
    publish(name: string, data?: Json, workspaceId?: string): Promise<void>;
  };
  /** HTTPS to the hosts the manifest's `network` permission lists, and HTTP to the loopback ports its
   *  `localService` permission lists; decided by the kernel per hop. */
  readonly net: { fetch(url: string, init?: { method?: string; headers?: Record<string, string>; body?: string | Uint8Array | null }): Promise<NetResponse> };
  /** The plugin's own settings (its `contributes.settings` pages). */
  readonly settings: { get<T = Record<string, Json>>(): Promise<T>; set(values: Record<string, Json | null>): Promise<Record<string, Json>> };
  /** Any kernel method by name, for services newer than this package. */
  call<T = unknown>(method: string, params?: Json): Promise<T>;
}

export interface PluginDefinition {
  /** Components the shell mounts by name (a contribution's `ui: {kind: "tree", render}`). */
  surfaces?: Record<string, ComponentType<never>>;
  /** Handlers for the plugin's own actions, by the name after `<pluginId>.`. */
  actions?: Record<string, (params: never, key: KeyApi) => unknown>;
  /** Handlers for subscribed facts, by name (`*` takes every fact); `key.events.on` adds more. */
  events?: Record<string, (event: PluginEvent, key: KeyApi) => unknown>;
  /** Before-hooks the manifest's `hooks` registers (K6), by hook id. A handler gets the
   *  operation's value and returns `hook.next(value)`, `hook.answer(value)` or
   *  `hook.veto(reason)`; returning nothing goes on with the value unchanged, any other value
   *  goes on with that value. A throw is the listener's error (a fail-closed hook vetoes). */
  hooks?: Record<string, (value: Json, key: KeyApi) => unknown>;
  /** The plugin's own data upgrade (its manifest's `data.version` past 1; plugins.md §2.8): a
   *  value as stored at `version`, returned at `version + 1`. Key runs it once per step on
   *  each old value ahead of the plugin's own reads and checks the answer against the schema. */
  upgrade?(version: number, value: Json, key: KeyApi): Json | Promise<Json>;
  activate?(key: KeyApi): void | Promise<void>;
}

const ANSWER = Symbol("hook answer");
type Answered = HookAnswer & { [ANSWER]: true };
/** A hook handler's answers. */
export const hook = Object.freeze({
  next: (value: Json): HookAnswer => ({ kind: "next", value, [ANSWER]: true }) as Answered,
  answer: (value: Json): HookAnswer => ({ kind: "answer", value, [ANSWER]: true }) as Answered,
  veto: (reason: string): HookAnswer => ({ kind: "veto", reason: String(reason), [ANSWER]: true }) as Answered,
});
/** What a hook handler returned, as the answer that crosses the port. */
function hookAnswer(returned: unknown, value: Json): HookAnswer {
  if (returned === undefined) return { kind: "next", value };
  if (returned && typeof returned === "object" && (returned as Answered)[ANSWER]) {
    const a = returned as Answered;
    return a.kind === "veto" ? { kind: "veto", reason: a.reason } : { kind: a.kind, value: a.value };
  }
  return { kind: "next", value: returned as Json };
}

const SurfaceContext = createContext<((value: Json, done: boolean) => void) | null>(null);
/** For a column type's editor (and any surface the shell reads a value from): commits a value;
 *  `done` closes the editor. */
export function useCommitValue(): (value: Json, done?: boolean) => void {
  const commit = useContext(SurfaceContext);
  return (value, done = true) => { if (commit) commit(value, done); };
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
export function toBase64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + (i + 1 < bytes.length ? B64[(n >> 6) & 63] : "=") + (i + 2 < bytes.length ? B64[n & 63] : "=");
  }
  return out;
}
export function fromBase64(text: string): Uint8Array {
  const clean = text.replace(/[^A-Za-z0-9+/]/g, "");
  const bytes: number[] = [];
  for (let i = 0; i < clean.length; i += 4) {
    const c = [0, 1, 2, 3].map((k) => (i + k < clean.length ? B64.indexOf(clean[i + k]) : -1));
    const n = (c[0] << 18) | (c[1] << 12) | ((c[2] < 0 ? 0 : c[2]) << 6) | (c[3] < 0 ? 0 : c[3]);
    bytes.push((n >> 16) & 255);
    if (c[2] >= 0) bytes.push((n >> 8) & 255);
    if (c[3] >= 0) bytes.push(n & 255);
  }
  return Uint8Array.from(bytes);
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
  const listeners = new Map<string, Set<(event: PluginEvent) => unknown>>();
  const opts = (o: object | undefined) => Object.fromEntries(Object.entries(o ?? {}).filter(([, v]) => v !== undefined)) as Record<string, Json>;
  const ref = (item: ItemRef): Json => ({ kind: item.kind, id: item.id });
  const data = Object.freeze({
    field: Object.freeze({
      get: (workspaceId: string, item: ItemRef, field: string) => call("data.field.get", { workspaceId, item: ref(item), field }),
      list: (workspaceId: string, item: ItemRef) => call("data.field.list", { workspaceId, item: ref(item) }),
      set: (workspaceId: string, item: ItemRef, field: string, value: Json, o?: object) => call<number>("data.field.set", { workspaceId, item: ref(item), field, data: value, ...opts(o) }),
      delete: (workspaceId: string, item: ItemRef, field: string, o?: object) => call<boolean>("data.field.delete", { workspaceId, item: ref(item), field, ...opts(o) }),
    }),
    record: Object.freeze({
      get: (workspaceId: string, collection: string, id: string) => call("data.record.get", { workspaceId, collection, id }),
      put: (workspaceId: string, collection: string, value: Json, o: { id?: string; item?: ItemRef | null; expectedRevision?: number; undoable?: boolean } = {}) =>
        call<{ id: string; revision: number }>("data.record.put", { workspaceId, collection, data: value, ...opts({ ...o, item: o.item ? ref(o.item) : o.item }) }),
      delete: (workspaceId: string, collection: string, id: string, o?: object) => call<boolean>("data.record.delete", { workspaceId, collection, id, ...opts(o) }),
      list: (workspaceId: string, collection: string, o?: object) => call("data.record.list", { workspaceId, collection, ...opts(o) }),
    }),
    query: (workspaceId: string, index: string, equals: Json[], o?: object) => call("data.query", { workspaceId, index, equals, ...opts(o) }),
    clearCache: (workspaceId: string, collection?: string) => call<number>("data.cache.clear", { workspaceId, ...opts({ collection }) }),
  }) as unknown as KeyData;
  const decoder = new TextDecoder();
  const key: KeyApi = Object.freeze({
    get plugin() { return plugin; },
    actions: Object.freeze({ run: <T,>(name: string, params: Record<string, unknown> = {}) => call<T>("actions.run", { name, params: params as Json }) }),
    log: Object.freeze({ debug: log("debug"), info: log("info"), warn: log("warn"), error: log("error") }),
    data,
    events: Object.freeze({
      on(name: string, handler: (event: PluginEvent) => unknown) {
        const set = listeners.get(name) ?? new Set();
        set.add(handler);
        listeners.set(name, set);
        return () => { set.delete(handler); };
      },
      publish: async (name: string, value?: Json, workspaceId?: string) => {
        await call("events.publish", { name: name.startsWith(`${plugin.id}.`) ? name : `${plugin.id}.${name}`, ...opts({ data: value, workspaceId }) });
      },
    }),
    net: Object.freeze({
      fetch: async (url: string, init: { method?: string; headers?: Record<string, string>; body?: string | Uint8Array | null } = {}) => {
        const body = init.body == null ? null : toBase64(typeof init.body === "string" ? new TextEncoder().encode(init.body) : init.body);
        const r = await call<{ status: number; headers: { name: string; value: string }[]; body: string }>("net.fetch", { url, method: init.method ?? "GET", headers: { ...(init.headers ?? {}) }, body });
        return Object.freeze({ ...r, text: () => decoder.decode(fromBase64(r.body)), json: <T,>() => JSON.parse(decoder.decode(fromBase64(r.body))) as T });
      },
    }),
    settings: Object.freeze({
      get: <T,>() => call<T>("settings.get"),
      set: (values: Record<string, Json | null>) => call<Record<string, Json>>("settings.set", { values }),
    }),
    call,
  });
  for (const [name, handler] of Object.entries(definition.events ?? {})) key.events.on(name, (event) => handler(event, key));
  const deliver = async (events: PluginEvent[]) => {
    for (const event of events) {
      for (const handler of [...(listeners.get(event.name) ?? []), ...(listeners.get("*") ?? [])]) await handler(event);
    }
  };
  current = key;

  const element = (render: string, props: Json) => {
    const component = definition.surfaces?.[render];
    if (!component) throw new Error(`No surface ${render}`);
    return createElement(component as ComponentType<Record<string, unknown>>, (props ?? {}) as Record<string, unknown>);
  };
  const inSurface = (surface: string, render: string, props: Json) =>
    createElement(SurfaceContext.Provider, { value: (value: Json, done: boolean) => post({ t: "ui.value", surface, value, done }) }, element(render, props));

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
        try { surface.render(inSurface(message.surface, message.render, message.props)); } catch (error) { post({ t: "ui.error", surface: message.surface, message: failure(error).message }); }
        return;
      }
      case "ui.update": {
        const entry = surfaces.get(message.surface);
        if (entry) try { entry.surface.render(inSurface(message.surface, entry.render, message.props)); } catch (error) { post({ t: "ui.error", surface: message.surface, message: failure(error).message }); }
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
      case "events":
        try {
          await deliver(message.events);
          post({ t: "action.result", id: message.id, ok: true, result: null });
        } catch (error) { post({ t: "action.result", id: message.id, ok: false, error: failure(error) }); }
        return;
      case "hook": {
        // A hook the plugin has no handler for passes the value on unchanged.
        const handler = definition.hooks?.[message.hook];
        try {
          const answer = handler ? hookAnswer(await handler(message.value, key), message.value) : { kind: "next" as const, value: message.value };
          post({ t: "action.result", id: message.id, ok: true, result: answer as Json });
        } catch (error) { post({ t: "action.result", id: message.id, ok: false, error: failure(error) }); }
        return;
      }
      case "upgrade": {
        if (!definition.upgrade) { post({ t: "action.result", id: message.id, ok: false, error: { code: "unknown_action", message: "This plugin has no upgrade function" } }); return; }
        try {
          const value = await definition.upgrade(message.version, message.value, key);
          post({ t: "action.result", id: message.id, ok: true, result: (value ?? null) as Json });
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
