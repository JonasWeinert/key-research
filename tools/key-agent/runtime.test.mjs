// Boots the bundled headless runtime as a child process over Key's framed stdio,
// with the agent CLIs replaced by replay peers on PATH. Nothing here needs an
// account, the network, a socket or a UI.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { buildRuntime, RUNTIME_SOURCE } from "./runtime-build.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(HERE, "fixtures");
const SOURCE = process.env.KEY_AGENT_RUNTIME_SOURCE ?? RUNTIME_SOURCE;
let root;
let runtime;

before(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "key-agent-runtime-")));
  runtime = buildRuntime(join(root, "dist"), SOURCE);
});
after(() => rmSync(root, { recursive: true, force: true }));

function fixture(provider, scenario) {
  const directory = mkdtempSync(join(root, `${provider}-${scenario}-`));
  const transcript = join(directory, "transcript.ndjson");
  copyFileSync(join(FIXTURES, provider, `${scenario}.ndjson`), transcript);
  const meta = JSON.parse(readFileSync(transcript, "utf8").split("\n")[0]).metadata;
  const bin = join(directory, "bin");
  const workspace = join(directory, "workspace");
  mkdirSync(bin);
  mkdirSync(workspace);
  const peer = join(FIXTURES, "replay-peer.mjs");
  for (const name of ["codex", "claude", "acp-replay"]) {
    const file = join(bin, name);
    writeFileSync(file, `#!/bin/sh\nexec "${process.execPath}" "${peer}" --transcript "${transcript}" "$@"\n`);
    chmodSync(file, 0o755);
  }
  return { transcript, bin, workspace, home: directory, meta, mismatch: () => (existsSync(`${transcript}.error`) ? readFileSync(`${transcript}.error`, "utf8") : null) };
}

class Runtime {
  constructor(env) {
    this.child = spawn(process.execPath, [runtime.main], { env, stdio: ["pipe", "pipe", "pipe"] });
    this.pending = new Map();
    this.events = [];
    this.waiters = [];
    this.nextId = 1;
    this.stderr = "";
    let buffer = Buffer.alloc(0);
    this.child.stderr.on("data", (chunk) => (this.stderr += chunk));
    this.child.stdout.on("data", (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      while (buffer.length >= 4 && buffer.length >= 4 + buffer.readUInt32LE(0)) {
        const size = buffer.readUInt32LE(0);
        const frame = JSON.parse(buffer.subarray(4, 4 + size).toString());
        buffer = buffer.subarray(4 + size);
        if (frame.id === 0) {
          assert.equal(frame.event, "agent.event");
          this.events.push(frame.result);
          for (const waiter of [...this.waiters]) waiter();
        } else this.pending.get(frame.id)?.(frame);
      }
    });
    this.exited = new Promise((resolve) => this.child.once("exit", resolve));
  }
  write(frame) {
    const body = Buffer.from(JSON.stringify(frame));
    const prefix = Buffer.alloc(4);
    prefix.writeUInt32LE(body.length);
    this.child.stdin.write(Buffer.concat([prefix, body]));
  }
  raw(command, args = {}) {
    const id = this.nextId++;
    return new Promise((resolve) => {
      this.pending.set(id, resolve);
      this.write({ id, command, args, headers: { "x-key-class": "interactive" }, binaryLength: 0 });
    });
  }
  async call(command, args = {}) {
    const reply = await this.raw(command, args);
    if (!reply.ok) throw new Error(reply.error);
    return reply.result;
  }
  /** Resolves with the first event (from `from` on) that satisfies `test`. */
  waitFor(test, from = 0, ms = 15_000) {
    return new Promise((resolve, reject) => {
      const check = () => {
        const found = this.events.slice(from).find(test);
        if (!found) return false;
        this.waiters = this.waiters.filter((waiter) => waiter !== check);
        clearTimeout(timer);
        resolve(found);
        return true;
      };
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((waiter) => waiter !== check);
        reject(new Error(`timed out; events: ${JSON.stringify(this.events.slice(from)).slice(0, 2000)}\n${this.stderr}`));
      }, ms);
      if (!check()) this.waiters.push(check);
    });
  }
  async close() {
    this.child.stdin.end();
    return this.exited;
  }
}

function boot(f, extra = {}) {
  // Only the fakes: node's own bin directory may hold a real codex or claude.
  return new Runtime({ PATH: `${f.bin}:${dirname(process.execPath)}:/usr/bin:/bin`, HOME: f.home, KEY_AGENT_PATH: f.bin, ...extra });
}

const turnDone = (sessionId) => (event) => event.type === "turn.completed" && event.sessionId === sessionId;
const text = (events, sessionId) =>
  events.filter((event) => event.type === "message.completed" && event.sessionId === sessionId).map((event) => event.text).join("\n");

async function start(rt, f, provider, sessionId, extra = {}) {
  return rt.call("session.start", {
    sessionId,
    provider,
    cwd: f.workspace,
    title: "Replay",
    access: f.meta.keyAccess,
    ...(f.meta.keyModel ? { model: f.meta.keyModel } : {}),
    ...(provider === "acp" ? { command: ["acp-replay"] } : {}),
    ...extra,
  });
}

async function finish(rt, f, sessionId) {
  await rt.call("session.stop", { sessionId });
  assert.equal(f.mismatch(), null);
  assert.equal(await rt.close(), 0);
}

const prompt = (f, index = 0) => {
  const lines = readFileSync(f.transcript, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
  const prompts = lines.filter((entry) => entry.type === "expect_outbound").map((entry) => entry.frame).flatMap((frame) =>
    frame.method === "turn/start" ? [frame.params.input[0].text] : frame.method === "session/prompt" ? [frame.params.prompt[0].text] : frame.type === "user" ? [frame.message.content] : [],
  );
  return prompts[index];
};

describe("runtime protocol", () => {
  it("lists the installed agent tools and rejects malformed requests", async () => {
    const f = fixture("codex", "simple");
    const rt = boot(f);
    const caps = await rt.call("runtime.capabilities");
    assert.equal(caps.protocolVersion, 1);
    const byId = Object.fromEntries(caps.providers.map((provider) => [provider.id, provider]));
    assert.equal(byId.codex.available, true);
    assert.equal(byId.codex.version, "0.156.1");
    assert.equal(byId.codex.path, join(f.bin, "codex"));
    assert.equal(byId.claude.available, true);
    assert.equal(byId.acp.available, true);
    assert.match((await rt.raw("bogus")).error, /Unknown command/);
    assert.match((await rt.raw("session.start", { sessionId: "../x", provider: "codex", cwd: "/", title: "x" })).error, /Invalid session id/);
    assert.match((await rt.raw("session.start", { sessionId: "s", provider: "codex", cwd: "relative", title: "x" })).error, /absolute/);
    assert.match((await rt.raw("turn.send", { sessionId: "missing", text: "hi" })).error, /No running agent session/);
    assert.match((await rt.raw("providers.detect", { extra: 1 })).error, /Unknown argument/);
    assert.equal(await rt.close(), 0);
  });

  it("explains how to install a missing tool", async () => {
    const f = fixture("codex", "simple");
    rmSync(join(f.bin, "codex"));
    rmSync(join(f.bin, "claude"));
    const rt = boot(f);
    const providers = await rt.call("providers.detect");
    const codex = providers.find((provider) => provider.id === "codex");
    assert.equal(codex.available, false);
    assert.match(codex.install.command, /@openai\/codex/);
    assert.match(providers.find((provider) => provider.id === "claude").install.url, /claude-code/);
    assert.match((await rt.raw("session.start", { sessionId: "s", provider: "codex", cwd: f.workspace, title: "x" })).error, /not installed/);
    assert.equal(await rt.close(), 0);
  });
});

describe("Codex replay (codex app-server)", () => {
  it("streams a prompt's response", async () => {
    const f = fixture("codex", "simple");
    const rt = boot(f);
    const ready = await start(rt, f, "codex", "c1");
    assert.equal(ready.nativeId, "01a0d5eb-f0c0-7481-a417-5e8871805cbc");
    await rt.call("turn.send", { sessionId: "c1", text: prompt(f) });
    const done = await rt.waitFor(turnDone("c1"));
    assert.equal(done.status, "completed");
    const deltas = rt.events.filter((event) => event.type === "message.delta").map((event) => event.text).join("");
    assert.equal(deltas, "fixture simple ok");
    assert.equal(text(rt.events, "c1"), "fixture simple ok");
    assert.ok(rt.events.some((event) => event.type === "turn.started"));
    await finish(rt, f, "c1");
  });

  it("routes a command approval to Key and continues when allowed", async () => {
    const f = fixture("codex", "tool_call_read_only_on_request");
    const rt = boot(f);
    await start(rt, f, "codex", "c2");
    await rt.call("turn.send", { sessionId: "c2", text: prompt(f) });
    const request = await rt.waitFor((event) => event.type === "approval.requested");
    assert.equal(request.kind, "command");
    assert.match(request.title, /printf/);
    assert.match(request.detail, /May I create/);
    await assert.rejects(rt.call("approval.respond", { sessionId: "c2", requestId: "nope", decision: "allow" }), /no longer pending/);
    await rt.call("approval.respond", { sessionId: "c2", requestId: request.requestId, decision: "allow" });
    const done = await rt.waitFor(turnDone("c2"));
    assert.equal(done.status, "completed");
    assert.ok(rt.events.some((event) => event.type === "tool.completed" && event.status === "completed"));
    assert.match(text(rt.events, "c2"), /codex app-server approval fixture/);
    await finish(rt, f, "c2");
  });

  it("interrupts a running turn", async () => {
    const f = fixture("codex", "turn_interrupt");
    const rt = boot(f);
    await start(rt, f, "codex", "c3");
    await rt.call("turn.send", { sessionId: "c3", text: prompt(f) });
    await rt.waitFor((event) => event.type === "turn.started");
    await rt.call("turn.interrupt", { sessionId: "c3" });
    assert.equal((await rt.waitFor(turnDone("c3"))).status, "interrupted");
    await finish(rt, f, "c3");
  });

  it("resumes a thread in a fresh app-server process", async () => {
    const f = fixture("codex", "provider_thread_resume");
    const rt = boot(f);
    const first = await start(rt, f, "codex", "c4");
    await rt.call("turn.send", { sessionId: "c4", text: prompt(f, 0) });
    assert.equal((await rt.waitFor(turnDone("c4"))).status, "completed");
    await rt.call("session.stop", { sessionId: "c4" });
    const mark = rt.events.length;
    const second = await start(rt, f, "codex", "c4", { resume: first.nativeId });
    assert.equal(second.nativeId, first.nativeId);
    await rt.call("turn.send", { sessionId: "c4", text: prompt(f, 1) });
    assert.equal((await rt.waitFor(turnDone("c4"), mark)).status, "completed");
    assert.match(text(rt.events.slice(mark), "c4"), /second turn complete/);
    await finish(rt, f, "c4");
  });
});

describe("Claude Code replay (claude CLI stream-json)", () => {
  it("streams a prompt's response", async () => {
    const f = fixture("claude", "simple");
    const rt = boot(f);
    await start(rt, f, "claude", "a1");
    await rt.call("turn.send", { sessionId: "a1", text: prompt(f) });
    assert.equal((await rt.waitFor(turnDone("a1"))).status, "completed");
    assert.equal(text(rt.events, "a1"), "fixture simple ok");
    await finish(rt, f, "a1");
  });

  it("denies a write through Key's approval and reports it declined", async () => {
    const f = fixture("claude", "tool_call_denied_write");
    const rt = boot(f);
    await start(rt, f, "claude", "a2");
    await rt.call("turn.send", { sessionId: "a2", text: prompt(f) });
    const request = await rt.waitFor((event) => event.type === "approval.requested");
    assert.equal(request.kind, "fileChange");
    assert.match(request.title, /Write .*claude-denied-write\.txt/);
    assert.ok(rt.events.some((event) => event.type === "diff" && /\+approval fixture/.test(event.patch)));
    await rt.call("approval.respond", { sessionId: "a2", requestId: request.requestId, decision: "deny" });
    assert.equal((await rt.waitFor(turnDone("a2"))).status, "completed");
    assert.ok(rt.events.some((event) => event.type === "tool.completed" && event.status === "declined"));
    assert.match(text(rt.events, "a2"), /write permission denied/);
    await finish(rt, f, "a2");
  });

  it("allows a command through Key's approval", async () => {
    const f = fixture("claude", "tool_call_allowed");
    const rt = boot(f);
    await start(rt, f, "claude", "a3");
    await rt.call("turn.send", { sessionId: "a3", text: prompt(f) });
    const request = await rt.waitFor((event) => event.type === "approval.requested");
    assert.equal(request.kind, "command");
    await rt.call("approval.respond", { sessionId: "a3", requestId: request.requestId, decision: "allow" });
    assert.equal((await rt.waitFor(turnDone("a3"))).status, "completed");
    assert.ok(rt.events.some((event) => event.type === "tool.completed" && event.status === "completed"));
    await finish(rt, f, "a3");
  });

  it("interrupts a running turn", async () => {
    const f = fixture("claude", "turn_interrupt");
    const rt = boot(f);
    await start(rt, f, "claude", "a4");
    await rt.call("turn.send", { sessionId: "a4", text: prompt(f) });
    await rt.call("turn.interrupt", { sessionId: "a4" });
    assert.equal((await rt.waitFor(turnDone("a4"))).status, "interrupted");
    await finish(rt, f, "a4");
  });

  it("resumes the session by id in a new CLI process", async () => {
    const f = fixture("claude", "idle_resume");
    const rt = boot(f);
    await start(rt, f, "claude", "a5");
    await rt.call("turn.send", { sessionId: "a5", text: prompt(f, 0) });
    assert.equal((await rt.waitFor(turnDone("a5"))).status, "completed");
    await rt.call("session.stop", { sessionId: "a5" });
    const mark = rt.events.length;
    const resumed = await start(rt, f, "claude", "a5", { resume: "1d1e5e55-1041-4e40-8e40-000000000001" });
    assert.equal(resumed.nativeId, "1d1e5e55-1041-4e40-8e40-000000000001");
    await rt.call("turn.send", { sessionId: "a5", text: prompt(f, 1) });
    assert.equal((await rt.waitFor(turnDone("a5"), mark)).status, "completed");
    assert.match(text(rt.events.slice(mark), "a5"), /second turn complete/);
    await finish(rt, f, "a5");
  });
});

describe("ACP replay (JSON-RPC over stdio)", () => {
  it("negotiates, creates a session and streams a prompt", async () => {
    const f = fixture("acp", "simple");
    const rt = boot(f);
    const ready = await start(rt, f, "acp", "p1");
    assert.equal(ready.nativeId, "grok-replay-session-1");
    await rt.call("turn.send", { sessionId: "p1", text: prompt(f) });
    assert.equal((await rt.waitFor(turnDone("p1"))).status, "completed");
    assert.equal(text(rt.events, "p1"), "fixture simple ok");
    assert.ok(rt.events.some((event) => event.type === "reasoning.delta"));
    await finish(rt, f, "p1");
  });

  it("answers a permission request with the agent's allow option", async () => {
    const f = fixture("acp", "tool_call_read_only_on_request");
    const rt = boot(f);
    await start(rt, f, "acp", "p2");
    await rt.call("turn.send", { sessionId: "p2", text: prompt(f) });
    const request = await rt.waitFor((event) => event.type === "approval.requested");
    assert.equal(request.kind, "command");
    assert.equal(request.title, "Write probe file");
    await rt.call("approval.respond", { sessionId: "p2", requestId: request.requestId, decision: "allow" });
    assert.equal((await rt.waitFor(turnDone("p2"))).status, "completed");
    assert.ok(rt.events.some((event) => event.type === "tool.completed" && event.status === "completed"));
    await finish(rt, f, "p2");
  });

  it("cancels a running prompt", async () => {
    const f = fixture("acp", "turn_interrupt");
    const rt = boot(f);
    await start(rt, f, "acp", "p3");
    await rt.call("turn.send", { sessionId: "p3", text: prompt(f) });
    await rt.call("turn.interrupt", { sessionId: "p3" });
    assert.equal((await rt.waitFor(turnDone("p3"))).status, "interrupted");
    await finish(rt, f, "p3");
  });

  it("reconnects to a session in a new agent process", async () => {
    const f = fixture("acp", "reconnect");
    const rt = boot(f);
    const first = await start(rt, f, "acp", "p4");
    await rt.call("turn.send", { sessionId: "p4", text: prompt(f) });
    assert.equal((await rt.waitFor(turnDone("p4"))).status, "completed");
    await rt.call("session.stop", { sessionId: "p4" });
    const mark = rt.events.length;
    const again = await start(rt, f, "acp", "p4", { resume: first.nativeId });
    assert.equal(again.nativeId, first.nativeId);
    await rt.call("turn.send", { sessionId: "p4", text: prompt(f) });
    assert.equal((await rt.waitFor(turnDone("p4"), mark)).status, "completed");
    await finish(rt, f, "p4");
  });
});

describe("runtime bundle", () => {
  it("contains only the audited third-party package and ships its licences", () => {
    assert.deepEqual(runtime.packages, ["effect"]);
    assert.match(readFileSync(join(dirname(runtime.main), "LICENSE.effect"), "utf8"), /MIT License/);
    assert.match(readFileSync(join(dirname(runtime.main), "LICENSE"), "utf8"), /T3 Tools Inc\./);
    const bundle = readFileSync(runtime.main, "utf8");
    assert.doesNotMatch(bundle, /t3code|T3 Code|@t3tools|claude-agent-sdk|@anthropic-ai/);
  });
});

// Model and command lists, provider slash commands, rewinds and file snapshots.
function fakeClaude() {
  const f = fixture("claude", "simple");
  const peer = join(FIXTURES, "fake-claude.mjs");
  const log = join(f.home, "claude-args.ndjson");
  writeFileSync(join(f.bin, "claude"), `#!/bin/sh\nFAKE_CLAUDE_LOG="${log}" exec "${process.execPath}" "${peer}" "$@"\n`);
  chmodSync(join(f.bin, "claude"), 0o755);
  return { ...f, argv: () => readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) };
}

describe("provider lists, slash commands, rewind and snapshots", () => {
  it("lists Claude Code's own models and commands from its CLI", async () => {
    const f = fakeClaude();
    const rt = boot(f);
    const catalog = await rt.call("providers.catalog", { provider: "claude", cwd: f.workspace });
    assert.deepEqual(catalog.models.map((model) => [model.id, model.label, model.isDefault]), [["default", "Default (recommended)", true], ["sonnet", "Sonnet", false]]);
    assert.deepEqual(catalog.commands.map((command) => command.name), ["compact", "review"]);
    assert.equal(catalog.commands[0].hint, "<instructions>");
    assert.equal(catalog.rewind, true);
    assert.equal((await rt.call("providers.catalog", { provider: "acp", cwd: f.workspace })).rewind, false);
    assert.equal(await rt.close(), 0);
  });

  it("keeps a file's contents before Claude Code writes it, forwards slash commands and rewinds by forking", async () => {
    const f = fakeClaude();
    const snapshots = join(f.home, "snapshots");
    writeFileSync(join(f.workspace, "note.txt"), "original\n");
    const rt = boot(f);
    await start(rt, f, "claude", "k1", { snapshots });
    const catalog = await rt.waitFor((event) => event.type === "session.catalog");
    assert.deepEqual(catalog.commands.map((command) => command.name), ["compact", "review"]);
    await rt.call("turn.send", { sessionId: "k1", text: "/compact keep the plan" });
    const done = await rt.waitFor(turnDone("k1"));
    assert.equal(done.checkpoint, "assistant-1");
    assert.match(text(rt.events, "k1"), /echo \/compact keep the plan/);
    const snap = rt.events.find((event) => event.type === "file.snapshot");
    assert.equal(snap.itemId, "tool-1");
    assert.equal(snap.path, join(f.workspace, "note.txt"));
    assert.equal(snap.existed, true);
    assert.equal(readFileSync(join(snapshots, `${snap.snapshot}.bin`), "utf8"), "original\n");
    assert.equal(JSON.parse(readFileSync(join(snapshots, `${snap.snapshot}.json`), "utf8")).path, join(f.workspace, "note.txt"));
    assert.equal(readFileSync(join(f.workspace, "note.txt"), "utf8"), "written by turn 1\n");
    const first = f.argv()[0];
    await rt.call("session.stop", { sessionId: "k1" });
    const nativeId = first[first.indexOf("--session-id") + 1];
    const forked = await start(rt, f, "claude", "k1", { resume: nativeId, rewind: { beforeTurnId: "t2", checkpoint: "assistant-1" } });
    assert.notEqual(forked.nativeId, nativeId);
    const args = f.argv().at(-1);
    assert.deepEqual(args.slice(args.indexOf("--resume"), args.indexOf("--resume") + 5), ["--resume", nativeId, "--fork-session", "--resume-session-at", "assistant-1"]);
    assert.equal(args[args.indexOf("--session-id") + 1], forked.nativeId);
    await rt.call("session.stop", { sessionId: "k1" });
    const fresh = await start(rt, f, "claude", "k1", { resume: nativeId, rewind: { beforeTurnId: "t1", checkpoint: null } });
    const again = f.argv().at(-1);
    assert.ok(!again.includes("--resume"));
    assert.equal(again[again.indexOf("--session-id") + 1], fresh.nativeId);
    await rt.call("session.stop", { sessionId: "k1" });
    assert.match((await rt.raw("session.start", { sessionId: "k2", provider: "claude", cwd: f.workspace, title: "x", rewind: { beforeTurnId: "t" } })).error, /checkpoint|resume/);
    assert.equal(await rt.close(), 0);
  });

  it("rewinds a Codex thread with thread/revert before the edited turn", async () => {
    const f = fixture("codex", "provider_thread_resume");
    const lines = readFileSync(f.transcript, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
    const asked = lines.findIndex((entry) => entry.frame?.method === "thread/resume");
    const resumed = lines.findIndex((entry, index) => index > asked && entry.type === "emit_inbound" && entry.frame.result?.thread);
    const thread = lines[resumed].frame.result.thread;
    lines.splice(resumed + 1, 0,
      { type: "expect_outbound", label: "thread/revert", frame: { id: "<id:revert>", method: "thread/revert", params: { threadId: thread.id, beforeTurnId: "turn-to-drop" } } },
      { type: "emit_inbound", label: "thread/revert", frame: { id: "<id:revert>", result: { thread } } });
    writeFileSync(f.transcript, `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`);
    const rt = boot(f);
    const first = await start(rt, f, "codex", "c9");
    await rt.call("turn.send", { sessionId: "c9", text: prompt(f, 0) });
    await rt.waitFor(turnDone("c9"));
    await rt.call("session.stop", { sessionId: "c9" });
    const mark = rt.events.length;
    const second = await start(rt, f, "codex", "c9", { resume: first.nativeId, rewind: { beforeTurnId: "turn-to-drop", checkpoint: null } });
    assert.equal(second.nativeId, first.nativeId);
    await rt.call("turn.send", { sessionId: "c9", text: prompt(f, 1) });
    assert.equal((await rt.waitFor(turnDone("c9"), mark)).status, "completed");
    await finish(rt, f, "c9");
  });

  it("works out Codex's lists, slash commands and the file before a change", async () => {
    const lib = await import(runtime.lib);
    assert.deepEqual(lib.codexModels([{ id: "a", model: "gpt-a", displayName: "GPT A", description: "Fast", hidden: false, isDefault: true }, { id: "h", model: "hidden", hidden: true }]), [{ id: "gpt-a", label: "GPT A", description: "Fast", isDefault: true }]);
    assert.deepEqual(lib.codexCommands([{ name: "lint", path: "/s/lint", description: "Lint" }]).map((c) => c.name), ["compact", "review", "lint"]);
    assert.deepEqual(lib.slashCommand("/review  the parser"), { name: "review", rest: "the parser" });
    assert.equal(lib.slashCommand("not /a command"), null);
    const diff = "@@ -1,3 +1,3 @@\n one\n-two\n+TWO\n three\n";
    assert.deepEqual(lib.codexBefore({ kind: { type: "update" }, diff }, "one\nTWO\nthree\n"), { contents: "one\ntwo\nthree\n" });
    assert.deepEqual(lib.codexBefore({ kind: { type: "add" }, diff: "new" }, "new"), { contents: null });
    assert.deepEqual(lib.codexBefore({ kind: { type: "delete" }, diff: "gone\n" }, null), { contents: "gone\n" });
    assert.equal(lib.codexBefore({ kind: { type: "update" }, diff }, "something else\n"), null);
    assert.deepEqual(lib.acpModels([{ category: "model", type: "select", configId: "model", currentValue: "m1", options: [{ group: "g", name: "G", options: [{ value: "m1", name: "M1" }, { value: "m2", name: "M2" }] }] }]).models.map((m) => [m.id, m.isDefault]), [["m1", true], ["m2", false]]);
    assert.deepEqual(lib.acpCommands([{ name: "plan", description: "Plan", input: { type: "text", hint: "goal" } }]), [{ name: "plan", description: "Plan", hint: "goal" }]);
  });
});

