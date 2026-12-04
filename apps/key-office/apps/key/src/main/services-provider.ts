// `os.services.provide` in main (crates/key-kernel/src/services.rs): the person chose a plugin's
// entry in another app's Services menu; the kernel's helper received it and the kernel checked
// that the plugin is on, granted and declared it. Main runs the plugin's own action with
// `{text}` for the person (caller `main`, decided by the kernel like any call) and hands the
// answer back (`os.services.reply`): for entries that return text, the action's `{text}`
// replaces the selection in the other app.
import type { ActionReply } from "../shared/actions";

export interface ServiceRequest { request: number; pluginId: string; action: string; text: string; returnsText: boolean }

export interface ServicesProviderDeps {
  /** The plugin's action, through the kernel gate as the person (`{kind: "main"}`). */
  run(action: string, params: Record<string, unknown>): Promise<ActionReply>;
  /** The kernel's `os.services.reply`. */
  reply(args: { request: number; text?: string; error?: string }): Promise<unknown>;
}

export function servicesProvider(deps: ServicesProviderDeps) {
  return async (raw: unknown): Promise<void> => {
    const r = (raw ?? {}) as Partial<ServiceRequest>;
    if (typeof r.request !== "number" || typeof r.action !== "string") return;
    let answer: { request: number; text?: string; error?: string };
    try {
      const reply = await deps.run(r.action, { text: typeof r.text === "string" ? r.text : "" });
      if (!reply.ok) answer = { request: r.request, error: reply.error.message };
      else {
        const text = (reply.result as { text?: unknown } | null | undefined)?.text;
        answer = r.returnsText && typeof text === "string" ? { request: r.request, text } : { request: r.request };
      }
    } catch (error) {
      answer = { request: r.request, error: error instanceof Error ? error.message : String(error) };
    }
    await deps.reply(answer).catch(() => undefined);
  };
}
