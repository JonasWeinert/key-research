import { readFile } from "node:fs/promises";
import { extname, join } from "node:path";
import type { createServer } from "node:http";
import type { ActionCatalogueService } from "../../../apps/key-office/apps/key/src/main/actions";
import type { ActionSpec } from "../../../apps/key-office/apps/key/src/shared/actions";
import type { ApiClient } from "../ui/api";
import { ApiCredentials } from "./credentials";
import { ApiEvents } from "./events";
import { ExternalActions } from "./dispatch";
import { ApiHttpHandler } from "./http";
import { OfficeScope } from "./office-scope";
import { LocalApiServer } from "./server";
import { ApiSettings } from "./settings";
import { ApiMcp } from "./mcp";
import { ApiWriteApproval } from "./approval";
import { ApiPairing, type PairingAnswer, type PairingPrompt, type PairingWorkspace } from "./pairing";
import { kernel } from "../../../apps/key-office/apps/key/src/main/kernel/client";
export interface LocalApiRuntimeOptions {
  directory: string;
  catalogue: Pick<ActionCatalogueService, "list" | "reply"> & Partial<Pick<ActionCatalogueService, "describe" | "decide">>;
  workspaceExists(workspaceId: string): Promise<boolean>;
  officeOwner(doc: number): string | undefined;
  officeInfo(doc: number): Promise<{ path?: string | null }>;
  confirm(client: ApiClient, spec: ActionSpec, workspaceId: string, params: Record<string, unknown>): Promise<boolean>;
  createServer?: typeof createServer;
  /** Where a client's write is announced: the event bus in the app (the stream hears it back
   *  as a change); without it, straight to this runtime's stream. */
  publish?(workspaceId: string, name: string, detail?: { caller: string; via?: string }): void;
  /** Where revocations are heard (the bus's `client.revoked` live event in the app); without
   *  it, the kernel's own event. */
  onRevoked?(listener: (id: string) => void): () => void;
  /** Where changes of the action catalogue are heard (a plugin turned on or off, the Office host
   *  restarted); the kept listings for MCP tool calls are dropped then. */
  onCatalogueChange?(listener: () => void): () => void;
  /** Key's version, shown by `GET /v1/info` and the connection file. */
  version?: string;
  /** The registered, visible workspaces (pairing and `GET /v1/session`). */
  workspaces?(): Promise<PairingWorkspace[]>;
  /** A native sheet for pairing requests; without it, `POST /v1/pair` is not offered. */
  ask?(workspaceId: string | undefined, prompt: PairingPrompt): Promise<PairingAnswer | undefined>;
  /** The folder of an add-in's files Key serves at `/addins/<name>/` (Key Cite's Word task pane). */
  addinDirectory?(name: string): string | null;
}

/** The add-ins whose files the API serves, and the types it serves them as. */
export const SERVED_ADDINS = ["word-key-cite"];
const ADDIN_TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".png": "image/png", ".xml": "application/xml; charset=utf-8" };

/** One file of a served add-in, or undefined (unknown add-in, type or file). */
export async function addinFile(directory: ((name: string) => string | null) | undefined, name: string, file: string): Promise<{ type: string; body: Uint8Array } | undefined> {
  const type = ADDIN_TYPES[extname(file).toLowerCase()];
  const dir = SERVED_ADDINS.includes(name) ? directory?.(name) : null;
  if (!type || !dir || file.includes("/") || file.includes("..")) return undefined;
  try {
    return { type, body: await readFile(join(dir, file)) };
  } catch {
    return undefined;
  }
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
    this.credentials = new ApiCredentials(join(options.directory, "clients.json"), undefined, options.onRevoked);
    this.events = new ApiEvents(this.credentials, 256, 64 * 1024, options.workspaceExists);
    this.office = new OfficeScope({ ownerOf: options.officeOwner, info: options.officeInfo });
    const approval = new ApiWriteApproval(options.confirm);
    this.actions = new ExternalActions({
      catalogue: options.catalogue, credentials: this.credentials, workspaceExists: options.workspaceExists, office: this.office,
      confirm: (client, spec, workspaceId, params, signal) => approval.request(client, spec, workspaceId, params, signal),
      changed: (workspaceId, name, detail) => options.publish ? options.publish(workspaceId, name, detail) : this.events.change(workspaceId, name),
      completed: (clientId, workspaceId, action, reply) => this.events.completed(clientId, workspaceId, action, reply),
    });
    this.mcp = new ApiMcp(this.actions);
    const stopRevocations = this.credentials.onRevoked(id => { this.mcp.revoke(id); this.actions.invalidate(); });
    // MCP tool calls keep each client's catalogue until it changes (ExternalActions.listCached).
    const stopChanges = options.onCatalogueChange?.(() => this.actions.invalidate());
    this.stopMcpRevocations = () => { stopRevocations(); stopChanges?.(); };
    const workspaces = options.workspaces ?? (async () => []);
    const pairing = options.ask ? new ApiPairing({ credentials: this.credentials, workspaces, ask: options.ask, enabled: async () => (await kernel().plugins()).plugins.some((p) => p.id === "org.key.cli" && p.state !== "disabled"), addinsEnabled: async () => (await kernel().plugins()).plugins.some((p) => p.id === "org.key.office" && p.state !== "disabled") }) : undefined;
    this.handler = new ApiHttpHandler({
      credentials: this.credentials, actions: this.actions, events: this.events, mcp: (id, workspaceId, request, response) => this.mcp.handle(id, workspaceId, request, response), seen: id => { this.lastSeen.set(id, new Date().toISOString()); },
      version: options.version, pairing, addins: { file: (name, file) => addinFile(options.addinDirectory, name, file) }, session: { workspaces, current: id => this.credentials.current(id), revoke: id => this.credentials.revoke(id) },
    });
    this.server = new LocalApiServer({ file: join(options.directory, "settings.json"), connectionFile: join(options.directory, "connection.json"), version: options.version, handler: this.handler, create: options.createServer, disconnect: () => { this.events.disconnect(); this.mcp.disconnect(); } });
    this.settings = new ApiSettings(this.server, this.credentials, () => {
      const streams = this.events.streams(), ids = new Set([...this.lastSeen.keys(), ...streams.keys()]);
      return Object.fromEntries([...ids].map(id => [id, { lastSeenAt: this.lastSeen.get(id), streams: streams.get(id) ?? 0 }]));
    });
  }
  async start(): Promise<void> { await this.credentials.list(); await this.server.start(); }
  changed(workspaceId: string, name: string, seq?: number): void { this.events.change(workspaceId, name, seq); }
  async stop(): Promise<void> { await this.server.stop(); this.events.stop(); this.mcp.disconnect(); this.stopMcpRevocations(); this.credentials.close(); this.office.reset(); }
}
