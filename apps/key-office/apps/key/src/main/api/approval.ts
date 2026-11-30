import type { ActionSpec } from "../../shared/actions";
import type { ApiClient } from "../../shared/local-api";
/** Current Office facts understate two effects: exporting a copy and discarding recovery. */
export function externalSpec(spec: ActionSpec): ActionSpec {
  return spec.name === "document.exportFor" || spec.name === "document.close" ? { ...spec, mutates: true } : spec;
}
/** Bound and serialize native confirmation prompts. The dispatcher rechecks grants afterward. */
export class ApiWriteApproval {
  private queued = 0;
  private tail: Promise<unknown> = Promise.resolve();
  constructor(private readonly show: (client: ApiClient, spec: ActionSpec, workspaceId: string) => Promise<boolean>) {}
  request(client: ApiClient, spec: ActionSpec, workspaceId: string): Promise<boolean> {
    if (this.queued >= 8) return Promise.resolve(false);
    this.queued++;
    const task = this.tail.then(() => this.show(structuredClone(client), structuredClone(spec), workspaceId));
    this.tail = task.catch(() => false);
    return task.catch(() => false).finally(() => { this.queued--; });
  }
}
