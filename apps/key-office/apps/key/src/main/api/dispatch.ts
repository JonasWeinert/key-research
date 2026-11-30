import type { ActionCatalogue, ActionReply, ActionSpec } from "../../shared/actions";
import { SEALED_OS_SERVICES, actionPatternMatches, opensExternalUrl, osService, type ApiClient } from "../../shared/local-api";
import type { UiWindow } from "../../shared/actions-ui";
import type { ActionCatalogueService } from "../actions";
import type { ApiCredentials } from "./credentials";
import { externalSpec } from "./approval";
import { rejectRequest } from "./request";
import { confinePath } from "./office-scope";
import { resolveActionCall } from "../actions";
export interface OfficeAccess {
  authorize(client: ApiClient, workspaceId: string, spec: ActionSpec, params: Record<string, unknown>): Promise<void>;
  completed?(workspaceId: string, name: string, params: Record<string, unknown>, result: unknown): void;
}
export interface ExternalActionDependencies {
  catalogue: Pick<ActionCatalogueService, "list" | "reply"> & Partial<Pick<ActionCatalogueService, "describe">>;
  credentials: Pick<ApiCredentials, "current">;
  workspaceExists?(workspaceId: string): Promise<boolean>;
  confirm?(client: ApiClient, spec: ActionSpec, workspaceId: string, params: Record<string, unknown>, signal?: AbortSignal): Promise<boolean>;
  changed?(workspaceId: string, name: string): void;
  office?: OfficeAccess;
  completed?(clientId: string, workspaceId: string, action: string, reply: ActionReply): void;
}
export const workspaceAllowed = (client: ApiClient, id: string) => client.grant.workspaceIds === null || client.grant.workspaceIds.includes(id);
/** Why the client's grant refuses an action, or undefined when it allows it. */
export function grantRefusal(client: ApiClient, spec: Pick<ActionSpec, "name" | "mutates">): string | undefined {
  const { grant } = client;
  if (grant.actionNames !== null && !grant.actionNames.some(pattern => actionPatternMatches(pattern, spec.name))) return "Action is outside this client's grant";
  if (grant.readOnly && spec.mutates) return "This API client is read-only";
  const service = osService(spec.name);
  if (service && !grant.os.includes(service)) return `This action needs the os [${service}] permission`;
  if (opensExternalUrl(spec.name) && !grant.openExternalUrl) return "This action needs the openExternalUrl permission";
}
/** A call Key asks the person about: a destructive write without pre-approval, or any use of a
 *  sealed OS service (file dialogs, drag-out), which no grant pre-approves. */
export function needsConfirmation(client: ApiClient, spec: Pick<ActionSpec, "name" | "destructive">): boolean {
  const service = osService(spec.name);
  return !!service && SEALED_OS_SERVICES.includes(service) || !!spec.destructive && !client.grant.preapprovedDestructive;
}
const record = (params: unknown): params is Record<string, unknown> => !!params && typeof params === "object" && !Array.isArray(params);
/** Authorization and window plumbing around B1; action schemas and execution stay in B1.
 *  TODO(plugins.md M2, M11): once main stamps every call with its caller and the kernel
 *  authority checks grants before routing, these checks move there and this class only maps
 *  a token to its `client:<id>` caller. */
export class ExternalActions {
  constructor(private readonly deps: ExternalActionDependencies) {}
  private async client(id: string, workspaceId: string): Promise<ApiClient> {
    if (typeof workspaceId !== "string" || !workspaceId.trim() || workspaceId === "all") return rejectRequest(400, "invalid_request", "Name one workspaceId in the request query");
    if (this.deps.workspaceExists && !await this.deps.workspaceExists(workspaceId)) return rejectRequest(403, "scope_denied", "Workspace is not registered");
    const client = await this.deps.credentials.current(id);
    if (!client) return rejectRequest(401, "unauthorized", "API client has been revoked");
    if (!workspaceAllowed(client, workspaceId)) return rejectRequest(403, "scope_denied", "Workspace is outside this client's grant");
    return client;
  }
  async list(clientId: string, workspaceId: string): Promise<ActionCatalogue> {
    await this.client(clientId, workspaceId);
    const catalogue = await this.deps.catalogue.list(workspaceId);
    const client = await this.client(clientId, workspaceId);
    // Discovery shows the actions visible to the caller's grants (plugins.md §8).
    return { ...catalogue, actions: catalogue.actions.map(externalSpec).filter(spec => grantRefusal(client, spec) === undefined) };
  }
  private windowAllowed(client: ApiClient, window: UiWindow): boolean {
    return workspaceAllowed(client, window.workspaceId) && window.tabs.every(tab => tab.views.every(view => client.grant.workspaceIds === null || view.workspaceId !== null && workspaceAllowed(client, view.workspaceId)));
  }
  private async authorize(client: ApiClient, workspaceId: string, spec: ActionSpec, params: Record<string, unknown>): Promise<void> {
    const refusal = grantRefusal(client, spec);
    if (refusal) return rejectRequest(403, "scope_denied", refusal);
    if (typeof params.workspaceId === "string" && params.workspaceId !== workspaceId) return rejectRequest(403, "scope_denied", "Action workspace differs from the request workspace");
    if ((spec.name.startsWith("ui.") || spec.name.startsWith("os.")) && params.windowId !== undefined) {
      const reply = await this.deps.catalogue.reply("ui.context", {});
      if (!reply.ok) return rejectRequest(503, "target_unavailable", "Cannot resolve the UI window owner");
      const window = (reply.result as { windows: UiWindow[] }).windows.find(window => window.windowId === params.windowId);
      // Closed/malformed targets reach B1's validator/router for its original error.
      if (window && (window.workspaceId !== workspaceId || !this.windowAllowed(client, window))) return rejectRequest(403, "scope_denied", "Window is outside this client's workspace grant");
    }
    // Files handed to the OS (open, open with, reveal) stay inside the grant's folders.
    if (spec.name.startsWith("os.file.") && typeof params.path === "string") await confinePath(params.path, client.grant.fileRoots);
    if (spec.target === "office") {
      if (!this.deps.office) return rejectRequest(403, "scope_denied", "Office access requires a configured confinement adapter");
      await this.deps.office.authorize(client, workspaceId, spec, params);
    }
  }
  private scopeResult(client: ApiClient, workspaceId: string, name: string, params: unknown, reply: ActionReply): ActionReply {
    if (!reply.ok || !name.startsWith("ui.") || !record(reply.result)) return reply;
    const result = reply.result;
    if (Array.isArray(result.windows)) {
      const windows = result.windows as UiWindow[];
      if (result.renderer && record(params) && params.windowId !== undefined) {
        const owner = windows.find(window => window.windowId === params.windowId);
        if (!owner || owner.workspaceId !== workspaceId || !this.windowAllowed(client, owner)) return rejectRequest(403, "scope_denied", "Window ownership changed while reading renderer context");
      }
      return { ok: true, result: { ...result, windows: windows.filter(window => this.windowAllowed(client, window)) } };
    }
    if (typeof result.windowId === "number" && !this.windowAllowed(client, result as unknown as UiWindow)) return rejectRequest(403, "scope_denied", "Window ownership changed while the action ran");
    return reply;
  }
  async run(clientId: string, workspaceId: string, name: string, input: unknown, signal?: AbortSignal): Promise<ActionReply> {
    const checkCancellation = () => { if (signal?.aborted) return rejectRequest(409, "request_cancelled", "The client disconnected before action dispatch"); };
    checkCancellation();
    // A deprecated alias runs (and is authorized) as its current action, with mapped parameters.
    if (record(input)) ({ name, params: input } = resolveActionCall(name, input));
    const params = record(input) ? structuredClone(input) : input;
    await this.client(clientId, workspaceId);
    const described = this.deps.catalogue.describe
      ? await this.deps.catalogue.describe(name, workspaceId)
      : (await this.list(clientId, workspaceId)).actions.find(spec => spec.name === name);
    const spec = described && externalSpec(described);
    let client = await this.client(clientId, workspaceId);
    // Unknown names and malformed parameter objects go through the original action adapter.
    if (spec && record(params)) {
      await this.authorize(client, workspaceId, spec, params);
      checkCancellation();
      if (needsConfirmation(client, spec)) {
        if (!this.deps.confirm || !await this.deps.confirm(client, spec, workspaceId, params, signal)) return rejectRequest(403, "confirmation_required", "The person using Key did not approve this action");
      }
      client = await this.client(clientId, workspaceId);
      await this.authorize(client, workspaceId, spec, params);
      // No await between the final live credential check and starting B1 invocation.
      client = await this.client(clientId, workspaceId);
    }
    checkCancellation();
    const reply = await this.deps.catalogue.reply(name, params as Record<string, unknown>);
    client = await this.client(clientId, workspaceId);
    if (reply.ok && spec?.name.startsWith("ui.") && record(params)) {
      await this.authorize(client, workspaceId, spec, params);
      client = await this.client(clientId, workspaceId);
    }
    const scoped = this.scopeResult(client, workspaceId, name, params, reply);
    if (scoped.ok && spec?.target === "office" && record(params)) this.deps.office?.completed?.(workspaceId, name, params, scoped.result);
    if (scoped.ok && spec?.mutates) this.deps.changed?.(workspaceId, "action-changed");
    this.deps.completed?.(clientId, workspaceId, name, scoped);
    return scoped;
  }
}
