// The worker pool on K1's kernel (docs/architecture/kernel-api.md): every call a worker or
// webview makes goes through `KernelGate.reply` as `{kind: "plugin", pluginId}`; the gate
// hands `<pluginId>.*` actions the kernel routes to `plugin` back to the pool; the kernel's
// ledger hears when a worker starts on demand and tells the pool when to unload an idle one.
import { ActionRunError, type ActionErrorCode } from "../../shared/actions";
import type { KernelGate } from "../kernel/gate";
import type { KernelBridge } from "./kernel-bridge";
import type { PluginRuntime } from "./runtime";

/** The gate as the runtime's kernel bridge. */
export const gateBridge = (gate: Pick<KernelGate, "reply">): KernelBridge => ({
  reply: (caller, action, params, options) => gate.reply(caller, action, params, options),
});

export interface LedgerClient {
  enable(id: string): Promise<unknown>;
  activate(id: string): Promise<void>;
  activity(): Promise<unknown>;
  onEvent(listener: (name: string, result?: unknown) => void): () => void;
}

/** Wires the runtime to the gate and the ledger; returns what undoes it. */
export function connectKernel(runtime: PluginRuntime, gate: Pick<KernelGate, "useRuntime">, ledger: LedgerClient, options: { enable?: string[]; tickMs?: number } = {}): () => void {
  // The executor for the plugins this pool runs (K8's WASM host serves its own).
  gate.useRuntime(async (pluginId, name, params) => {
    const reply = await runtime.runAction(pluginId, name.startsWith(`${pluginId}.`) ? name.slice(pluginId.length + 1) : name, params);
    if (!reply.ok) throw new ActionRunError({ action: name, code: reply.error.code as ActionErrorCode, message: reply.error.message });
    return reply.result;
  }, (pluginId) => runtime.manifest(pluginId) !== undefined);
  // The developer flag is the person's allowance for the packages it names (Q10).
  for (const id of options.enable ?? []) void ledger.enable(id).catch((error) => console.error(`[plugins] ${id} could not be turned on: ${error instanceof Error ? error.message : error}`));
  const stop = ledger.onEvent((name, result) => {
    if (name !== "plugin.stateChanged") return;
    const { id, state } = (result ?? {}) as { id?: string; state?: string };
    if (!id || !runtime.manifest(id)) return;
    if (state === "idle") runtime.idle(id);
    else if (state === "disabled") runtime.turnedOff(id);
    else if (state === "enabled" && runtime.isTurnedOff(id)) runtime.restart(id);
  });
  // Asking for the ledger's activity ticks its idle unload while workers run.
  const timer = setInterval(() => { if (runtime.runningIds().length) void ledger.activity().catch(() => undefined); }, options.tickMs ?? 30_000);
  timer.unref?.();
  return () => { stop(); clearInterval(timer); };
}
