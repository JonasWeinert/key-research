import { describe, expect, it } from "vitest";
import { ApiHttpHandler } from "./http";
import { ApiMcp } from "./mcp";
import { fixture, grant } from "./testing";
import { sdkHttpClient } from "./mcp-testing";
import { toolResult } from "./tools";
import { request, MemoryResponse } from "./http-testing";
function setup(patch = {}) {
  const f = fixture(patch), mcp = new ApiMcp(f.api), token = `key_${"a".repeat(43)}`;
  const handler = new ApiHttpHandler({ actions: f.api, credentials: { authenticate: async value => value === token ? { id: "client", name: "Agent", createdAt: "", grant: grant(patch) } : undefined }, mcp: (id, workspace, req, res) => mcp.handle(id, workspace, req, res) });
  return { ...f, handler, token };
}
describe("official SDK streamable HTTP", () => {
  it("initializes and discovers every tool over authenticated in-memory HTTP", async () => {
    const f = setup(); const { client } = await sdkHttpClient(f.handler, f.token);
    try { const tools = await client.listTools(); expect(tools.tools.map(tool => tool.name)).toEqual((await f.api.list("client", "w1")).actions.map(spec => spec.name)); }
    finally { await client.close(); }
  });
  it("preserves B1 action validation and UI routing through SDK tools/call", async () => {
    const f = setup(); const { client } = await sdkHttpClient(f.handler, f.token);
    try {
      for (const [name, args] of [["ui.context", { unknown: 1 }], ["ui.tab.close", { windowId: 99, tabId: "t1" }], ["library.missing", { workspaceId: "w1" }]] as const) expect(await client.callTool({ name, arguments: args })).toEqual(toolResult(await f.api.run("client", "w1", name, args)));
      expect(await client.callTool({ name: "ui.tab.activate", arguments: { windowId: 1, tabId: "t1" } })).toHaveProperty("structuredContent.result.windowId", 1); expect(f.activate).toHaveBeenCalledWith("t1");
    } finally { await client.close(); }
  });
  it("enforces scopes, fresh bearer auth and strict Origin on the MCP endpoint", async () => {
    const f = setup({ readOnly: true, preapprovedDestructive: false }); const { client } = await sdkHttpClient(f.handler, f.token);
    try { expect(await client.callTool({ name: "ui.tab.close", arguments: { windowId: 1, tabId: "t1" } })).toMatchObject({ isError: true, structuredContent: { error: { code: "scope_denied" } } }); expect(f.close).not.toHaveBeenCalled(); }
    finally { await client.close(); }
    for (const [headers, status] of [[{ authorization: "" }, 401], [{ authorization: `Bearer ${f.token}`, origin: "https://evil.test" }, 403]] as const) {
      const res = new MemoryResponse(); await f.handler.handle(request("{}", headers, "/mcp?workspaceId=w1", "POST"), res.response, 47616); expect(res.statusCode).toBe(status);
    }
  });
});
