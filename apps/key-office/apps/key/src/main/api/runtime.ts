import { join } from "node:path";
import type { createServer } from "node:http";
import type { ActionCatalogueService } from "../actions";
import type { ActionSpec } from "../../shared/actions";
import type { ApiClient } from "../../shared/local-api";
import { ApiCredentials } from "./credentials";
import { ApiEvents } from "./events";
import { ExternalActions } from "./dispatch";
import { ApiHttpHandler } from "./http";
import { OfficeScope } from "./office-scope";
import { LocalApiServer } from "./server";
import { ApiSettings } from "./settings";
import { ApiMcp } from "./mcp";
import { ApiWriteApproval } from "./approval";
export interface LocalApiRuntimeOptions {
  directory: string;
  catalogue: Pick<ActionCatalogueService, "list" | "reply"> & Partial<Pick<ActionCatalogueService, "describe">>;
  workspaceExists(workspaceId: string): Promise<boolean>;
  officeOwner(doc: number): string | undefined;
  officeInfo(doc: number): Promise<{ path?: string | null }>;
  confirm(client: ApiClient, spec: ActionSpec, workspaceId: string, params: Record<string, unknown>): Promise<boolean>;
  createServer?: typeof createServer;
}
/** Composition only: the existing catalogue remains the one action engine. */
export class LocalApiRuntime {
  readonly credentials: ApiCredentials;
  readonly events: ApiEvents;
  readonly office: OfficeScope;
  readonly actions: ExternalActions;
  readonly handler: ApiHttpHandler;
  readonly server: LocalApiServer;
  readonly settings: ApiSettings;
  readonly mcp: ApiMcp;
  private stopMcpRevocations: () => void;
  private lastSeen = new Map<string, string>();
  constructor(options: LocalApiRuntimeOptions) {
    this.credentials = new ApiCredentials(join(options.directory, "clients.json"));
    this.events = new ApiEvents(this.credentials, 256, 64 * 1024, options.workspaceExists);
    this.office = new OfficeScope({ ownerOf: options.officeOwner, info: options.officeInfo });
    const approval = new ApiWriteApproval(options.confirm);
    this.actions = new ExternalActions({
      catalogue: options.catalogue, credentials: this.credentials, workspaceExists: options.workspaceExists, office: this.office,
      confirm: (client, spec, workspaceId, params, signal) => approval.request(client, spec, workspaceId, params, signal),
      changed: (workspaceId, name) => this.events.change(workspaceId, name),
      completed: (clientId, workspaceId, action, reply) => this.events.completed(clientId, workspaceId, action, reply),
    });
    this.mcp = new ApiMcp(this.actions);
    this.stopMcpRevocations = this.credentials.onRevoked(id => this.mcp.revoke(id));
    this.handler = new ApiHttpHandler({ credentials: this.credentials, actions: this.actions, events: this.events, mcp: (id, workspaceId, request, response) => this.mcp.handle(id, workspaceId, request, response), seen: id => { this.lastSeen.set(id, new Date().toISOString()); } });
    this.server = new LocalApiServer({ file: join(options.directory, "settings.json"), handler: this.handler, create: options.createServer, disconnect: () => { this.events.disconnect(); this.mcp.disconnect(); } });
    this.settings = new ApiSettings(this.server, this.credentials, () => {
      const streams = this.events.streams(), ids = new Set([...this.lastSeen.keys(), ...streams.keys()]);
      return Object.fromEntries([...ids].map(id => [id, { lastSeenAt: this.lastSeen.get(id), streams: streams.get(id) ?? 0 }]));
    });
  }
  async start(): Promise<void> { await this.credentials.list(); await this.server.start(); }
  changed(workspaceId: string, name: string): void { this.events.change(workspaceId, name); }
  async stop(): Promise<void> { await this.server.stop(); this.events.stop(); this.mcp.disconnect(); this.stopMcpRevocations(); this.office.reset(); }
}
