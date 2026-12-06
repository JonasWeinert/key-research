// org.key.automations in the main process: the hands of the person's automations. What to run is
// decided in Rust (key-store's automations.rs, through the plugin's host commands); this half
// only carries things there and back:
// - each fact the kernel journals for a workspace goes to `automations_event`;
// - the `tick` job (automations.tick, every minute) asks `automations_due` for the timed ones;
// - `automations.run` asks `automations_run` for one automation's steps now;
// and each call they answer runs through the kernel as `plugin:org.key.automations` (its
// permissions, the audit trail, the journal), with `automations_record` told how it went.
// Turned off, it hears nothing and runs nothing.
import type { MainPlugin, MainPluginContext } from "../../../apps/key-office/apps/key/src/main/app-plugins";
import type { BusEvent } from "../../../apps/key-office/apps/key/src/shared/kernel";

export const ID = "org.key.automations";

export interface AutomationCall { automation: string; action: string; params: Record<string, unknown> }
export interface StepResult { automation: string; action: string; ok: boolean; error?: string }

type Context = Pick<MainPluginContext, "invoke" | "catalogue">;

/** The wall clock's minutes ahead of UTC (cron runs on it). */
export const offsetMinutes = () => -new Date().getTimezoneOffset();

/** Runs calls in order through the kernel, then tells each automation how its steps went. */
export async function runCalls(context: Context, workspaceId: string, calls: AutomationCall[]): Promise<StepResult[]> {
  const results: StepResult[] = [];
  for (const call of calls) {
    try {
      const reply = await context.catalogue.replyAs({ kind: "plugin", pluginId: ID }, call.action, { ...call.params, workspaceId }, { background: true });
      results.push(reply.ok ? { automation: call.automation, action: call.action, ok: true } : { automation: call.automation, action: call.action, ok: false, error: reply.error.message });
    } catch (error) {
      results.push({ automation: call.automation, action: call.action, ok: false, error: error instanceof Error ? error.message : String(error) });
    }
  }
  for (const automation of new Set(results.map((r) => r.automation))) {
    const failed = results.find((r) => r.automation === automation && !r.ok);
    await context.invoke(workspaceId, "automations_record", { automation, error: failed ? `${failed.action}: ${failed.error}` : null }).catch(() => undefined);
  }
  return results;
}

/** One fact for a workspace: the calls it makes, run. */
export async function onFact(context: Context, event: BusEvent): Promise<StepResult[]> {
  if (event.seq === undefined || !event.workspaceId) return [];
  const answer = await context.invoke<{ calls: AutomationCall[] }>(event.workspaceId, "automations_event", { event: { name: event.name, seq: event.seq, payload: event.payload ?? null } });
  return answer.calls.length ? runCalls(context, event.workspaceId, answer.calls) : [];
}

const plugin: MainPlugin = {
  id: ID,
  async activate(context: MainPluginContext) {
    // Facts in one workspace are handled in order; workspaces don't wait on each other.
    const queues = new Map<string, Promise<unknown>>();
    const offFacts = context.events.on((event) => {
      const ws = event.workspaceId!;
      const next = (queues.get(ws) ?? Promise.resolve()).then(() => onFact(context, event)).catch(() => undefined);
      queues.set(ws, next);
      void next.finally(() => queues.get(ws) === next && queues.delete(ws));
    }, (event) => event.seq !== undefined && !!event.workspaceId);
    const workspace = (params: Record<string, unknown>) => String(params.workspaceId ?? "");
    const offActions = context.actions({
      "automations.tick": async (params) => {
        const ws = workspace(params);
        const answer = await context.invoke<{ calls: AutomationCall[] }>(ws, "automations_due", { now: Date.now(), offsetMinutes: offsetMinutes() });
        return { results: await runCalls(context, ws, answer.calls) };
      },
      "automations.run": async (params) => {
        const ws = workspace(params);
        const answer = await context.invoke<{ calls: AutomationCall[] }>(ws, "automations_run", { id: params.id, context: params.context ?? null });
        return { results: await runCalls(context, ws, answer.calls) };
      },
    });
    return {
      async stop() {
        offFacts();
        offActions();
      },
    };
  },
};
export default plugin;
