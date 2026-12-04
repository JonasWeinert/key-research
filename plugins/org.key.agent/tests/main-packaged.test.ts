// Item 17: the agent as packaging lays it out. The resources electron-builder copies
// (package.json build.extraResources) are staged into a Resources folder, then the app's own
// code runs them as the packaged app does: key-agent-host from backend/, and the runtime from
// key-agent/ under Electron's binary in Node mode (ELECTRON_RUN_AS_NODE, no window, no Dock),
// with a replay peer standing in for `codex`. A debug key-agent-host stands in for the release
// one when no release build exists (agents build debug only).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { AgentHost } from "../main/host";
import { AgentRuntime, runtimeScript, type AgentRuntimeEvent } from "../main/runtime";
import { agentHostBinary, agentHostMissing } from "./agent-host-binary";

const repo = resolve(import.meta.dirname, "../../..");
const app = resolve(repo, "apps/key-office/apps/key");
const electron = join(app, "../../node_modules/electron/dist/Electron.app/Contents/MacOS/Electron");
const debugHost = agentHostBinary;
const fixtures = join(repo, "tools/key-agent/fixtures");
type Resource = { from: string; to: string; filter?: string[] };
const resources = (JSON.parse(readFileSync(join(app, "package.json"), "utf8")).build.extraResources as Resource[]).filter((r) => /key-agent/.test(r.to));

let root = "";
let staged = "";
beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "key-agent-packaged-")));
  staged = join(root, "Resources");
  // What build-backend.mjs builds for packaging: the runtime bundle (the host is cargo's).
  const built = spawnSync(process.execPath, [join(repo, "tools/key-agent/runtime-build.mjs"), join(repo, "target/key-agent-runtime")], { encoding: "utf8" });
  if (built.status !== 0) throw new Error(built.stderr);
  for (const resource of resources) {
    let from = resolve(app, resource.from);
    if (!existsSync(from) && from.endsWith("release/key-agent-host")) from = debugHost;
    const to = join(staged, resource.to);
    mkdirSync(dirname(to), { recursive: true });
    if (resource.filter) {
      mkdirSync(to);
      for (const name of readdirSync(from)) if (resource.filter.some((f) => (f.endsWith("*") ? name.startsWith(f.slice(0, -1)) : name === f))) cpSync(join(from, name), join(to, name));
    } else cpSync(from, to);
  }
}, 120_000);
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe.skipIf(!existsSync(electron) || agentHostMissing !== null)("packaged agent", () => {
  it("ships the host, the runtime and its licences, and nothing else of the runtime build", () => {
    expect(resources.map((r) => r.to).sort()).toEqual(["backend/key-agent-host", "key-agent"]);
    expect(readdirSync(join(staged, "key-agent")).sort()).toEqual(["LICENSE", "LICENSE.effect", "key-agent-runtime.mjs"]);
    expect(readFileSync(join(staged, "key-agent/LICENSE"), "utf8")).toMatch(/Copyright \(c\) 2026 T3 Tools Inc\./);
    expect(readFileSync(join(staged, "key-agent/LICENSE.effect"), "utf8")).toMatch(/MIT License/);
    expect(readFileSync(join(staged, "key-agent/key-agent-runtime.mjs"), "utf8")).not.toMatch(/@anthropic-ai\//);
  });

  it("runs the packaged host and runtime headless with a fake agent CLI", async () => {
    const home = join(root, "home"), bin = join(home, "bin"), workspace = join(home, "workspace");
    for (const dir of [bin, workspace]) mkdirSync(dir, { recursive: true });
    const transcript = join(home, "transcript.ndjson");
    cpSync(join(fixtures, "codex/simple.ndjson"), transcript);
    writeFileSync(join(bin, "codex"), `#!/bin/sh\nexec "${process.execPath}" "${join(fixtures, "replay-peer.mjs")}" --transcript "${transcript}" "$@"\n`);
    chmodSync(join(bin, "codex"), 0o755);

    const core = new AgentHost(join(staged, "backend/key-agent-host"), join(home, "data"));
    const events: AgentRuntimeEvent[] = [];
    const runtime = new AgentRuntime(runtimeScript(true, staged, "/nonexistent"), {
      node: electron, env: { KEY_AGENT_PATH: `${bin}:${dirname(process.execPath)}`, HOME: home }, onEvent: (event) => events.push(event),
    });
    try {
      expect(await core.invoke("agent.capabilities", {})).toMatchObject({ protocolVersion: 1, features: expect.arrayContaining(["grants", "transcripts"]) });
      const codex = (await runtime.invoke("providers.detect", {})).find((p) => p.id === "codex");
      expect(codex).toMatchObject({ available: true, version: "0.156.1" });
      await runtime.invoke("session.start", { sessionId: "packaged", provider: "codex", cwd: workspace, title: "Smoke", access: "full", model: "gpt-6-luna" });
      await runtime.invoke("turn.send", { sessionId: "packaged", text: "Respond with the following text: fixture simple ok" });
      await expect.poll(() => events.find((e) => e.type === "turn.completed"), { timeout: 15_000 }).toBeTruthy();
      expect(events.find((e) => e.type === "message.completed")).toMatchObject({ text: "fixture simple ok" });
      expect(existsSync(`${transcript}.error`) ? readFileSync(`${transcript}.error`, "utf8") : null).toBeNull();
    } finally {
      await runtime.shutdown();
      await core.shutdown();
    }
  }, 60_000);
});
