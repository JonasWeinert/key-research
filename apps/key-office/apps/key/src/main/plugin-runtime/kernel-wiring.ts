// The worker pool on K1's kernel (docs/architecture/kernel-api.md): every call a worker or
// webview makes goes through `KernelGate.reply` as `{kind: "plugin", pluginId}`; the gate
// hands `<pluginId>.*` actions the kernel routes to `plugin` back to the pool; the kernel's
// ledger hears when a worker starts on demand and tells the pool when to unload an idle one.
// Facts a plugin's manifest subscribes to wake it (`events.wake`): its unread batch goes to its
// worker and is acknowledged once its handlers ran (K6). Before-hooks its manifest registers run
// in its worker through the gate's hook runners, beside K8's WASM listeners.
import { ActionRunError, type ActionErrorCode } from "../../shared/actions";
import type { FactBatch } from "../../shared/kernel";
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
  /** The bus's `events.read` / `events.ack` (a ledger without it delivers no facts). */
  invoke?<T>(command: string, args?: Record<string, unknown>): Promise<T>;
}

/** Hands a woken plugin its unread facts in order, acknowledging each batch its worker took. A
 *  batch it failed stays unacknowledged and comes again on the next wake. */
export function eventDrainer(runtime: Pick<PluginRuntime, "deliverEvents">, ledger: Pick<LedgerClient, "invoke">) {
  const draining = new Map<string, { again: boolean; done: Promise<void> }>();
  const drain = (pluginId: string): Promise<void> => {
    const running = draining.get(pluginId);
    if (running) { running.again = true; return running.done; }
    const state = { again: false, done: Promise.resolve() };
    state.done = (async () => {
      const invoke = ledger.invoke;
      if (!invoke) return;
      for (let round = 0; round < 50; round++) {
        state.again = false;
        const batch = await invoke.call(ledger, "events.read", { consumer: pluginId, limit: 100 }) as FactBatch;
        if (!batch.events.length) { if (state.again) continue; return; }
        const events = batch.events.map((e) => ({ seq: e.seq, name: e.name, at: new Date(e.at).toISOString(), ...(e.workspaceId ? { workspaceId: e.workspaceId } : {}), ...(e.data === undefined ? {} : { data: e.data as never }) }));
        const reply = await runtime.deliverEvents(pluginId, events);
        if (!reply.ok) return;
        await invoke.call(ledger, "events.ack", { consumer: pluginId, cursor: batch.cursor });
        if (!batch.more && !state.again) return;
      }
    })().catch((error) => console.error(`[plugins] events for ${pluginId}: ${error instanceof Error ? error.message : error}`)).finally(() => draining.delete(pluginId));
    draining.set(pluginId, state);
    return state.done;
  };
  return drain;
}

/** Wires the runtime to the gate and the ledger; returns what undoes it. */
export function connectKernel(runtime: PluginRuntime, gate: Pick<KernelGate, "useRuntime"> & Partial<Pick<KernelGate, "useHooks">>, ledger: LedgerClient, options: { enable?: string[]; tickMs?: number } = {}): () => void {
  const owns = (pluginId: string) => runtime.manifest(pluginId) !== undefined;
  // The executor for the plugins this pool runs (K8's WASM host serves its own).
  gate.useRuntime(async (pluginId, name, params) => {
    const reply = await runtime.runAction(pluginId, name.startsWith(`${pluginId}.`) ? name.slice(pluginId.length + 1) : name, params);
    if (!reply.ok) throw new ActionRunError({ action: name, code: reply.error.code as ActionErrorCode, message: reply.error.message });
    return reply.result;
  }, owns);
  // K6: before-hooks the manifests register run in the plugins' workers, like WASM listeners'.
  gate.useHooks?.((pluginId, hook, value, budgetMs) => runtime.runHook(pluginId, hook, value, budgetMs), owns);
  // The developer flag is the person's allowance for the packages it names (Q10).
  for (const id of options.enable ?? []) void ledger.enable(id).catch((error) => console.error(`[plugins] ${id} could not be turned on: ${error instanceof Error ? error.message : error}`));
  const drain = eventDrainer(runtime, ledger);
  const stop = ledger.onEvent((name, result) => {
    if (name === "events.wake") {
      const { plugin } = (result ?? {}) as { plugin?: string };
      if (plugin && runtime.manifest(plugin) && !runtime.isTurnedOff(plugin)) void drain(plugin);
      return;
    }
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
