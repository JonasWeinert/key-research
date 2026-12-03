// The kernel side of a sandboxed plugin's port. Every call a worker or webview makes reaches
// the kernel here as the caller `plugin:<id>`, stamped by main (never by the plugin), and the
// kernel decides (plugins.md §2.4, §2.7, trust-boundary table).
//
// K1 builds the kernel authority (`crates/key-kernel`). Until it lands, `InterimKernel` makes
// the same decisions from the manifest's declared permissions and routes to B1's catalogue.
// Wiring K1 means one class: `KernelBridge.reply` becomes `gate.reply` (same arguments), and
// `gate.useRuntime(runtime.runAction)` takes over the `<pluginId>.*` route; nothing else changes.
import type { ActionReply, ActionErrorCode } from "../../shared/actions";

/** B1's reply, plus the authority's refusals (B2's REST codes; K1's shared/kernel.ts types
 *  them for every caller when it lands). */
export type KernelErrorCode = ActionErrorCode | "scope_denied" | "confirmation_required"
  /** A plugin service refused for size or rate (plugin data past its ceiling, `net.fetch`). */
  | "quota_exceeded" | "rate_limited" | "timed_out";
export type KernelReply = Extract<ActionReply, { ok: true }> | { ok: false; error: { action: string; code: KernelErrorCode; message: string } };
import type { Manifest, Permission } from "@key/plugin-api";

/** A plugin caller, as K1's kernel types it (`plugin:<id>` is only its audit-log text). */
export interface PluginCaller { kind: "plugin"; pluginId: string }
export const pluginCaller = (pluginId: string): PluginCaller => ({ kind: "plugin", pluginId });
export const callerText = (caller: PluginCaller) => `plugin:${caller.pluginId}`;

export interface CallOptions {
  /** The person's gesture started it (a click in the plugin's UI). */
  gesture?: boolean;
  workspaceId?: string;
}

/** K1's `KernelGate.reply` (main/kernel/gate.ts): decide, run on the decision's route, report. */
export interface KernelBridge {
  reply(caller: PluginCaller, action: string, params: Record<string, unknown>, options: CallOptions): Promise<KernelReply>;
}

/** What the interim kernel needs from main. */
export interface InterimKernelDeps {
  /** The plugin's manifest (its declared, and so granted, permissions). Third-party plugins
   *  run only in developer mode until the install sheet grants them (K7, phase 3). */
  manifest(pluginId: string): Manifest | undefined;
  /** B1's catalogue, as main's ActionCatalogueService.reply. */
  run(name: string, params: Record<string, unknown>, options: { gesture?: boolean }): Promise<ActionReply>;
  /** Whether an action is destructive (the register's fact). */
  destructive(name: string): boolean;
  /** A sandboxed plugin's own action, run in its worker. */
  pluginAction(pluginId: string, name: string, params: unknown): Promise<KernelReply>;
  /** Plugin ids with a running runtime (to route `<id>.*` names to their owner). */
  pluginIds(): string[];
}

const refuse = (action: string, code: KernelErrorCode, message: string): KernelReply => ({ ok: false, error: { action, code, message } });
export const patternMatches = (pattern: string, name: string) => (pattern.endsWith(".*") ? name.startsWith(pattern.slice(0, -1)) : pattern === name);

/** Whether a plugin may call an action: its own namespace always, others by `actions` grant. */
export function actionGranted(manifest: Manifest, name: string): boolean {
  if (name.startsWith(`${manifest.id}.`)) return true;
  return (manifest.permissions ?? []).some(({ permission, optional }) => !optional && permission.kind === "actions" && (permission as Extract<Permission, { kind: "actions" }>).patterns.some((p) => patternMatches(p, name)));
}

export class InterimKernel implements KernelBridge {
  constructor(private readonly deps: InterimKernelDeps) {}

  async reply(caller: PluginCaller, name: string, args: Record<string, unknown>, { gesture }: CallOptions): Promise<KernelReply> {
    const manifest = this.deps.manifest(caller.pluginId);
    if (!manifest) return refuse(name, "unknown_action", `${callerText(caller)} is not a running plugin`);
    if (!actionGranted(manifest, name)) return refuse(name, "scope_denied", `${callerText(caller)} has no grant for ${name}`);
    // No confirmation sheet for plugin callers yet: destructive calls are refused (tracker).
    if (this.deps.destructive(name)) return refuse(name, "confirmation_required", `${name} needs the person's confirmation`);
    // K1 answers `route: "plugin"` for these and hands them to `gate.useRuntime`.
    const owner = this.deps.pluginIds().find((id) => name.startsWith(`${id}.`));
    if (owner) return this.deps.pluginAction(owner, name.slice(owner.length + 1), args);
    return this.deps.run(name, args, gesture ? { gesture: true } : {});
  }
}
