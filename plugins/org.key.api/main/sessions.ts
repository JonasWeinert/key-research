// org.key.api's `org.key.api.sessions` seam (shared/api-sessions.ts): short-lived callers for
// processes another plugin runs (an agent session). Each caller has a grant for one workspace
// and a token that exists only in memory; its MCP endpoint is a private loopback listener that
// runs while any session is open, independently of the user's Local API setting.
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { ActionSpec } from "../../../apps/key-office/apps/key/src/shared/actions";
import type { ApiActions, ApiSession, ApiSessionOptions, ApiSessions } from "./api-sessions";
import type { ApiClient, ApiSessionInfo } from "../ui/api";
import { kernel as processKernel, type KernelClient } from "../../../apps/key-office/apps/key/src/main/kernel/client";
import { ExternalActions, type ExternalActionDependencies } from "./dispatch";
import { ApiHttpHandler } from "./http";
import { ApiMcp } from "./mcp";
import { KEY_TOOLS_BRIEF } from "./tools";

interface Entry { client: ApiClient; digest: Buffer; options: ApiSessionOptions; mcp: ApiMcp }
const digest = (token: string) => createHash("sha256").update(token).digest();

export interface ApiSessionDependencies extends Omit<ExternalActionDependencies, "credentials" | "confirm"> {
  /** Key's own sheet, for the sealed OS services. */
  confirmInKey(client: ApiClient, spec: ActionSpec, workspaceId: string, params: Record<string, unknown>): Promise<boolean>;
  createServer?: typeof createServer;
  kernel?: () => KernelClient;
}

export class ApiSessionHost implements ApiSessions {
  readonly toolsBrief = KEY_TOOLS_BRIEF;
  private readonly sessions = new Map<string, Entry>();
  private readonly actions: ExternalActions;
  private readonly handler: ApiHttpHandler;
  private server?: Promise<{ server: Server; port: number }>;
  constructor(private readonly deps: ApiSessionDependencies) {
    this.actions = new ExternalActions({
      ...deps,
      via: "agent",
      credentials: { current: async (id) => structuredClone(this.sessions.get(id)?.client) },
      // Each session is the caller `agent:session:<id>`, with the grant the kernel gave it.
      caller: (client) => ({ kind: "agent", sessionId: client.id }),
      // The kernel says who asks: Key's sheet (dialogs, drag-out) or the session's owner.
      confirm: (client, spec, workspaceId, params, signal, by) => {
        if (by !== "owner") return deps.confirmInKey(client, spec, workspaceId, params);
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
    // The kernel canonicalises the working folder, holds the grant and lists the session.
    const grant = await (this.deps.kernel ?? processKernel)().openAgent(id, options.workspaceId, options.folder ?? null, options.name);
    const client: ApiClient = { id, name: options.name, createdAt: new Date().toISOString(), grant };
    const scoped = options.wrap ? options.wrap(this.actions, id) : this.actions;
    this.sessions.set(id, { client, digest: digest(token), options, mcp: new ApiMcp(scoped, { profile: options.tools ?? "core", instructions: options.instructions }) });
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

  /** The open sessions, for Settings › Local API & command line: the kernel's list of agent callers. */
  async list(): Promise<ApiSessionInfo[]> {
    const agents = await (this.deps.kernel ?? processKernel)().agentSessions();
    return agents.map((a) => ({ id: a.sessionId, name: a.name, workspaceId: a.workspaceId, startedAt: a.openedAt, fileRoots: a.folder ? [a.folder] : [] }));
  }

  /** Settings › Local API & command line › Stop: the caller is revoked at once, then its process is stopped. */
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
    await (this.deps.kernel ?? processKernel)().closeCaller({ kind: "agent", sessionId: id }).catch(() => undefined);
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
    const open = [...this.sessions.keys()];
    for (const entry of this.sessions.values()) entry.mcp.disconnect();
    this.sessions.clear();
    // The kernel revokes their grants and stops listing them.
    await Promise.all(open.map((id) => (this.deps.kernel ?? processKernel)().closeCaller({ kind: "agent", sessionId: id }).catch(() => undefined)));
    const pending = this.server;
    this.server = undefined;
    const running = await pending?.catch(() => undefined);
    if (running) await new Promise<void>((resolve) => { running.server.closeAllConnections(); running.server.close(() => resolve()); });
  }
}
