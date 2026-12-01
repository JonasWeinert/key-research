import type { ActionSpec } from "../../../apps/key-office/apps/key/src/shared/actions";
import type { ApiClient } from "../ui/api";
/** Current Office facts understate two effects: exporting a copy and discarding recovery. */
export function externalSpec(spec: ActionSpec): ActionSpec {
  return spec.name === "office.document.exportFor" || spec.name === "office.document.close" ? { ...spec, mutates: true } : spec;
}
/** Bound and serialize native confirmation prompts. The dispatcher rechecks grants afterward. */
export class ApiWriteApproval {
  private queued = 0;
  private tail: Promise<unknown> = Promise.resolve();
  constructor(private readonly show: (client: ApiClient, spec: ActionSpec, workspaceId: string, params: Record<string, unknown>) => Promise<boolean>) {}
  request(client: ApiClient, spec: ActionSpec, workspaceId: string, params: Record<string, unknown> = {}, signal?: AbortSignal): Promise<boolean> {
    if (signal?.aborted || this.queued >= 8) return Promise.resolve(false);
    this.queued++;
    const task = this.tail.then(() => signal?.aborted ? false : this.show(structuredClone(client), structuredClone(spec), workspaceId, structuredClone(params)));
    this.tail = task.catch(() => false);
    return task.catch(() => false).finally(() => { this.queued--; });
  }
}

/** Concrete action details for the native prompt, without displaying credentials. */
export function approvalDetails(params: Record<string, unknown>): string {
  const text = JSON.stringify(params, (key, value) => /password|token|secret|authorization/i.test(key) ? "[redacted]" : value, 2);
  return text.length > 4000 ? `${text.slice(0, 4000)}\n… (remaining parameters omitted)` : text;
}
