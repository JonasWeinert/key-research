import type { IncomingMessage, ServerResponse } from "node:http";
import type { ApiCredentials } from "./credentials";
import type { ExternalActions } from "./dispatch";
import { ApiHttpError, bearer, checkRequest, readJson, rejectRequest } from "./request";
import type { ApiPairing, PairingWorkspace } from "./pairing";
export interface ApiHttpDependencies {
  credentials: Pick<ApiCredentials, "authenticate">;
  actions: { list: ExternalActions["list"]; run(clientId: string, workspaceId: string, name: string, input: unknown, signal?: AbortSignal, via?: "rest"): ReturnType<ExternalActions["run"]> };
  events?: { connect(clientId: string, workspaceId: string, request: IncomingMessage, response: ServerResponse): Promise<void> };
  mcp?(clientId: string, workspaceId: string, request: IncomingMessage, response: ServerResponse): Promise<void>;
  /** An authenticated request arrived from this client. */
  seen?(clientId: string): void;
  /** `GET /v1/info` (no token): the app's version, for `key status`. */
  version?: string;
  /** `POST /v1/pair` (no token): Key asks the person, then issues a token (B3 `key login`). */
  pairing?: Pick<ApiPairing, "pair">;
  /** `GET /addins/<add-in>/<file>` (no token): the files of an add-in Key carries for another app
   *  (Key Cite's task pane in Word), which loads them from here so its requests share the API's origin. */
  addins?: { file(addin: string, file: string): Promise<{ type: string; body: Uint8Array } | undefined> };
  /** `GET|DELETE /v1/session`: who this client is, its grant and workspaces; DELETE revokes it. */
  session?: { workspaces(): Promise<PairingWorkspace[]>; current(id: string): Promise<import("../ui/api").ApiClient | undefined>; revoke(id: string): Promise<void> };
}
export function json(response: ServerResponse, status: number, value: unknown) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
  response.end(JSON.stringify(value));
}
export class ApiHttpHandler {
  constructor(private readonly deps: ApiHttpDependencies) {}
  async handle(request: IncomingMessage, response: ServerResponse, port: number): Promise<void> {
    try {
      const url = checkRequest(request, port);
      // Unauthenticated: the app's identity, and pairing (which asks the person first).
      if (url.pathname === "/v1/info" && url.search === "") {
        if (request.method !== "GET") return this.method(response, "GET");
        return json(response, 200, { name: "Key", version: this.deps.version ?? null, api: 1, pairing: !!this.deps.pairing });
      }
      if (url.pathname === "/v1/pair" && url.search === "" && this.deps.pairing) {
        if (request.method !== "POST") return this.method(response, "POST");
        const body = await readJson(request, 4096);
        const cancel = new AbortController(), gone = () => cancel.abort();
        response.once("close", gone);
        try { return json(response, 200, await this.deps.pairing.pair(body, cancel.signal)); } finally { response.off("close", gone); }
      }
      const addin = /^\/addins\/([a-z0-9-]{1,64})\/([A-Za-z0-9][A-Za-z0-9._-]{0,127})$/.exec(url.pathname);
      // Office adds its own query to a task pane's address (`?_host_Info=Word$Mac$…`): ignored,
      // as these are the same static files whatever is asked.
      if (addin && this.deps.addins && !addin[2].includes("..")) {
        if (request.method !== "GET" && request.method !== "HEAD") return this.method(response, "GET, HEAD");
        const file = await this.deps.addins.file(addin[1], addin[2]);
        if (!file) return rejectRequest(404, "not_found", "No such add-in file");
        // Office keeps the ribbon's icons in a cache of its own and shows none it may not store;
        // the pages stay uncached, so a new Key brings its new pane at once.
        const cache = file.type.startsWith("image/") ? "public, max-age=86400" : "no-store";
        response.writeHead(200, { "Content-Type": file.type, "Content-Length": file.body.byteLength, "Cache-Control": cache, "X-Content-Type-Options": "nosniff" });
        return void response.end(request.method === "HEAD" ? undefined : file.body);
      }
      const client = await this.deps.credentials.authenticate(bearer(request));
      if (!client) return rejectRequest(401, "unauthorized", "Invalid or revoked API token");
      this.deps.seen?.(client.id);
      if (url.pathname === "/v1/session" && url.search === "" && this.deps.session) {
        const current = await this.deps.session.current(client.id);
        if (!current) return rejectRequest(401, "unauthorized", "API client has been revoked");
        if (request.method === "DELETE") { await this.deps.session.revoke(client.id); return json(response, 200, { revoked: true }); }
        if (request.method !== "GET") return this.method(response, "GET, DELETE");
        const workspaces = (await this.deps.session.workspaces()).filter((w) => current.grant.workspaceIds === null || current.grant.workspaceIds.includes(w.id));
        return json(response, 200, { client: current, workspaces, app: { version: this.deps.version ?? null } });
      }
      // An MCP client whose grant covers exactly one workspace may leave the query out.
      if (url.pathname === "/mcp" && !url.searchParams.has("workspaceId") && client.grant.workspaceIds?.length === 1) url.searchParams.set("workspaceId", client.grant.workspaceIds[0]);
      // MCP also takes `tools` (core or all: which tools it lists).
      const allowed = (key: string) => key === "workspaceId" || (url.pathname === "/mcp" && key === "tools" && url.searchParams.getAll("tools").length === 1);
      if ([...url.searchParams.keys()].some(key => !allowed(key)) || url.searchParams.getAll("workspaceId").length !== 1) return rejectRequest(400, "invalid_request", "Supply only one workspaceId query parameter");
      const workspaceId = url.searchParams.get("workspaceId")!;
      if (url.pathname === "/v1/actions") {
        if (request.method !== "GET") return this.method(response, "GET");
        return json(response, 200, await this.deps.actions.list(client.id, workspaceId));
      }
      if (url.pathname.startsWith("/v1/actions/")) {
        if (request.method !== "POST") return this.method(response, "POST");
        let name: string;
        try { name = decodeURIComponent(url.pathname.slice("/v1/actions/".length)); } catch { return rejectRequest(400, "invalid_request", "Invalid action name encoding"); }
        if (!name || name.includes("/")) return rejectRequest(400, "invalid_request", "Name one action");
        const cancel = new AbortController(), disconnected = () => cancel.abort();
        request.once("aborted", disconnected); response.once("close", disconnected);
        try {
          const reply = await this.deps.actions.run(client.id, workspaceId, name, await readJson(request), cancel.signal, "rest");
          if (response.destroyed) return;
          const status = reply.ok ? 200 : ({ invalid_params: 400, unknown_action: 404, not_found: 404, target_unavailable: 409, execution_failed: 422, plugin_disabled: 403, scope_denied: 403, unauthorized: 401, confirmation_required: 403, kernel_unavailable: 503, vetoed: 403 } as const)[reply.error.code] ?? 422;
          return json(response, status, reply);
        } finally { request.off("aborted", disconnected); response.off("close", disconnected); }
      }
      if (url.pathname === "/v1/events" && this.deps.events) {
        if (request.method !== "GET") return this.method(response, "GET");
        return await this.deps.events.connect(client.id, workspaceId, request, response);
      }
      if (url.pathname === "/mcp" && this.deps.mcp) return await this.deps.mcp(client.id, workspaceId, request, response);
      return rejectRequest(404, "not_found", "No such local API endpoint");
    } catch (error) {
      if (response.writableEnded || response.destroyed) return;
      if (response.headersSent) { response.destroy(); return; }
      const known = error instanceof ApiHttpError;
      if (known && error.status === 401) response.setHeader("WWW-Authenticate", 'Bearer realm="Key local API"');
      response.setHeader("Connection", "close");
      json(response, known ? error.status : 500, { error: { code: known ? error.code : "internal_error", message: known ? error.message : "Local API request failed" } });
    }
  }
  private method(response: ServerResponse, allow: string) { response.setHeader("Allow", allow); json(response, 405, { error: { code: "method_not_allowed", message: `Use ${allow}` } }); }
}
