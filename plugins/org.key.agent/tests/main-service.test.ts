// End to end without Electron: the real key-agent-core host, the real bundled
// runtime, and a replay peer standing in for `codex app-server` on PATH.
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { AgentHost } from "../main/host";
import { AgentRuntime, type AgentRuntimeEvent } from "../main/runtime";
import { AgentService, type AgentServiceEvent } from "../main/service";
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

function replay(scenario: string) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "key-agent-service-")));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  const transcript = join(root, "transcript.ndjson");
  copyFileSync(join(fixtures, "codex", `${scenario}.ndjson`), transcript);
  const bin = join(root, "bin"), workspace = join(root, "workspace"), data = join(root, "data");
  for (const dir of [bin, workspace, data]) mkdirSync(dir);
  writeFileSync(join(bin, "codex"), `#!/bin/sh\nexec "${process.execPath}" "${join(fixtures, "replay-peer.mjs")}" --transcript "${transcript}" "$@"\n`);
  chmodSync(join(bin, "codex"), 0o755);
  return { transcript, bin, workspace, data, env: { KEY_AGENT_PATH: `${bin}:${dirname(process.execPath)}`, HOME: root } };
}

function boot(r: ReturnType<typeof replay>) {
  const events: { threadId: string; event: AgentRuntimeEvent | AgentServiceEvent }[] = [];
  const host = new AgentHost(core, r.data);
  let service!: AgentService;
  const runtime = new AgentRuntime(script, { node: process.execPath, env: r.env, onEvent: (event) => void service.onRuntimeEvent(event) });
  service = new AgentService(host, runtime, (event) => events.push(event));
  // The recorded provider sessions pin the exact text sent: no brief or context block.
  service.briefing = false;
  cleanup.push(() => runtime.shutdown(), () => host.shutdown());
  const done = (count: number) => new Promise<void>((resolve, reject) => {
    const started = Date.now();
    const tick = () => {
      if (events.filter((e) => e.event.type === "turn.completed").length >= count) return resolve();
      if (Date.now() - started > 15_000) return reject(new Error(JSON.stringify(events).slice(0, 2000)));
      setTimeout(tick, 20);
    };
    tick();
  });
  return { service, runtime, host, events, done };
}

const prompts = (transcript: string) => readFileSync(transcript, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line))
  .filter((entry) => entry.frame?.method === "turn/start").map((entry) => entry.frame.params.input[0].text as string);

describe.skipIf(agentHostMissing !== null)("AgentService", () => {
  it("runs a thread's turn, records it, and resumes the provider thread after a restart", async () => {
    const r = replay("provider_thread_resume");
    const first = boot(r);
    expect((await first.service.providers()).find((p) => p.id === "codex")).toMatchObject({ available: true, version: "0.156.1" });
    const thread = await first.service.create({
      title: "Resume check", provider: "codex", access: "full", model: "gpt-6-luna", cwd: r.workspace,
      context: { workspaceId: "w", view: "home", documentKind: null, activeResourceId: null, selection: null },
    });
    const [one, two] = prompts(r.transcript);
    await first.service.send(thread.session.id, one);
    await first.done(1);
    await new Promise((resolve) => setTimeout(resolve, 100));
    const recorded = (await first.service.thread(thread.session.id)).entries;
    expect(recorded.map((entry) => entry.type)).toEqual(["thread", "session.ready", "user", "turn.started", "message.completed", "turn.completed"]);
    expect(recorded.find((entry) => entry.type === "message.completed")?.text).toBe("provider thread resume fixture first turn complete");
    expect(first.events.some((e) => e.event.type === "message.delta")).toBe(true);
    await first.runtime.shutdown();
    await first.host.shutdown();

    const second = boot(r);
    expect((await second.service.threads()).map((t) => [t.title, t.provider])).toEqual([["Resume check", "codex"]]);
    await second.service.send(thread.session.id, two);
    await second.done(1);
    await new Promise((resolve) => setTimeout(resolve, 100));
    const resumed = (await second.service.thread(thread.session.id)).entries;
    expect(resumed.filter((entry) => entry.type === "session.ready").map((entry) => entry.nativeId)).toEqual([
      "01a0d5ef-62bd-7c20-861b-0528ff7d86bd", "01a0d5ef-62bd-7c20-861b-0528ff7d86bd",
    ]);
    expect(String(resumed.findLast((entry) => entry.type === "message.completed")?.text)).toMatch(/second turn complete/);
    expect(existsSync(`${r.transcript}.error`)).toBe(false);
  }, 60_000);

  it("refuses an empty message before starting the agent", async () => {
    const r = replay("simple");
    const { service } = boot(r);
    const thread = await service.create({ provider: "codex", access: "ask", cwd: r.workspace, context: { workspaceId: "w", view: "home", documentKind: null, activeResourceId: null, selection: null } });
    await expect(service.send(thread.session.id, "   ")).rejects.toThrow("Write a message first");
    expect((await service.thread(thread.session.id)).running).toBe(false);
  });
});

describe("Key's brief and the context block", () => {
  it("names the view, the open item with its title and the selection", async () => {
    const { contextBlock, contextIds, keyBrief } = await import("../main/brief");
    const context = { workspaceId: "w", view: "source", documentKind: "pdf", activeResourceId: "s1", selection: { resourceIds: ["s1", "s2"], text: "peer effects" } };
    expect(contextIds(context as never)).toEqual(["s1", "s2"]);
    const block = contextBlock(context as never, new Map([["s1", "SHIELD-RT"]]))!;
    expect(block).toContain('open: source s1 "SHIELD-RT"');
    expect(block).toContain("selected: s1 \"SHIELD-RT\"; s2");
    expect(block).toContain('selected text: "peer effects"');
    expect(contextBlock({ workspaceId: "w", view: "home", documentKind: null, activeResourceId: null, selection: null } as never, new Map())).toBeNull();
    // The tools' lines come from org.key.api through its sessions seam, without their heading.
    const brief = keyBrief("Key is a research app; these tools reach the library.\n- Read a source: library_source_text {id}");
    expect(brief).toMatch(/- Read a source: library_source_text/);
    expect(brief).not.toMatch(/these tools reach the library/);
    expect(brief).toMatch(/Do not search the disk/);
    // Without them (org.key.api is off) the brief names no tools and has no empty line.
    expect(keyBrief()).not.toMatch(/library_source_text/);
    expect(keyBrief().split("\n").slice(2).every((line) => line.startsWith("- "))).toBe(true);
    expect(keyBrief()).toMatch(/Do not search the disk/);
  });
});
