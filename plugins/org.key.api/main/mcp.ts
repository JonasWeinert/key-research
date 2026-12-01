import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { ExternalActions } from "./dispatch";
import { catalogueTools, invokeTool } from "./tools";
import { readJson } from "./request";
import { json } from "./http";
export function keyMcpServer(actions: Pick<ExternalActions, "list" | "run"> & Partial<Pick<ExternalActions, "listCached">>, clientId: string, workspaceId: string, signal?: AbortSignal): Server {
  // Calls through MCP are marked as such in the kernel's audit trail.
  const run = actions.run.bind(actions);
  const list = actions.list.bind(actions);
  // A tool call only asks whether its action takes a workspaceId: the kept listing answers that.
  const listed = actions.listCached?.bind(actions) ?? list;
  const server = new Server({ name: "key", version: "1.0.0" }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: catalogueTools(await list(clientId, workspaceId)) }));
  server.setRequestHandler(CallToolRequestSchema, async (request, extra) => invokeTool({ list: listed, run: (id, w, name, input, s) => run(id, w, name, input, s, "mcp") }, clientId, workspaceId, request.params.name, request.params.arguments ?? {}, signal ? AbortSignal.any([signal, extra.signal]) : extra.signal));
  return server;
}
/** Auth is checked by ApiHttpHandler on every stateless request, with no reusable session. */
export class ApiMcp {
  private active = new Set<{ clientId: string; controller: AbortController; server: Server }>();
  constructor(private readonly actions: Pick<ExternalActions, "list" | "run"> & Partial<Pick<ExternalActions, "listCached">>) {}
  async handle(clientId: string, workspaceId: string, request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (request.method !== "POST") { response.setHeader("Allow", "POST"); return json(response, 405, { error: { code: "method_not_allowed", message: "Use POST for stateless MCP" } }); }
    const body = await readJson(request);
    const controller = new AbortController(), abort = () => controller.abort();
    const server = keyMcpServer(this.actions, clientId, workspaceId, controller.signal);
    const entry = { clientId, controller, server };
    this.active.add(entry); request.once("aborted", abort); response.once("close", abort);
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    try {
      await server.connect(transport);
      const headers = new Headers();
      for (const [name, value] of Object.entries(request.headers)) if (typeof value === "string") headers.set(name, value);
      const webRequest = new Request(`http://${request.headers.host}${request.url}`, { method: "POST", headers, body: JSON.stringify(body), signal: controller.signal });
      const result = await transport.handleRequest(webRequest, { parsedBody: body });
      if (response.destroyed) return;
      const outputHeaders: Record<string, string> = { "cache-control": "no-store", "x-content-type-options": "nosniff" };
      result.headers.forEach((value, name) => { outputHeaders[name] = value; });
      response.writeHead(result.status, outputHeaders); response.end(await result.text());
    } finally {
      request.off("aborted", abort); response.off("close", abort); this.active.delete(entry); await server.close();
    }
  }
  revoke(clientId: string): void { for (const entry of this.active) if (entry.clientId === clientId) entry.controller.abort(); }
  disconnect(): void { for (const entry of this.active) entry.controller.abort(); }
}
