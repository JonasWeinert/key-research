/** Real loopback sockets: KEY_API_SOCKET_TESTS=1 (sandboxes that cannot bind ports skip them).
 *  One composed runtime on 127.0.0.1 serves REST, SSE and MCP streamable HTTP, and the key-mcp
 *  launcher runs as a child process speaking stdio to an SDK client. No window opens. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { LocalApiRuntime } from "../main/runtime";
import { fixture, grant } from "../main/testing";
import { mcpToolName, toolResult } from "../main/tools";

const port = Number(process.env.KEY_API_TEST_PORT ?? 47626), base = `http://127.0.0.1:${port}`;
const launcher = fileURLToPath(new URL("../../../apps/key-office/packages/key-mcp/bin/key-mcp.mjs", import.meta.url));

describe.skipIf(process.env.KEY_API_SOCKET_TESTS !== "1")("real loopback API socket", () => {
  let directory: string, runtime: LocalApiRuntime, f: ReturnType<typeof fixture>, writer: string, reader: string;
  const post = (token: string, name: string, params: unknown) => fetch(`${base}/v1/actions/${name}?workspaceId=w1`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(params) });
  const mcp = async (token: string) => {
    const client = new Client({ name: "socket-test", version: "1" });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp?workspaceId=w1`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
    return client;
  };
  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), "key-api-socket-"));
    f = fixture();
    // The host's summary, in the shape its result schema declares (MCP clients validate it).
    const list = f.desktopCatalogue;
    (f.desktop as unknown as { mockImplementation(run: (command: string) => Promise<unknown>): void }).mockImplementation(async (command) => command === "actions_list" ? list : { ok: true, result: { sources: 7, notes: 2 } });
    runtime = new LocalApiRuntime({ directory, catalogue: f.service, workspaceExists: async (id) => id === "w1" || id === "w2", officeOwner: () => undefined, officeInfo: async () => ({ path: null }), confirm: async () => false });
    await runtime.start();
    await runtime.settings.configure({ enabled: true, port });
    writer = (await runtime.settings.issue("Writer", grant({ preapprovedDestructive: false, os: [] }))).token;
    reader = (await runtime.settings.issue("Reader", grant({ readOnly: true, preapprovedDestructive: false, workspaceIds: ["w1"], os: [] }))).token;
  });
  afterAll(async () => { await runtime?.stop(); await rm(directory, { recursive: true, force: true }); });

  it("listens on IPv4 loopback only and authenticates every request", async () => {
    expect(runtime.server.status()).toMatchObject({ listening: true, configuration: { enabled: true, port } });
    expect((await fetch(`${base}/v1/actions?workspaceId=w1`)).status).toBe(401);
    expect((await fetch(`${base}/v1/actions?workspaceId=w1`, { headers: { authorization: `Bearer key_${"z".repeat(43)}` } })).status).toBe(401);
    expect((await fetch(`${base}/v1/actions?workspaceId=w1`, { headers: { authorization: `Bearer ${writer}`, origin: "https://evil.test" } })).status).toBe(403);
    await expect(fetch(`http://[::1]:${port}/v1/actions?workspaceId=w1`)).rejects.toThrow();
  });

  it("lists and invokes over HTTP, resolving deprecated names, and enforces scopes", async () => {
    const listed = await fetch(`${base}/v1/actions?workspaceId=w1`, { headers: { authorization: `Bearer ${reader}` } });
    const names = ((await listed.json()) as { actions: { name: string; mutates: boolean }[] }).actions;
    expect(names.some((spec) => spec.mutates)).toBe(false);
    expect(names.map((spec) => spec.name)).not.toContain("library.summary");
    const viaAlias = await post(writer, "library.summary", { workspaceId: "w1" });
    expect(viaAlias.status).toBe(200); expect(await viaAlias.json()).toEqual({ ok: true, result: { sources: 7, notes: 2 } });
    const denied = await post(reader, "note.save", { workspaceId: "w1", id: "n", body: "x" });
    expect(denied.status).toBe(403); expect(await denied.json()).toEqual({ error: { code: "scope_denied", message: "This API client is read-only" } });
    expect((await fetch(`${base}/v1/actions?workspaceId=w2`, { headers: { authorization: `Bearer ${reader}` } })).status).toBe(403);
    const unconfirmed = await post(writer, "note.delete", { workspaceId: "w1", id: "n" });
    expect(unconfirmed.status).toBe(403); expect(((await unconfirmed.json()) as { error: { code: string } }).error.code).toBe("confirmation_required");
  });

  it("streams ordered change and private result events over SSE", async () => {
    const controller = new AbortController();
    const stream = await fetch(`${base}/v1/events?workspaceId=w1`, { headers: { authorization: `Bearer ${writer}` }, signal: controller.signal });
    expect(stream.status).toBe(200); expect(stream.headers.get("content-type")).toBe("text/event-stream");
    const reader = stream.body!.getReader(), decoder = new TextDecoder();
    let text = "";
    const until = async (pattern: RegExp) => { while (!pattern.test(text)) { const { value, done } = await reader.read(); if (done) break; text += decoder.decode(value); } };
    await until(/: connected/);
    expect((await post(writer, "ui.tab.close", { windowId: 1, tabId: "t1" })).status).toBe(200);
    await until(/event: action-result[\s\S]*\n\n/);
    expect(text).toMatch(/id: (\d+)\nevent: change\ndata: \{"workspaceId":"w1","name":"action-changed"\}\n\nid: \d+\nevent: action-result\ndata: \{"workspaceId":"w1","action":"ui.tab.close"/);
    expect(Object.values((await runtime.settings.status()).activity).some((activity) => activity.streams === 1)).toBe(true);
    controller.abort();
  });

  it("serves MCP over streamable HTTP with the same tools, results and errors as REST", async () => {
    const client = await mcp(reader);
    try {
      const tools = (await client.listTools()).tools;
      const rest = (await (await fetch(`${base}/v1/actions?workspaceId=w1`, { headers: { authorization: `Bearer ${reader}` } })).json()) as { actions: { name: string }[] };
      expect(tools.map((tool) => tool.name)).toEqual(rest.actions.map((spec) => mcpToolName(spec.name)));
      for (const tool of tools) expect(tool.name).toMatch(/^[a-zA-Z0-9_-]{1,64}$/);
      expect(tools.find((tool) => tool.name === "library_summary_get")?.annotations).toEqual({ readOnlyHint: true, destructiveHint: false });
      const ok = await post(reader, "library.summary.get", { workspaceId: "w1" });
      expect(await client.callTool({ name: "library_summary_get", arguments: {} })).toEqual(toolResult((await ok.json()) as never));
      const denied = (await (await post(reader, "note.save", { workspaceId: "w1", id: "n", body: "x" })).json()) as { error: unknown };
      expect(await client.callTool({ name: "note_save", arguments: { workspaceId: "w1", id: "n", body: "x" } })).toEqual({ isError: true, content: [{ type: "text", text: JSON.stringify({ error: denied.error }) }], structuredContent: { error: denied.error } });
    } finally { await client.close(); }
  });

  it("round-trips the stdio key-mcp launcher against the running API", async () => {
    const transport = new StdioClientTransport({ command: process.execPath, args: [launcher], env: { PATH: process.env.PATH ?? "", KEY_API_TOKEN: writer, KEY_WORKSPACE_ID: "w1", KEY_API_URL: `${base}/mcp` }, stderr: "pipe" });
    const client = new Client({ name: "stdio-socket-test", version: "1" });
    await client.connect(transport);
    try {
      const names = (await client.listTools()).tools.map((tool) => tool.name);
      expect(names).toContain("note_delete"); expect(names).not.toContain("library_note_delete");
      expect(await client.callTool({ name: "library_summary_get", arguments: { workspaceId: "w1" } })).toMatchObject({ structuredContent: { result: { sources: 7, notes: 2 } } });
      expect(await client.callTool({ name: "library.summary", arguments: { workspaceId: "w1" } })).toMatchObject({ structuredContent: { result: { sources: 7, notes: 2 } } });
      expect(await client.callTool({ name: "note_delete", arguments: { workspaceId: "w1", id: "n" } })).toMatchObject({ isError: true, structuredContent: { error: { code: "confirmation_required" } } });
    } finally { await client.close(); }
  });

  it("closes streams and refuses tokens after revocation, then releases the port", async () => {
    const clients = await runtime.credentials.list();
    for (const client of clients) await runtime.settings.revoke(client.id);
    expect((await post(writer, "library.summary.get", { workspaceId: "w1" })).status).toBe(401);
    await runtime.settings.configure({ enabled: false, port });
    await expect(fetch(`${base}/v1/actions?workspaceId=w1`)).rejects.toThrow();
  });
});
