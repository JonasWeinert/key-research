import type { ActionCatalogue, ActionReply, ActionSpec } from "../../../apps/key-office/apps/key/src/shared/actions";
import type { ApiClient } from "../ui/api";
import type { UiWindow } from "../../../apps/key-office/apps/key/src/shared/actions-ui";
import { callerText, type CallChannel, type Caller, DocumentFacts, KernelDecision, SpecFacts, WindowFacts } from "../../../apps/key-office/apps/key/src/shared/kernel";
import type { ActionCatalogueService } from "../../../apps/key-office/apps/key/src/main/actions";
import { kernel as processKernel, type KernelClient } from "../../../apps/key-office/apps/key/src/main/kernel/client";
import type { ApiCredentials } from "./credentials";
import { externalSpec } from "./approval";
import { rejectRequest } from "./request";
export interface OfficeAccess {
  /** What main knows about the Office document a call names, for the kernel's decision. */
  facts(workspaceId: string, params: Record<string, unknown>): Promise<DocumentFacts | undefined>;
  completed?(workspaceId: string, name: string, params: Record<string, unknown>, result: unknown): void;
}
export interface ExternalActionDependencies {
  catalogue: Pick<ActionCatalogueService, "list" | "reply"> & Partial<Pick<ActionCatalogueService, "describe" | "decide">>;
  /** The kernel's clients (ApiCredentials, `kernelOwned`): the kernel holds their grants and
   *  main attaches none. Any other source (an in-process test double) attaches its grant. */
  credentials: Pick<ApiCredentials, "current"> & { kernelOwned?: boolean };
  workspaceExists?(workspaceId: string): Promise<boolean>;
  /** Asks the person (or, `by: "owner"`, whoever runs the caller) to approve one call. */
  confirm?(client: ApiClient, spec: ActionSpec, workspaceId: string, params: Record<string, unknown>, signal?: AbortSignal, by?: "key" | "owner"): Promise<boolean>;
  /** A write ran: announced on the bus (`action.changed`) with who made it and how it arrived. */
  changed?(workspaceId: string, name: string, detail?: { caller: string; via?: CallChannel }): void;
  office?: OfficeAccess;
  completed?(clientId: string, workspaceId: string, action: string, reply: ActionReply): void;
  /** The caller a client is: an API client by default; agent sessions say so. */
  caller?(client: ApiClient): Caller;
  kernel?: () => KernelClient;
  /** How calls arrive when the caller does not say (`run`'s `via`), for the audit trail. */
  via?: CallChannel;
}
const record = (params: unknown): params is Record<string, unknown> => !!params && typeof params === "object" && !Array.isArray(params);
const windowFacts = (window: UiWindow): WindowFacts => ({ windowId: window.windowId, workspaceId: window.workspaceId, viewWorkspaceIds: window.tabs.flatMap(tab => tab.views.map(view => view.workspaceId ?? null)) });
const specFacts = (spec: ActionSpec): SpecFacts => ({ name: spec.name, mutates: spec.mutates, destructive: !!spec.destructive, target: spec.target });
/** A thin client of the kernel (docs/architecture/kernel-api.md): this class authenticates the
 *  token's client, stamps it as the caller, gathers what the kernel cannot see (the named
 *  window, an Office document) and executes only what the kernel approves. Grants, the
 *  confirmation policy and file confinement are the kernel's alone. */
export class ExternalActions {
  constructor(private readonly deps: ExternalActionDependencies) {}
  private kernel(): KernelClient { return (this.deps.kernel ?? processKernel)(); }
  private caller(client: ApiClient): Caller { return this.deps.caller?.(client) ?? (client.kind === "cli" ? { kind: "cli", clientId: client.id } : { kind: "api", clientId: client.id }); }
  /** The grant main attaches: none for the kernel's own clients. */
  private grant(client: ApiClient) { return this.deps.credentials.kernelOwned ? undefined : client.grant; }
  /** Authentication: a named, registered workspace and a live client. */
  private async client(id: string, workspaceId: string): Promise<ApiClient> {
    if (typeof workspaceId !== "string" || !workspaceId.trim() || workspaceId === "all") return rejectRequest(400, "invalid_request", "Name one workspaceId in the request query");
    if (this.deps.workspaceExists && !await this.deps.workspaceExists(workspaceId)) return rejectRequest(403, "scope_denied", "Workspace is not registered");
    const client = await this.deps.credentials.current(id);
    if (!client) return rejectRequest(401, "unauthorized", "API client has been revoked");
    return client;
  }
  /** The kernel's answer on the workspace grant. */
  private async granted(client: ApiClient, workspaceId: string, call?: { action: string; via?: CallChannel }): Promise<ApiClient> {
    const verdict = await this.kernel().scopeWorkspace(this.caller(client), workspaceId, this.grant(client), call).catch(error => ({ verdict: "refuse" as const, status: 503, code: "kernel_unavailable", message: error instanceof Error ? error.message : String(error) }));
    if (verdict.verdict === "refuse") return rejectRequest(verdict.status, verdict.code, verdict.message);
    return client;
  }
  async list(clientId: string, workspaceId: string): Promise<ActionCatalogue> {
    await this.granted(await this.client(clientId, workspaceId), workspaceId);
    const catalogue = await this.deps.catalogue.list(workspaceId);
    const client = await this.client(clientId, workspaceId);
    // Discovery shows the actions the kernel lets this caller run (plugins.md §8).
    const visible = new Map((await this.kernel().visible(this.caller(client), catalogue.actions.map(specFacts), this.grant(client))).map(entry => [entry.name, entry.mutates]));
    return { ...catalogue, actions: catalogue.actions.filter(spec => visible.has(spec.name)).map(spec => visible.get(spec.name) === spec.mutates ? spec : { ...spec, mutates: !!visible.get(spec.name) }) };
  }
  /** What `list` answered each client in each workspace, for MCP tool calls: a `tools/call`
   *  without a `workspaceId` asks whether its action takes one, and listing the whole catalogue
   *  for every call was most of its cost. An entry holds while the client's grant is the same;
   *  `invalidate` drops them all when the catalogue changes (a plugin turned on or off, the
   *  Office host restarted). */
  private listed = new Map<string, { grant: string; catalogue: Promise<ActionCatalogue> }>();
  async listCached(clientId: string, workspaceId: string): Promise<ActionCatalogue> {
    const client = await this.client(clientId, workspaceId);
    const key = `${clientId}\0${workspaceId}`, grant = JSON.stringify([client.kind ?? null, client.grant ?? null]);
    let entry = this.listed.get(key);
    if (!entry || entry.grant !== grant) {
      const fresh = { grant, catalogue: this.list(clientId, workspaceId) };
      this.listed.set(key, entry = fresh);
      // A failed listing is not kept: the next call asks again.
      fresh.catalogue.catch(() => { if (this.listed.get(key) === fresh) this.listed.delete(key); });
    }
    return entry.catalogue;
  }
  /** The catalogue changed: every client's next tool call lists it again. */
  invalidate(): void { this.listed.clear(); }
  /** The window a ui./os. call names, as the shell reports it now. */
  private async window(name: string, params: Record<string, unknown>): Promise<UiWindow | undefined> {
    if (!(name.startsWith("ui.") || name.startsWith("os.")) || params.windowId === undefined) return undefined;
    const reply = await this.deps.catalogue.reply("ui.context", {});
    if (!reply.ok) return rejectRequest(503, "target_unavailable", "Cannot resolve the UI window owner");
    // Closed/malformed targets reach B1's validator/router for its original error.
    return (reply.result as { windows: UiWindow[] }).windows.find(window => window.windowId === params.windowId);
  }
  private async decide(client: ApiClient, workspaceId: string, name: string, params: Record<string, unknown>, spec: ActionSpec | undefined, confirmed: boolean, via?: CallChannel): Promise<KernelDecision> {
    const window = await this.window(name, params);
    let document: DocumentFacts | undefined;
    if (spec?.target === "office") {
      if (!this.deps.office) return rejectRequest(403, "scope_denied", "Office access requires a configured confinement adapter");
      document = await this.deps.office.facts(workspaceId, params);
    }
    const extra = {
      ...(this.grant(client) ? { grant: this.grant(client) } : {}), workspaceId, confirmed, ...(spec ? { spec: specFacts(spec) } : {}),
      ...(via ?? this.deps.via ? { via: via ?? this.deps.via } : {}),
      facts: { ...(window ? { window: windowFacts(window) } : {}), ...(document ? { document } : {}) },
    };
    const decision: KernelDecision = this.deps.catalogue.decide
      ? await this.deps.catalogue.decide(this.caller(client), name, params, extra)
      : await this.kernel().decide({ caller: this.caller(client), action: name, params, ...extra }).catch(error => rejectRequest(503, "kernel_unavailable", error instanceof Error ? error.message : String(error)));
    if (decision.verdict === "refuse") return rejectRequest(decision.status, decision.code, decision.message);
    return decision;
  }
  /** Windows in a ui.* result the caller may see; a window that moved out of the grant refuses. */
  private async scopeResult(client: ApiClient, workspaceId: string, name: string, params: unknown, reply: ActionReply): Promise<ActionReply> {
    if (!reply.ok || !name.startsWith("ui.") || !record(reply.result)) return reply;
    const result = reply.result;
    if (Array.isArray(result.windows)) {
      const windows = result.windows as UiWindow[];
      const allowed = await this.kernel().scopeWindows(this.caller(client), windows.map(windowFacts), this.grant(client));
      if (result.renderer && record(params) && params.windowId !== undefined) {
        const owner = windows.find(window => window.windowId === params.windowId);
        if (!owner || owner.workspaceId !== workspaceId || !allowed.has(owner.windowId)) return rejectRequest(403, "scope_denied", "Window ownership changed while reading renderer context");
      }
      return { ok: true, result: { ...result, windows: windows.filter(window => allowed.has(window.windowId)) } };
    }
    if (typeof result.windowId === "number" && Array.isArray(result.tabs)) {
      const allowed = await this.kernel().scopeWindows(this.caller(client), [windowFacts(result as unknown as UiWindow)], this.grant(client));
      if (!allowed.has(result.windowId)) return rejectRequest(403, "scope_denied", "Window ownership changed while the action ran");
    }
    return reply;
  }
  async run(clientId: string, workspaceId: string, name: string, input: unknown, signal?: AbortSignal, via?: CallChannel): Promise<ActionReply> {
    const checkCancellation = () => { if (signal?.aborted) return rejectRequest(409, "request_cancelled", "The client disconnected before action dispatch"); };
    checkCancellation();
    const params = record(input) ? structuredClone(input) : input;
    await this.granted(await this.client(clientId, workspaceId), workspaceId, { action: name, via: via ?? this.deps.via });
    const described = this.deps.catalogue.describe
      ? await this.deps.catalogue.describe(name, workspaceId)
      : (await this.list(clientId, workspaceId)).actions.find(spec => spec.name === name);
    const spec = described && externalSpec(described);
    let client = await this.client(clientId, workspaceId);
    // Malformed parameter objects go through the original action adapter for its error.
    if (!record(params)) return this.deps.catalogue.reply(name, params as Record<string, unknown>);
    let decision = await this.decide(client, workspaceId, name, params, spec, false, via);
    checkCancellation();
    if (decision.verdict === "confirm") {
      const shown = spec ?? { name: decision.action, title: decision.action, description: "", kinds: [], mutates: decision.mutates, params: {}, result: {}, contexts: [], target: "desktop" } as ActionSpec;
      if (!this.deps.confirm || !await this.deps.confirm(client, shown, workspaceId, params, signal, decision.by)) return rejectRequest(403, "confirmation_required", "The person using Key did not approve this action");
      // The grant and the window are checked again after waiting for the person.
      client = await this.client(clientId, workspaceId);
      decision = await this.decide(client, workspaceId, name, params, spec, true, via);
    }
    // No await between the final live credential check and starting B1 invocation.
    client = await this.client(clientId, workspaceId);
    checkCancellation();
    const reply = await this.deps.catalogue.reply(decision.action, decision.params as Record<string, unknown>, undefined, decision);
    client = await this.client(clientId, workspaceId);
    if (reply.ok && decision.action.startsWith("ui.")) {
      const window = await this.window(decision.action, params);
      if (window && (window.workspaceId !== workspaceId || !(await this.kernel().scopeWindows(this.caller(client), [windowFacts(window)], this.grant(client))).has(window.windowId))) return rejectRequest(403, "scope_denied", "Window is outside this client's workspace grant");
      client = await this.client(clientId, workspaceId);
    }
    const scoped = await this.scopeResult(client, workspaceId, decision.action, params, reply);
    if (scoped.ok && spec?.target === "office") this.deps.office?.completed?.(workspaceId, decision.action, params, scoped.result);
    if (scoped.ok && (spec?.mutates || decision.mutates)) this.deps.changed?.(workspaceId, "action-changed", { caller: callerText(this.caller(client)), ...(via ?? this.deps.via ? { via: via ?? this.deps.via } : {}) });
    this.deps.completed?.(clientId, workspaceId, decision.action, scoped);
    return scoped;
  }
}
