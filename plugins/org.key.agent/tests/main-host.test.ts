import { afterEach, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, resolve, join } from "node:path";
import { AgentHost } from "../main/host";
import type { AgentApprovalCall, AgentContext, AgentDiscovery } from "../main/protocol";

const repo = resolve(import.meta.dirname, "../../..");
const binary = join(process.env.CARGO_TARGET_DIR ?? join(repo, "target"), "debug/key-agent-host");

/** Builds key-agent-host when this checkout has not (a fresh worktree); without cargo, or
 *  when the build fails, the tests that need it are skipped and say why. */
function ensureHost(): string | null {
  if (existsSync(binary)) return null;
  const built = spawnSync("cargo", ["build", "--offline", "--manifest-path", join(repo, "plugins/org.key.agent/crates/key-agent-core/Cargo.toml"), "--bin", "key-agent-host"], {
    encoding: "utf8", env: { ...process.env, CARGO_TARGET_DIR: dirname(dirname(binary)) }, timeout: 15 * 60_000,
  });
  if (built.error) return `cargo is not available (${built.error.message})`;
  if (built.status !== 0 || !existsSync(binary)) return `cargo could not build key-agent-host: ${(built.stderr ?? "").trim().split("\n").at(-1) ?? ""}`;
  return null;
}
const missingHost = ensureHost();
const hosts: AgentHost[] = [];
const folders: string[] = [];
function folder() { const value = mkdtempSync(join(tmpdir(), "key-agent-supervisor-")); folders.push(value); return value; }
function host(executable: string, directory: string, options?: ConstructorParameters<typeof AgentHost>[2]) {
  const value = new AgentHost(executable, directory, options); hosts.push(value); return value;
}
afterEach(async () => { await Promise.all(hosts.splice(0).map((value) => value.shutdown())); for (const path of folders.splice(0)) rmSync(path, { recursive: true, force: true }); });
const context: AgentContext = { workspaceId: "w", view: "document", documentKind: "docx", activeResourceId: "doc-1", selection: null };

describe("AgentHost headless supervision", () => {
  it.skipIf(missingHost)(`uses the real RustHost frames for sessions, events, discovery, approvals and restart${missingHost ? ` (skipped: ${missingHost})` : ""}`, async () => {
    const directory = folder();
    const events: string[] = [];
    const engine = host(binary, directory, { onEvent: (name) => events.push(name) });
    expect(engine.available()).toBe(true); expect(engine.running()).toBe(false);
    expect(await engine.invoke("agent.capabilities", {})).toMatchObject({ protocolVersion: 1, engineAvailable: false, providers: [] });
    expect(engine.running()).toBe(true);
    const session = await engine.invoke("sessions.open", { sessionId: "s", title: "Research", context, grant: { workspaceId: "w", actions: ["text.insert"], allowMutations: true } });
    expect(session.contextRevision).toBe(1);
    await expect(engine.invoke("tools.list", { sessionId: "s" })).rejects.toThrow("catalogue");
    const discovery: AgentDiscovery = JSON.parse(readFileSync(join(repo, "plugins/org.key.agent/crates/key-agent-core/tests/fixtures/discovery.json"), "utf8"));
    await engine.invoke("catalogue.set", { discovery });
    expect((await engine.invoke("tools.list", { sessionId: "s" })).map((tool) => tool.name)).toEqual(["text.insert"]);
    const call: AgentApprovalCall = { sessionId: "s", approvalId: "a", contextRevision: 1, action: "text.insert", arguments: { doc: 1, text: "Hello" } };
    expect((await engine.invoke("approvals.request", call)).status).toBe("pending");
    expect((await engine.invoke("approvals.resolve", { sessionId: "s", approvalId: "a", contextRevision: 1, decision: "allowOnce" })).status).toBe("allowed");
    expect((await engine.invoke("approvals.consume", call)).status).toBe("consumed");
    await expect(engine.invoke("approvals.consume", call)).rejects.toThrow("unconsumed");
    const next = await engine.invoke("context.set", { sessionId: "s", expectedRevision: 1, context: { ...context, view: "library" } });
    expect(next.contextRevision).toBe(2);
    expect(events).toContain("agent.sessionOpened"); expect(events).toContain("agent.contextChanged");
    expect(events).toContain("agent.approvalRequested"); expect(events).toContain("agent.toolsChanged");
    expect(await engine.shutdown()).toBe(true); expect(engine.running()).toBe(false);
    await expect(engine.invoke("sessions.list", {})).rejects.toThrow("stopped");
    const restarted = host(binary, directory);
    expect((await restarted.invoke("sessions.read", { sessionId: "s" })).contextRevision).toBe(2);
    await expect(restarted.invoke("tools.list", { sessionId: "s" })).rejects.toThrow("catalogue");
  });
  it("restarts after a failed child and sends the trusted prelude again", async () => {
    const directory = folder(); const script = join(directory, "fixture.cjs");
    writeFileSync(script, `
const fs = require("node:fs"), path = require("node:path");
const marker = path.join(process.argv.at(-1), "started");
let chunks = Buffer.alloc(0), configured = false;
function send(value) { const data = Buffer.from(JSON.stringify(value)); const prefix = Buffer.alloc(4); prefix.writeUInt32LE(data.length); process.stdout.write(Buffer.concat([prefix,data])); }
process.stdin.on("data", chunk => {
  chunks = Buffer.concat([chunks, chunk]);
  while (chunks.length >= 4 && chunks.length >= 4 + chunks.readUInt32LE()) {
    const size = chunks.readUInt32LE(), request = JSON.parse(chunks.subarray(4,4+size)); chunks = chunks.subarray(4+size);
    if (request.command === "catalogue.set") configured = true;
    if (request.command === "agent.capabilities" && !fs.existsSync(marker)) { fs.writeFileSync(marker,"once"); process.exit(7); }
    send({id:request.id,ok:true,result:request.command === "agent.capabilities" ? {protocolVersion:1,engineAvailable:false,providers:[],features:configured ? ["configured"] : []} : {},binaryLength:0});
  }
});`);
    const exits: Error[] = [];
    const engine = host(process.execPath, directory, { argsPrefix: [script], prelude: () => [{ command: "catalogue.set", args: { discovery: { version: 1, actions: [] } } }], onExit: (error) => exits.push(error) });
    await expect(engine.invoke("agent.capabilities", {})).rejects.toThrow();
    expect(exits).toHaveLength(1); expect(engine.running()).toBe(false);
    expect((await engine.invoke("agent.capabilities", {})).features).toEqual(["configured"]);
  });
  it("handles missing hosts and rejects an implicit data path without starting anything", async () => {
    const engine = host(join(folder(), "missing"), folder());
    await expect(engine.invoke("agent.capabilities", {})).rejects.toThrow("not built");
    expect(engine.running()).toBe(false); expect(await engine.shutdown()).toBe(true);
    expect(() => new AgentHost(binary, "relative")).toThrow("absolute");
  });
});
