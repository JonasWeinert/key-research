import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { ApiHttpHandler } from "./http";
import { request, MemoryResponse } from "./http-testing";
/** SDK HTTP client against the actual authenticated Node handler, using streams, no socket. */
export async function sdkHttpClient(handler: ApiHttpHandler, token: string, workspaceId = "w1") {
  const transport = new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:47616/mcp?workspaceId=${workspaceId}`), {
    requestInit: { headers: { authorization: `Bearer ${token}` } },
    fetch: inProcessApiFetch(handler),
  });
  const client = new Client({ name: "key-test", version: "1.0.0" });
  await client.connect(transport); return { client, transport };
}

export function inProcessApiFetch(handler: ApiHttpHandler): typeof fetch {
  return async (input, init) => {
    const web = new Request(input, init), res = new MemoryResponse();
    const headers: Record<string, string> = {}; web.headers.forEach((value, name) => { headers[name] = value; });
    const url = new URL(web.url);
    await handler.handle(request(await web.text(), headers, `${url.pathname}${url.search}`, web.method), res.response, 47616);
    return new Response(res.statusCode === 204 ? null : res.text, { status: res.statusCode, headers: res.headers });
  };
}
