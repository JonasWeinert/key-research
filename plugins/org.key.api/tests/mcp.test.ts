import { describe, expect, it } from "vitest";
import { ApiHttpHandler } from "../main/http";
import { ApiMcp } from "../main/mcp";
import { fixture, grant } from "../main/testing";
import { sdkHttpClient } from "../main/mcp-testing";
import { MCP_TOOL_NAME, mcpToolName, toolResult } from "../main/tools";
import { request, MemoryResponse } from "../main/http-testing";
function setup(patch = {}) {
  const f = fixture(patch), mcp = new ApiMcp(f.api, { profile: "all" }), token = `key_${"a".repeat(43)}`;
  const handler = new ApiHttpHandler({ actions: f.api, credentials: { authenticate: async value => value === token ? { id: "client", name: "Agent", createdAt: "", grant: grant(patch) } : undefined }, mcp: (id, workspace, req, res) => mcp.handle(id, workspace, req, res) });
  return { ...f, handler, token };
}
describe("official SDK streamable HTTP", () => {
  it("initializes and discovers every tool over authenticated in-memory HTTP", async () => {
    const f = setup(); const { client } = await sdkHttpClient(f.handler, f.token);
    try {
      const tools = await client.listTools(); expect(tools.tools.map(tool => tool.name)).toEqual((await f.api.list("client", "w1")).actions.map(spec => mcpToolName(spec.name)));
      // Claude's API, Claude Code and Claude Desktop refuse any other tool name.
      for (const tool of tools.tools) { expect(tool.name).toMatch(MCP_TOOL_NAME); expect(tool.name).toMatch(/^[a-zA-Z0-9_-]{1,64}$/); }
      expect(tools.tools.some(tool => tool.name.includes("."))).toBe(false);
    }
    finally { await client.close(); }
  });
  it("preserves B1 action validation and UI routing through SDK tools/call", async () => {
    const f = setup(); const { client } = await sdkHttpClient(f.handler, f.token);
    try {
      for (const [name, args] of [["ui.context", { unknown: 1 }], ["ui.tab.close", { windowId: 99, tabId: "t1" }], ["library.missing", { workspaceId: "w1" }]] as const) expect(await client.callTool({ name, arguments: args })).toEqual(toolResult(await f.api.run("client", "w1", name, args)));
      expect(await client.callTool({ name: "ui_tab_activate", arguments: { windowId: 1, tabId: "t1" } })).toHaveProperty("structuredContent.result.windowId", 1); expect(f.activate).toHaveBeenCalledWith("t1");
      // Dotted action ids are still accepted on tools/call, though never listed.
      expect(await client.callTool({ name: "ui.tab.activate", arguments: { windowId: 1, tabId: "t1" } })).toHaveProperty("structuredContent.result.windowId", 1);
    } finally { await client.close(); }
  });
  it("fills the connection's workspace when a call leaves workspaceId out", async () => {
    const f = setup(); const { client } = await sdkHttpClient(f.handler, f.token);
    try {
      const spec = (await f.api.list("client", "w1")).actions.find(action => (action.params.properties as Record<string, unknown> | undefined)?.workspaceId && !action.mutates)!;
      const listed = (await client.listTools()).tools.find(tool => tool.name === mcpToolName(spec.name))!;
      expect(listed.inputSchema.required ?? []).not.toContain("workspaceId");
      // The stub host's reply doesn't fit the result schema the SDK checks; what matters is what reached it.
      await client.callTool({ name: listed.name, arguments: {} }).catch(() => undefined);
      expect(f.desktop).toHaveBeenCalledWith("actions_run", expect.objectContaining({ params: expect.objectContaining({ workspaceId: "w1" }) }), "w1");
    } finally { await client.close(); }
  });
  it("lists the core set with find and run by default, and finds and runs any action through them", async () => {
    const f = fixture({}), mcp = new ApiMcp(f.api), token = `key_${"c".repeat(43)}`;
    const handler = new ApiHttpHandler({ actions: f.api, credentials: { authenticate: async value => value === token ? { id: "client", name: "Agent", createdAt: "", grant: grant({}) } : undefined }, mcp: (id, workspace, req, res) => mcp.handle(id, workspace, req, res) });
    const { client } = await sdkHttpClient(handler, token);
    try {
      const names = (await client.listTools()).tools.map(tool => tool.name);
      expect(names).toContain("key_find_actions"); expect(names).toContain("key_run_action");
      const all = (await f.api.list("client", "w1")).actions;
      expect(names.length).toBeLessThan(all.length + 2);
      expect(client.getInstructions()).toMatch(/library_source_text/);
      const found = await client.callTool({ name: "key_find_actions", arguments: { query: "activate tab" } });
      expect(JSON.stringify(found.structuredContent)).toMatch(/ui\.tab\.activate/);
      expect(await client.callTool({ name: "key_run_action", arguments: { action: "ui.tab.activate", arguments: { windowId: 1, tabId: "t1" } } })).toHaveProperty("structuredContent.result.windowId", 1);
    } finally { await client.close(); }
  });
  it("serves a one-workspace grant without a workspaceId query", async () => {
    const f = setup({ workspaceIds: ["w1"] }); const res = new MemoryResponse();
    await f.handler.handle(request(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }), { authorization: `Bearer ${f.token}`, "content-type": "application/json", accept: "application/json, text/event-stream" }, "/mcp", "POST"), res.response, 47616);
    expect(res.statusCode).toBe(200); expect((res.body as { result: { tools: unknown[] } }).result.tools.length).toBeGreaterThan(0);
    const wide = setup(), refused = new MemoryResponse();
    await wide.handler.handle(request("{}", { authorization: `Bearer ${wide.token}`, "content-type": "application/json" }, "/mcp", "POST"), refused.response, 47616);
    expect(refused.statusCode).toBe(400);
  });
  it("enforces scopes, fresh bearer auth and strict Origin on the MCP endpoint", async () => {
    const f = setup({ readOnly: true, preapprovedDestructive: false }); const { client } = await sdkHttpClient(f.handler, f.token);
    try { expect(await client.callTool({ name: "ui_tab_close", arguments: { windowId: 1, tabId: "t1" } })).toMatchObject({ isError: true, structuredContent: { error: { code: "scope_denied" } } }); expect(f.close).not.toHaveBeenCalled(); }
    finally { await client.close(); }
    for (const [headers, status] of [[{ authorization: "" }, 401], [{ authorization: `Bearer ${f.token}`, origin: "https://evil.test" }, 403]] as const) {
      const res = new MemoryResponse(); await f.handler.handle(request("{}", headers, "/mcp?workspaceId=w1", "POST"), res.response, 47616); expect(res.statusCode).toBe(status);
    }
  });
});
