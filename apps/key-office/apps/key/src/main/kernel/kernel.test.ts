// The kernel decides the same call the same way whichever path it comes by: a window's IPC,
// REST, MCP over HTTP and stdio, the CLI (an API client), an agent session and a plugin port.
// Every decision is audited; disabling a plugin refuses its actions everywhere; a crashed
// kernel runs nothing until it is back.
import { PassThrough } from "node:stream";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { afterAll, describe, expect, it, vi } from "vitest";
import { startProxy } from "../../../../../packages/key-mcp/index.mjs";
import { registerActionIpc } from "../actions-ipc";
import { ExternalActions } from "../../../../../../../plugins/org.key.api/main/dispatch";
import { ApiHttpHandler } from "../../../../../../../plugins/org.key.api/main/http";
import { request, MemoryResponse } from "../../../../../../../plugins/org.key.api/main/http-testing";
import { ApiMcp } from "../../../../../../../plugins/org.key.api/main/mcp";
import { inProcessApiFetch, sdkHttpClient } from "../../../../../../../plugins/org.key.api/main/mcp-testing";
import { fixture, grant } from "../../../../../../../plugins/org.key.api/main/testing";
import { mcpToolName, toolResult } from "../../../../../../../plugins/org.key.api/main/tools";
import type { ActionReply } from "../../shared/actions";
import type { Caller } from "../../shared/kernel";
import { KernelClient, kernel } from "./client";
import { KernelGate } from "./gate";
import { kernelTestExecutable, repository } from "./test-paths";

const token = `key_${"k".repeat(43)}`;
type Path = (name: string, params: Record<string, unknown>) => Promise<{ ok: boolean; code?: string }>;
const outcome = (reply: ActionReply) => reply.ok ? { ok: true } : { ok: false, code: reply.error.code };

async function paths(patch: Parameters<typeof grant>[0]) {
  const f = fixture(patch);
  const client = { id: "client", name: "Scoped", createdAt: "", grant: grant(patch) };
  const external = (caller: (c: typeof client) => Caller) => new ExternalActions({ catalogue: f.service, credentials: { current: async () => client }, caller });
  const api = external((c) => ({ kind: "api", clientId: c.id })), cli = external((c) => ({ kind: "cli", clientId: c.id }));
  const sessionId = "contract-session";
  const sessionGrant = await kernel().openAgent(sessionId, "w1", null);
  const agent = new ExternalActions({ catalogue: f.service, credentials: { current: async () => ({ ...client, id: sessionId, grant: sessionGrant }) }, caller: (c) => ({ kind: "agent", sessionId: c.id }), confirm: async () => false });
  const mcp = new ApiMcp(api), handler = new ApiHttpHandler({ credentials: { authenticate: async (value) => value === token ? client : undefined }, actions: api, mcp: (id, w, req, res) => mcp.handle(id, w, req, res) });
  const cliHandler = new ApiHttpHandler({ credentials: { authenticate: async (value) => value === token ? client : undefined }, actions: cli });
  const { client: sdk } = await sdkHttpClient(handler, token);
  const input = new PassThrough(), output = new PassThrough();
  const proxy = await startProxy({ environment: { KEY_API_TOKEN: token, KEY_WORKSPACE_ID: "w1" }, input, output, fetch: inProcessApiFetch(handler) });
  const stdio = new Client({ name: "kernel-contract", version: "1" });
  await stdio.connect(new StdioServerTransport(output, input));
  const handlers = new Map<string, (event: { sender: { id: number } }, ...args: unknown[]) => Promise<ActionReply>>();
  registerActionIpc({ handle: (channel, listener) => { handlers.set(channel, listener as never); } }, f.service, () => 7);
  const rest = (h: ApiHttpHandler): Path => async (name, params) => {
    const res = new MemoryResponse();
    await h.handle(request(JSON.stringify(params), { authorization: `Bearer ${token}`, "content-type": "application/json" }, `/v1/actions/${name}?workspaceId=w1`, "POST"), res.response, 47616);
    const body = res.body as ActionReply | { error: { code: string } };
    return "ok" in body ? outcome(body) : { ok: false, code: body.error.code };
  };
  const tool = (sdkClient: Client): Path => async (name, params) => {
    const result = await sdkClient.callTool({ name: mcpToolName(name), arguments: params }) as { isError?: boolean; structuredContent?: { error?: { code: string } } };
    return result.isError ? { ok: false, code: result.structuredContent?.error?.code } : { ok: true };
  };
  const all: Record<string, Path> = {
    rest: rest(handler),
    cli: rest(cliHandler),
    mcpHttp: tool(sdk),
    mcpStdio: tool(stdio),
    agent: async (name, params) => { try { return outcome(await agent.run(sessionId, "w1", name, params)); } catch (error) { return { ok: false, code: (error as { code: string }).code }; } },
  };
  const ui: Path = async (name, params) => outcome(await handlers.get("key:action")!({ sender: { id: 1 } }, name, params));
  const close = async () => { await stdio.close(); await proxy.close(); input.destroy(); output.destroy(); await sdk.close(); await kernel().closeCaller({ kind: "agent", sessionId }); };
  return { f, all, ui, close };
}

describe("the kernel decides for every caller path", () => {
  it("gives REST, the CLI, MCP over HTTP and stdio, and agent sessions the same decisions", async () => {
    const { all, ui, close, f } = await paths({ readOnly: true, workspaceIds: ["w1"], actionNames: ["library.*", "note.*"], os: [] });
    try {
      const cases: [string, Record<string, unknown>, { ok: boolean; code?: string }, { ok: boolean; code?: string }][] = [
        // name, params, API clients' outcome, the agent session's (its grant is the kernel's own)
        ["library.summary.get", { workspaceId: "w1" }, { ok: true }, { ok: true }],
        ["note.save", { workspaceId: "w1", id: "n", markdown: "" }, { ok: false, code: "scope_denied" }, { ok: true }],
        ["database.open", { workspaceId: "w1", databaseId: "d" }, { ok: false, code: "scope_denied" }, { ok: true }],
        ["library.summary.get", { workspaceId: "w2" }, { ok: false, code: "scope_denied" }, { ok: false, code: "scope_denied" }],
        ["note.delete", { workspaceId: "w1", id: "n" }, { ok: false, code: "scope_denied" }, { ok: false, code: "confirmation_required" }],
      ];
      for (const [name, params, external, agent] of cases) {
        for (const [path, run] of Object.entries(all)) expect(await run(name, params), `${path} ${name}`).toEqual(path === "agent" ? agent : external);
        // The person's window is never refused by a grant.
        expect(await ui(name, params), `ui ${name}`).toEqual({ ok: true });
      }
      // Disabling a plugin refuses its actions on every path, the person's window included.
      await kernel().disable("org.key.review");
      try {
        for (const [path, run] of Object.entries({ ...all, ui })) expect(await run("review.list", { workspaceId: "w1" }), path).toEqual({ ok: false, code: "plugin_disabled" });
        expect((f.desktop.mock.calls as unknown as [string, { action?: string }][]).some(([command, args]) => command === "actions_run" && args?.action === "review.list")).toBe(false);
      } finally { await kernel().enable("org.key.review"); }
      expect(await ui("review.list", { workspaceId: "w1" })).toEqual({ ok: true });
    } finally { await close(); }
  }, 120_000);

  it("audits every decision with its caller, and every approved call's result", async () => {
    const { last } = await kernel().audit(undefined, 1);
    const { all, ui, close } = await paths({ actionNames: ["library.summary.get"] });
    try {
      await ui("library.summary.get", { workspaceId: "w1" });
      await all.cli("library.summary.get", { workspaceId: "w1" });
      await all.rest("note.get", { workspaceId: "w1", id: "n" });
      await all.agent("library.summary.get", { workspaceId: "w1" });
      await vi.waitFor(async () => {
        const entries = (await kernel().audit(last, 200)).entries;
        const decisions = entries.filter((e) => e.kind === "decision" && e.subject !== "ui.context");
        expect(decisions.map((e) => [e.caller, e.subject, e.outcome])).toEqual([
          ["ui:window:7", "library.summary.get", "allow"],
          ["cli:client", "library.summary.get", "allow"],
          ["api:client:client", "note.get", "refuse"],
          ["agent:session:contract-session", "library.summary.get", "allow"],
        ]);
        const results = entries.filter((e) => e.kind === "result");
        expect(results.filter((e) => e.subject === "library.summary.get").map((e) => e.outcome)).toEqual(["ok", "ok", "ok"]);
      });
    } finally { await close(); }
  }, 60_000);

  it("runs a plugin's call with its manifest grant through the gate", async () => {
    const f = fixture();
    const gate = new KernelGate(f.service);
    // org.key.agent's manifest grants every action, as its sessions are narrowed separately.
    expect(outcome(await gate.reply({ kind: "plugin", pluginId: "org.key.agent" }, "library.summary.get", { workspaceId: "w1" }))).toEqual({ ok: true });
    expect(outcome(await gate.reply({ kind: "plugin", pluginId: "org.key.feeds" }, "library.summary.get", { workspaceId: "w1" }))).toEqual({ ok: false, code: "scope_denied" });
  });
});

describe("kernel supervision", () => {
  const dataDir = mkdtempSync(join(tmpdir(), "key-kernel-crash-"));
  afterAll(() => rmSync(dataDir, { recursive: true, force: true }));
  it("fails closed while down, says so, restarts and holds its callers again", async () => {
    const down = vi.fn(), up = vi.fn();
    const client = new KernelClient({ executable: kernelTestExecutable(), dataDir, plugins: join(repository, "plugins/first-party"), onDown: down, onUp: up, backoff: [50, 200] });
    try {
      await client.openAgent("s", "w1", null);
      const call = { caller: { kind: "agent", sessionId: "s" } as Caller, action: "library.summary.get", params: { workspaceId: "w1" }, workspaceId: "w1" };
      expect((await client.decide(call)).verdict).toBe("allow");
      client.kill();
      await vi.waitFor(() => expect(down).toHaveBeenCalledTimes(1));
      expect(client.isDown()).toBe(true);
      await expect(client.decide(call)).rejects.toMatchObject({ code: "kernel_unavailable" });
      await vi.waitFor(() => expect(up).toHaveBeenCalledTimes(1), { timeout: 5_000 });
      expect(client.restarts).toBe(1);
      // The agent session's grant came back with the restart (replayed before any call).
      expect((await client.decide(call)).verdict).toBe("allow");
      const { entries } = await client.audit(undefined, 50);
      expect(entries.filter((e) => e.kind === "decision").length).toBeGreaterThanOrEqual(2);
    } finally { await client.shutdown(); }
  }, 30_000);

  it("refuses every action through the catalogue while the kernel is unavailable", async () => {
    const f = fixture();
    const dead = new KernelClient({ executable: join(dataDir, "missing-kernel"), dataDir, plugins: join(repository, "plugins/first-party") });
    const service = Object.assign(Object.create(Object.getPrototypeOf(f.service)), f.service, { hosts: { ...(f.service as unknown as { hosts: object }).hosts, kernel: () => dead } });
    const reply = await service.replyAs({ kind: "ui", windowId: 1 }, "library.summary.get", { workspaceId: "w1" });
    expect(reply).toMatchObject({ ok: false, error: { code: "kernel_unavailable" } });
    expect(f.desktop.mock.calls.every(([command]) => command === "actions_list")).toBe(true);
  });
});
