// org.key.api's `org.key.api.sessions` seam (shared/api-sessions.ts): short-lived callers for
// processes another plugin runs (an agent session). Each caller has a grant for one workspace
// and a token that exists only in memory; its MCP endpoint is a private loopback listener that
// runs while any session is open, independently of the user's Local API setting.
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { createServer, type Server } from "node:http";
import { realpath, stat } from "node:fs/promises";
import { isAbsolute } from "node:path";
import type { ActionSpec } from "../../shared/actions";
import type { ApiActions, ApiSession, ApiSessionOptions, ApiSessions } from "../../shared/api-sessions";
import { SEALED_OS_SERVICES, osService, type ApiClient, type ApiGrant, type ApiSessionInfo } from "../../shared/local-api";
import { ExternalActions, type ExternalActionDependencies } from "./dispatch";
import { ApiHttpHandler } from "./http";
import { ApiMcp } from "./mcp";

/** A session caller may use Key's actions in its one workspace. Destructive calls ask the
 *  session's owner; dialogs and drag-out ask in Key; links and other OS services are off. The
 *  folder the user chose, and nothing else, is its file grant (Office and `os.file.*`). */
export const sessionGrant = (workspaceId: string, folder: string | null = null): ApiGrant => ({
  readOnly: false, workspaceIds: [workspaceId], actionNames: null, preapprovedDestructive: false,
  os: folder ? ["dialogs", "dragOut", "openWith"] : ["dialogs", "dragOut"], openExternalUrl: false, fileRoots: folder ? [folder] : [],
});

/** The chosen folder, canonical; anything but an existing absolute directory grants no files. */
async function grantedFolder(folder: string | null | undefined): Promise<string | null> {
  if (!folder || !isAbsolute(folder)) return null;
  try {
    const canonical = await realpath(folder);
    return (await stat(canonical)).isDirectory() && canonical !== "/" ? canonical : null;
  } catch { return null; }
}

interface Entry { client: ApiClient; digest: Buffer; options: ApiSessionOptions; mcp: ApiMcp }
const digest = (token: string) => createHash("sha256").update(token).digest();

export interface ApiSessionDependencies extends Omit<ExternalActionDependencies, "credentials" | "confirm"> {
  /** Key's own sheet, for the sealed OS services. */
  confirmInKey(client: ApiClient, spec: ActionSpec, workspaceId: string, params: Record<string, unknown>): Promise<boolean>;
  createServer?: typeof createServer;
}

export class ApiSessionHost implements ApiSessions {
  private readonly sessions = new Map<string, Entry>();
  private readonly actions: ExternalActions;
  private readonly handler: ApiHttpHandler;
  private server?: Promise<{ server: Server; port: number }>;
  constructor(private readonly deps: ApiSessionDependencies) {
    this.actions = new ExternalActions({
      ...deps,
      credentials: { current: async (id) => structuredClone(this.sessions.get(id)?.client) },
      confirm: (client, spec, workspaceId, params, signal) => {
        const service = osService(spec.name);
        if (service && SEALED_OS_SERVICES.includes(service)) return deps.confirmInKey(client, spec, workspaceId, params);
        const entry = this.sessions.get(client.id);
        return entry ? entry.options.confirm(spec, params, signal).catch(() => false) : Promise.resolve(false);
      },
    });
    this.handler = new ApiHttpHandler({
      credentials: {
        authenticate: async (token) => {
          if (!/^key_[A-Za-z0-9_-]{43}$/.test(token)) return undefined;
          const presented = digest(token);
          for (const entry of this.sessions.values()) if (timingSafeEqual(entry.digest, presented)) return structuredClone(entry.client);
          return undefined;
        },
      },
      // Only MCP is served; REST discovery and calls go through the same narrowed actions.
      actions: { list: (id, workspaceId) => this.scoped(id).list(id, workspaceId), run: (id, workspaceId, name, input, signal) => this.scoped(id).run(id, workspaceId, name, input, signal) },
      mcp: (id, workspaceId, request, response) => this.entry(id).mcp.handle(id, workspaceId, request, response),
    });
  }

  private entry(id: string): Entry {
    const entry = this.sessions.get(id);
    if (!entry) throw new Error("This API session has closed");
    return entry;
  }
  private scoped(id: string): ApiActions {
    const entry = this.entry(id);
    return entry.options.wrap ? entry.options.wrap(this.actions, id) : this.actions;
  }

  async open(options: ApiSessionOptions): Promise<ApiSession> {
    if (!options.workspaceId || options.workspaceId === "all") throw new Error("An API session needs one workspace");
    const id = randomUUID(), token = `key_${randomBytes(32).toString("base64url")}`;
    const client: ApiClient = { id, name: options.name, createdAt: new Date().toISOString(), grant: sessionGrant(options.workspaceId, await grantedFolder(options.folder)) };
    const scoped = options.wrap ? options.wrap(this.actions, id) : this.actions;
    this.sessions.set(id, { client, digest: digest(token), options, mcp: new ApiMcp(scoped) });
    try {
      const { port } = await this.listen();
      return {
        clientId: id,
        mcp: { url: `http://127.0.0.1:${port}/mcp?workspaceId=${encodeURIComponent(options.workspaceId)}`, headers: { Authorization: `Bearer ${token}` } },
        close: () => this.close(id),
      };
    } catch (error) {
      await this.close(id);
      throw error;
    }
  }

  /** The open sessions, for Settings › Local API. */
  list(): ApiSessionInfo[] {
    return [...this.sessions.values()].map(({ client }) => ({ id: client.id, name: client.name, workspaceId: client.grant.workspaceIds![0], startedAt: client.createdAt, fileRoots: [...client.grant.fileRoots] }));
  }

  /** Settings › Local API › Stop: the caller is revoked at once, then its process is stopped. */
  async stopSession(id: string): Promise<void> {
    const entry = this.sessions.get(id);
    if (!entry) throw new Error("That session has already ended");
    await this.close(id);
    await entry.options.stop().catch(() => undefined);
  }

  private async close(id: string): Promise<void> {
    const entry = this.sessions.get(id);
    if (!entry) return;
    this.sessions.delete(id);
    entry.mcp.disconnect();
    if (!this.sessions.size) await this.stop();
  }

  private listen(): Promise<{ server: Server; port: number }> {
    this.server ??= new Promise((resolve, reject) => {
      const server = (this.deps.createServer ?? createServer)((request, response) => {
        const address = server.address();
        const port = typeof address === "object" && address ? address.port : 0;
        void this.handler.handle(request, response, port).catch(() => response.destroy());
      });
      server.requestTimeout = 0; server.headersTimeout = 10_000; server.keepAliveTimeout = 5_000; server.maxHeadersCount = 32; server.maxConnections = 32;
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        const address = server.address();
        if (typeof address !== "object" || !address) return reject(new Error("The session endpoint has no port"));
        resolve({ server, port: address.port });
      });
    });
    const pending = this.server;
    pending.catch(() => { if (this.server === pending) this.server = undefined; });
    return pending;
  }

  /** Ends every session and the listener. */
  async stop(): Promise<void> {
    for (const entry of this.sessions.values()) entry.mcp.disconnect();
    this.sessions.clear();
    const pending = this.server;
    this.server = undefined;
    const running = await pending?.catch(() => undefined);
    if (running) await new Promise<void>((resolve) => { running.server.closeAllConnections(); running.server.close(() => resolve()); });
  }
}
