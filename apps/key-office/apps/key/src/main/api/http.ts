import type { IncomingMessage, ServerResponse } from "node:http";
import type { ApiCredentials } from "./credentials";
import type { ExternalActions } from "./dispatch";
import { ApiHttpError, bearer, checkRequest, readJson, rejectRequest } from "./request";
export interface ApiHttpDependencies {
  credentials: Pick<ApiCredentials, "authenticate">;
  actions: Pick<ExternalActions, "list" | "run">;
  events?: { connect(clientId: string, workspaceId: string, request: IncomingMessage, response: ServerResponse): Promise<void> };
  mcp?(clientId: string, workspaceId: string, request: IncomingMessage, response: ServerResponse): Promise<void>;
  /** An authenticated request arrived from this client. */
  seen?(clientId: string): void;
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
      const client = await this.deps.credentials.authenticate(bearer(request));
      if (!client) return rejectRequest(401, "unauthorized", "Invalid or revoked API token");
      this.deps.seen?.(client.id);
      if ([...url.searchParams.keys()].some(key => key !== "workspaceId") || url.searchParams.getAll("workspaceId").length !== 1) return rejectRequest(400, "invalid_request", "Supply only one workspaceId query parameter");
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
          const reply = await this.deps.actions.run(client.id, workspaceId, name, await readJson(request), cancel.signal);
          if (response.destroyed) return;
          const status = reply.ok ? 200 : ({ invalid_params: 400, unknown_action: 404, target_unavailable: 409, execution_failed: 422 } as const)[reply.error.code];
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
