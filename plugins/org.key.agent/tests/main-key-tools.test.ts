// Item 13 end to end: a provider calls Key's tools through MCP. The real key-agent-core host,
// the real bundled runtime, org.key.api's session host on loopback, B2's dispatcher and the
// gate; a replay peer stands in for the agent CLI and makes the MCP calls over HTTP while its
// recorded turn runs (tools/key-agent/fixtures/*/key_tools.ndjson, KEY_TOOL_CALLS).
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { ActionCatalogue, ActionReply, ActionSpec } from "../../../apps/key-office/apps/key/src/shared/actions";
import { ApiSessionHost } from "../../org.key.api/main/sessions";
import { AgentHost } from "../main/host";
import { AgentRuntime, type AgentProviderId, type AgentRuntimeEvent } from "../main/runtime";
import { AgentService, type AgentServiceEvent } from "../main/service";
import { toolsOpener } from "../main/session-tools";
import { agentHostBinary, agentHostMissing } from "./agent-host-binary";

const repo = resolve(import.meta.dirname, "../../..");
const core = agentHostBinary;
const fixtures = join(repo, "tools/key-agent/fixtures");
let script = "";
const cleanup: (() => unknown)[] = [];
afterEach(async () => { for (const step of cleanup.splice(0).reverse()) await step(); });

beforeAll(() => {
  const out = join(repo, "target/key-agent-runtime");
  const built = spawnSync(process.execPath, [join(repo, "tools/key-agent/runtime-build.mjs"), out], { encoding: "utf8" });
  if (built.status !== 0) throw new Error(built.stderr);
  script = join(out, "key-agent-runtime.mjs");
}, 120_000);

const spec = (name: string, extra: Partial<ActionSpec> = {}): ActionSpec => ({
  name, title: name, description: name, kinds: ["library"], mutates: false, contexts: ["workspace"], target: "desktop",
  params: { type: "object", additionalProperties: true }, result: { type: "object" }, ...extra,
});
/** B1's catalogue for the test: a read, a write, a destructive write and an Office action. */
function catalogue() {
  const actions = [
    spec("library.source.get", { title: "Get a source", params: { type: "object", properties: { workspaceId: { type: "string" }, id: { type: "string" } }, required: ["workspaceId", "id"], additionalProperties: true } }),
    spec("library.source.update", { title: "Update sources", mutates: true }),
    spec("library.source.delete", { title: "Delete sources", mutates: true, destructive: true }),
    spec("office.document.outline", { title: "Document outline", kinds: ["docx"], contexts: ["document"], target: "office" }),
  ];
  const calls: { name: string; params: Record<string, unknown> }[] = [];
  const results: Record<string, unknown> = {
    "library.source.get": { id: "s1", title: "Attention Is All You Need" },
    "library.source.update": { updated: 1 },
    "library.source.delete": { deleted: 1 },
  };
  return {
    calls,
    service: {
      list: async (): Promise<ActionCatalogue> => ({ version: 1, actions: structuredClone(actions) }),
      describe: async (name: string) => structuredClone(actions.find((a) => a.name === name)),
      reply: async (name: string, params: Record<string, unknown>): Promise<ActionReply> => {
        calls.push({ name, params });
        return { ok: true, result: results[name] ?? null };
      },
    },
  };
}

function replay(provider: AgentProviderId) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "key-agent-tools-mcp-")));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  const transcript = join(root, "transcript.ndjson");
  copyFileSync(join(fixtures, provider, "key_tools.ndjson"), transcript);
  const bin = join(root, "bin"), workspace = join(root, "workspace"), data = join(root, "data");
  for (const dir of [bin, workspace, data]) mkdirSync(dir);
  const name = provider === "acp" ? "acp-replay" : provider;
  writeFileSync(join(bin, name), `#!/bin/sh\nexec "${process.execPath}" "${join(fixtures, "replay-peer.mjs")}" --transcript "${transcript}" "$@"\n`);
  chmodSync(join(bin, name), 0o755);
  const lines = readFileSync(transcript, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
  const frames = lines.filter((entry) => entry.type === "expect_outbound").map((entry) => entry.frame);
  const prompt = frames.map((f) => f.params?.input?.[0]?.text ?? f.params?.prompt?.[0]?.text ?? (f.type === "user" ? (typeof f.message?.content === "string" ? f.message.content : f.message?.content?.[0]?.text) : undefined)).find((t) => typeof t === "string") as string;
  return { transcript, bin, workspace, data, prompt, meta: lines[0].metadata as { keyAccess: "ask" | "full"; keyModel?: string }, env: { KEY_AGENT_PATH: `${bin}:${dirname(process.execPath)}`, HOME: root } };
}

function boot(r: ReturnType<typeof replay>, answers: ("allow" | "deny")[]) {
  const events: { threadId: string; event: AgentRuntimeEvent | AgentServiceEvent }[] = [];
  const b1 = catalogue();
  const sessions = new ApiSessionHost({
    catalogue: b1.service,
    workspaceExists: async (id) => id === "w" || id === "other",
    confirmInKey: async () => false,
  });
  const host = new AgentHost(core, r.data);
  let service!: AgentService;
  const runtime = new AgentRuntime(script, { node: process.execPath, env: r.env, onEvent: (event) => void service.onRuntimeEvent(event) });
  service = new AgentService(host, runtime, (message) => {
    events.push(message);
    // The user answers each of Key's approval cards in turn.
    const event = message.event;
    if (event.type === "approval.requested" && event.requestId.startsWith("key-")) {
      void service.respond(message.threadId, event.requestId, answers.shift() ?? "deny");
    }
  });
  // The recorded provider sessions pin the exact text sent: no brief or context block.
  service.briefing = false;
  // The recorded sessions call tools by the names the whole catalogue lists.
  service.openTools = toolsOpener(() => sessions, host, service, undefined, "all");
  cleanup.push(() => sessions.stop(), () => runtime.shutdown(), () => host.shutdown());
  return { service, events, calls: b1.calls, host, sessions };
}

const turnDone = (events: { event: { type: string } }[]) => new Promise<void>((resolve, reject) => {
  const started = Date.now();
  const tick = () => {
    if (events.some((e) => e.event.type === "turn.completed")) return resolve();
    if (Date.now() - started > 20_000) return reject(new Error(JSON.stringify(events).slice(0, 3000)));
    setTimeout(tick, 20);
  };
  tick();
});

describe.skipIf(agentHostMissing !== null)("Key's tools through MCP", () => {
  for (const provider of ["codex", "claude", "acp"] as const) {
    it(`${provider}: reads, asks before writes, hides other views' tools and stays in its workspace`, async () => {
      const r = replay(provider);
      // The write is approved, its repeat declined, the destructive write approved (one card).
      const { service, events, calls } = boot(r, ["allow", "deny", "allow"]);
      const thread = await service.create({
        title: "Tools", provider, access: r.meta.keyAccess, ...(r.meta.keyModel ? { model: r.meta.keyModel } : {}), cwd: r.workspace,
        ...(provider === "acp" ? { command: ["acp-replay"] } : {}),
        context: { workspaceId: "w", view: "library", documentKind: null, activeResourceId: null, selection: null },
      });
      await service.send(thread.session.id, r.prompt);
      await turnDone(events);
      expect(existsSync(`${r.transcript}.error`) ? readFileSync(`${r.transcript}.error`, "utf8") : null).toBeNull();
      const answers = readFileSync(`${r.transcript}.mcp`, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
      expect(answers.map((a) => a.label)).toEqual(["list", "read", "write approved", "write declined", "destructive approved", "hidden", "other workspace", "dotted name"]);
      // B1 ran exactly the read, the approved write and the approved destructive write, and
      // before each card a read of the items it lists, for their titles.
      expect(calls.map((c) => [c.name, (c.params.edit as { patch?: { title?: string } } | undefined)?.patch?.title ?? null])).toEqual([
        ["library.source.get", null], ["library.source.get", null], ["library.source.update", "Approved"], ["library.source.get", null],
        ["library.source.get", null], ["library.source.delete", null], ["library.source.get", null],
      ]);
      // The read left workspaceId out; the session's one workspace was filled in.
      expect(calls[0].params.workspaceId).toBe("w");
      const cards = events.filter((e) => e.event.type === "approval.requested").map((e) => (e.event as { title: string }).title);
      expect(cards).toEqual(["Update sources", "Update sources", "Delete sources"]);
      const recorded = (await service.thread(thread.session.id)).entries;
      expect(recorded.filter((e) => e.type === "approval.resolved").map((e) => e.decision)).toEqual(["allow", "deny", "allow"]);
    }, 60_000);
  }

  it("serves the official MCP client on localhost, and a view change revokes a pending approval", async () => {
    const r = replay("codex");
    const { service, events, host, sessions } = boot(r, []);
    const context = { workspaceId: "w", view: "library" as const, documentKind: null, activeResourceId: null, selection: null };
    const thread = await service.create({ provider: "codex", access: "ask", cwd: r.workspace, context });
    const tools = await toolsOpener(() => sessions, host, service)(thread.session.id, "w", "Live", r.workspace);
    expect(tools).not.toBeNull();
    const client = new Client({ name: "live-check", version: "1.0.0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(tools!.mcp.url), { requestInit: { headers: tools!.mcp.headers } }));
    const listed = (await client.listTools()).tools;
    // The core set (library_source_get) and the catalogue's find and run; the rest through run.
    expect(listed.map((t) => t.name).sort()).toEqual(["key_find_actions", "key_run_action", "library_source_get"]);
    for (const tool of listed) expect(tool.name).toMatch(/^[a-zA-Z0-9_-]{1,64}$/);
    expect(listed.find((t) => t.name === "library_source_get")?.inputSchema.required).toEqual(["id"]);
    expect(listed.find((t) => t.name === "library_source_get")?.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
    const read = await client.callTool({ name: "library_source_get", arguments: { id: "s1" } });
    expect(read.structuredContent).toEqual({ result: { id: "s1", title: "Attention Is All You Need" } });
    // A write waits on the card; moving to another view withdraws it.
    const write = client.callTool({ name: "library_source_update", arguments: { workspaceId: "w", ids: ["s1"], edit: {} } });
    await expect.poll(() => events.some((e) => e.event.type === "approval.requested")).toBe(true);
    await service.setContext(thread.session.id, 1, { ...context, view: "database" });
    const refused = await write;
    expect(refused.isError).toBe(true);
    expect(JSON.stringify(refused.structuredContent)).toMatch(/declined|view changed/);
    await client.close();
    await tools!.close();
    await expect(fetch(tools!.mcp.url, { method: "POST", headers: { ...tools!.mcp.headers, "Content-Type": "application/json" }, body: "{}" }).catch(() => "closed")).resolves.toBe("closed");
  }, 30_000);
});
