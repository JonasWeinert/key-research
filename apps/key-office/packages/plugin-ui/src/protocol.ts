// The port protocol between a sandboxed plugin worker and Key's main process (plugins.md §3.3).
// A worker has one MessagePort; main's router stamps every call with the caller
// `plugin:<id>` and the kernel decides. Main relays UI patches to the window that mounted the
// surface and that window's events back. Everything crossing is structured-clone JSON.
import type { Json, Node } from "./kit";

export const PROTOCOL_VERSION = 1;

/** A step into a tree: a child index, or a slot name and an index in it. */
export type Step = number | [slot: string, index: number];
export type Path = Step[];

export type Patch =
  /** The whole tree (the first commit, or a new root component). */
  | { op: "root"; node: Node | null }
  | { op: "replace"; path: Path; node: Node }
  | { op: "props"; path: Path; set: Record<string, Json>; unset: string[] }
  | { op: "children"; path: Path; children: Node[] }
  | { op: "slot"; path: Path; name: string; nodes: Node[] | null };

export interface Failure { code: string; message: string }

/** Worker → main. */
export type FromPlugin =
  | { t: "ready"; protocol: number; surfaces: string[]; actions: string[] }
  | { t: "call"; id: number; method: string; params: Json }
  | { t: "log"; level: "debug" | "info" | "warn" | "error"; message: string }
  | { t: "ui.commit"; surface: string; patches: Patch[] }
  | { t: "ui.error"; surface: string; message: string }
  /** A surface's value for the shell (a column type's editor committing its cell; `done`
   *  closes the editor). */
  | { t: "ui.value"; surface: string; value: Json; done: boolean }
  /** Answers `action.run`, `events`, `hook` and `upgrade` (same ids). */
  | { t: "action.result"; id: number; ok: true; result: Json } | { t: "action.result"; id: number; ok: false; error: Failure };

/** Main → worker. */
export type ToPlugin =
  | { t: "activate"; plugin: { id: string; version: string } }
  | { t: "reply"; id: number; ok: true; result: Json } | { t: "reply"; id: number; ok: false; error: Failure }
  | { t: "ui.mount"; surface: string; render: string; props: Json }
  | { t: "ui.update"; surface: string; props: Json }
  | { t: "ui.unmount"; surface: string }
  | { t: "ui.event"; surface: string; handler: string; args: Json[] }
  | { t: "action.run"; id: number; name: string; params: Json }
  /** Facts the plugin's manifest subscribes to (K6), in journal order; answered with
   *  `action.result` once its handlers ran (main then acknowledges them to the kernel). */
  | { t: "events"; id: number; events: PluginEvent[] }
  /** A before-hook the manifest's `hooks` registers (K6): the operation's value; answered with
   *  `action.result` carrying a `HookAnswer`. */
  | { t: "hook"; id: number; hook: string; value: Json }
  /** One step of the plugin's own data upgrade (plugins.md §2.8): `value` as stored at
   *  `version`; answered with `action.result` carrying it at `version + 1`. */
  | { t: "upgrade"; id: number; version: number; value: Json };

/** What a hook handler answered: go on with this (possibly rewritten) value, answer instead of
 *  the operation, or stop it with the reason the person sees. */
export type HookAnswer = { kind: "next"; value: Json } | { kind: "answer"; value: Json } | { kind: "veto"; reason: string };

/** One fact delivered to a plugin. */
export interface PluginEvent { seq: number; name: string; workspaceId?: string; data?: Json; at?: string }

/** What the worker bootstrap hands the plugin: its one channel, frozen. */
export interface HostChannel {
  post(message: FromPlugin): void;
  listen(handler: (message: ToPlugin) => void): void;
}
