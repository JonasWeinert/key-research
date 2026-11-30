import { readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AiService } from "./ai/service";
import { WorkspaceActions, requireWorkspaceActionOwner } from "./actions-workspace";
import { ActionCatalogueService } from "./actions";
import type { Registry } from "./workspaces";
import type { ActionCatalogue } from "../shared/actions";

const catalogue = (): ActionCatalogue => JSON.parse(readFileSync(new URL("../../../../../../crates/key-actions/fixtures/main.json", import.meta.url), "utf8"));
const commands: Record<string, string> = { "workspace.fill.start": "fill_start", "workspace.fill.pause": "fill_pause", "workspace.fill.resume": "fill_resume", "workspace.fill.cancel": "fill_cancel", "workspace.fill.active": "fill_active" };
const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });
async function fixture(configured = true) {
  const root = await mkdtemp(join(tmpdir(), "key-fill-actions-")), settingsPath = join(root, "ai.json");
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  if (configured) await writeFile(settingsPath, JSON.stringify({ version: 2, provider: "custom", providers: { custom: { baseUrl: "https://fixture.invalid/v1", model: "fixture-model" } } }));
  const runs = new Map<string, any>(), claimed = new Set<string>(), candidates = new Map<string, any[]>();
  const key = (ws: string, id: string) => `${ws}:${id}`;
  const calls: { command: string; args: any; workspaceId: string }[] = [], events: { event: string; value: any }[] = [];
  const invoke = vi.fn(async (command: string, args: any, workspaceId: string): Promise<any> => {
    calls.push({ command, args: structuredClone(args), workspaceId });
    if (command === "actions_main_list") return catalogue();
    if (command === "actions_main_prepare") {
      const { workspaceId: ws, ...fields } = args.params;
      return { ok: true, result: { workspaceId: ws, command: commands[args.action], args: fields } };
    }
    if (command === "store_fill_auto_candidates") return structuredClone(candidates.get(workspaceId) ?? []);
    if (command === "store_fill_run_create") {
      const run = { id: "run", status: "running", recipe: args.recipe, provider: args.provider, model: args.model, sample: args.sample, auto: args.auto, again: args.again, total: 1, done: 0, tokensIn: 0, tokensOut: 0 };
      runs.set(key(workspaceId, run.id), run); return structuredClone(run);
    }
    if (command === "store_fill_runs") return [...runs.entries()].filter(([id]) => id.startsWith(`${workspaceId}:`)).map(([, run]) => structuredClone(run));
    const run = runs.get(key(workspaceId, args.runId));
    if (!run) throw Error("Run not found");
    if (command === "store_fill_run") return { run: structuredClone(run) };
    if (command === "store_fill_run_next") {
      if (run.recipe.method === "rule") { run.status = "done"; run.done = 1; return { requests: [], status: "done" }; }
      if (claimed.has(key(workspaceId, run.id))) return { requests: [], status: run.status };
      claimed.add(key(workspaceId, run.id));
      return { requests: [{ sourceId: "source", system: "System", prompt: "Evidence", maxTokens: 20 }], status: "running" };
    }
    if (command === "store_fill_run_answer") { Object.assign(run, { status: "done", done: 1, tokensIn: args.tokensIn, tokensOut: args.tokensOut }); return { status: run.status }; }
    if (command === "store_fill_run_status") { run.status = args.status; return structuredClone(run); }
    throw Error(`Unexpected fixture command: ${command}`);
  });
  const fetch = vi.fn(async (_url: string, _options: RequestInit) => new Response(JSON.stringify({ choices: [{ message: { content: '{"value":false}' } }], usage: { prompt_tokens: 7, completion_tokens: 2 } }), { status: 200, headers: { "content-type": "application/json" } }));
  const ai = new AiService({ settingsPath, secrets: () => undefined, invoke, emit: (event, value) => events.push({ event, value }), fetch, noTimers: true });
  const refreshWorkspaces = vi.fn(), launcherChanged = vi.fn();
  const main = new WorkspaceActions({ registry: { invoke, rename: vi.fn(), setAppearance: vi.fn() } as unknown as Registry, refreshWorkspaces, launcherChanged, fill: (command, args, ws) => ai.handle(command, args, ws) });
  const office = { list: vi.fn(async () => { throw Error("Office unavailable"); }), run: vi.fn() }, desktop = vi.fn();
  const service = new ActionCatalogueService({ desktop, office, main });
  const finished = () => vi.waitFor(() => { expect(events.at(-1)?.value.run?.status).toBe("done"); expect(events.filter(e => e.value.run?.status === "done").length).toBeGreaterThanOrEqual(2); });
  return { ai, main, service, runs, candidates, calls, events, fetch, invoke, finished, office, desktop, refreshWorkspaces, launcherChanged };
}
describe("main fill driver catalogue", () => {
  it("retains one-time restart resumption, running-status filtering and workspace ownership", async () => {
    const legacy = await fixture(), typed = await fixture();
    for (const f of [legacy, typed]) {
      for (const status of ["running", "paused", "done", "cancelled"]) f.runs.set(`two:${status}`, { id: status, status, recipe: { method: "ai" } });
      f.runs.set("one:foreign", { id: "foreign", status: "running", recipe: { method: "ai" } });
      f.fetch.mockImplementation((_url, options) => new Promise<Response>((_resolve, reject) => options.signal!.addEventListener("abort", () => reject(Error("Stopped")), { once: true })));
    }
    expect(await typed.service.run("workspace.fill.active", { workspaceId: "two" })).toEqual(await legacy.ai.handle("fill_active", {}, "two"));
    for (const f of [legacy, typed]) await vi.waitFor(() => expect(f.fetch).toHaveBeenCalledOnce());
    expect(await typed.service.run("workspace.fill.active", { workspaceId: "two" })).toEqual(await legacy.ai.handle("fill_active", {}, "two"));
    expect(typed.calls.filter(c => c.command !== "actions_main_prepare")).toEqual(legacy.calls);
    expect(typed.calls.filter(c => c.command === "store_fill_runs")).toEqual([{ command: "store_fill_runs", args: { limit: 20 }, workspaceId: "two" }]);
    expect(typed.calls.filter(c => c.command === "store_fill_run_next").map(c => c.args.runId)).toEqual(["running"]);
    for (const f of [legacy, typed]) {
      f.runs.set("two:late", { id: "late", status: "running", recipe: { method: "rule" } });
      await f.ai.handle("fill_active", {}, "two");
      expect(f.calls.some(c => c.args.runId === "late")).toBe(false);
      await f.ai.handle("fill_cancel", { runId: "running" }, "two");
      await vi.waitFor(() => expect(f.events.filter(e => e.value.run?.status === "cancelled")).toHaveLength(2));
    }
    expect(typed.runs.get("one:foreign").status).toBe("running");
  });
  it("retains swallowed restart-list failure and does not retry once that workspace is watched", async () => {
    const f = await fixture(false), original = f.invoke.getMockImplementation()!;
    f.invoke.mockImplementation(async (command, args, ws) => { if (command === "store_fill_runs") throw Error("Listing unavailable"); return original(command, args, ws); });
    expect(await f.service.run("workspace.fill.active", { workspaceId: "two" })).toEqual([]);
    f.invoke.mockClear();
    expect(await f.service.run("workspace.fill.active", { workspaceId: "two" })).toEqual([]);
    expect(f.invoke.mock.calls.map(c => c[0])).toEqual(["actions_main_prepare"]);
    expect(f.fetch).not.toHaveBeenCalled(); expect(f.events).toEqual([]);
  });
  it("retains restart errors without a provider and watches automatic candidates only for explicit workspaces", async () => {
    const f = await fixture(false);
    f.runs.set("two:restart", { id: "restart", status: "running", recipe: { method: "ai" } });
    expect(await f.service.run("workspace.fill.active", { workspaceId: "two" })).toEqual([]);
    await f.finished();
    expect(f.calls.find(c => c.command === "store_fill_run_answer")?.args).toMatchObject({ runId: "restart", sourceId: "source", error: expect.stringContaining("Choose an AI provider") });
    f.calls.length = 0; f.events.length = 0;
    f.candidates.set("two", [
      { recipe: { id: "rule", method: "rule", property: "Flag" }, ids: ["source"], again: true },
      { recipe: { id: "ai", method: "ai", property: "Remote" }, ids: ["source"] },
      { recipe: { id: "limited", property: "Limited" }, ids: [], capped: true, waiting: 4, dailyTokens: 10 },
    ]);
    f.candidates.set("one", [{ recipe: { method: "rule" }, ids: ["foreign"] }]);
    await f.ai.autoFill(); await f.finished();
    expect(f.calls.find(c => c.command === "store_fill_auto_candidates")).toEqual({ command: "store_fill_auto_candidates", args: { limit: 50, settleMs: Number(process.env.KEY_FILL_SETTLE_MS ?? 20000) }, workspaceId: "two" });
    expect(f.calls.filter(c => c.command === "store_fill_run_create")).toEqual([{ command: "store_fill_run_create", workspaceId: "two", args: { recipe: { id: "rule", method: "rule", property: "Flag" }, ids: ["source"], collectionId: null, all: false, sample: false, auto: true, again: true, provider: "rule", model: null } }]);
    expect(f.events[0]).toEqual({ event: "fill-progress", value: { workspaceId: "two", auto: { capped: [{ recipeId: "limited", property: "Limited", waiting: 4, dailyTokens: 10 }] } } });
    expect(f.calls.every(c => c.workspaceId === "two")).toBe(true); expect(f.fetch).not.toHaveBeenCalled();
  });
  it("aborts provider work before pause/cancel persistence and preserves the legacy traces", async () => {
    for (const operation of ["pause", "cancel"]) {
      const legacy = await fixture(), typed = await fixture();
      const signals: AbortSignal[] = [];
      for (const f of [legacy, typed]) {
        f.fetch.mockImplementation((_url, options) => new Promise<Response>((_resolve, reject) => {
          const signal = options.signal!; signals.push(signal);
          signal.addEventListener("abort", () => reject(Error("Fixture aborted")), { once: true });
        }));
        await f.ai.handle("fill_start", { recipe: { method: "ai" }, ids: ["source"] }, "two");
        await vi.waitFor(() => expect(f.fetch).toHaveBeenCalledOnce());
        const original = f.invoke.getMockImplementation()!;
        f.invoke.mockImplementation(async (command, args, ws) => {
          if (command === "store_fill_run_status") expect(f.fetch.mock.calls[0][1].signal?.aborted).toBe(true);
          return original(command, args, ws);
        });
      }
      const expected = await legacy.ai.handle(`fill_${operation}`, { runId: "run" }, "two");
      expect(await typed.service.run(`workspace.fill.${operation}`, { workspaceId: "two", runId: "run" })).toEqual(expected);
      for (const f of [legacy, typed]) await vi.waitFor(() => expect(f.events.filter(e => e.value.run?.status === (operation === "pause" ? "paused" : "cancelled"))).toHaveLength(2));
      expect(signals.every(signal => signal.aborted)).toBe(true);
      expect(typed.calls.filter(c => c.command !== "actions_main_prepare")).toEqual(legacy.calls);
      expect(typed.events).toEqual(legacy.events);
      expect(typed.calls.some(c => c.command === "store_fill_run_answer")).toBe(false);
    }
  });
  it("resumes only the named workspace and retains duplicate-driver suppression", async () => {
    const f = await fixture();
    f.runs.set("one:run", { id: "run", status: "paused", recipe: { method: "ai" } });
    f.runs.set("two:run", { id: "run", status: "paused", recipe: { method: "ai" } });
    f.fetch.mockImplementation((_url, options) => new Promise<Response>((_resolve, reject) => options.signal!.addEventListener("abort", () => reject(Error("Stopped")), { once: true })));
    expect(await f.service.run("workspace.fill.resume", { workspaceId: "two", runId: "run" })).toMatchObject({ id: "run", status: "running" });
    await vi.waitFor(() => expect(f.fetch).toHaveBeenCalledOnce());
    await f.service.run("workspace.fill.resume", { workspaceId: "two", runId: "run" });
    expect(f.fetch).toHaveBeenCalledOnce(); expect(f.calls.every(c => c.workspaceId === "two")).toBe(true);
    expect(f.runs.get("one:run").status).toBe("paused");
    await f.service.run("workspace.fill.pause", { workspaceId: "one", runId: "run" });
    expect(f.fetch.mock.calls[0][1].signal?.aborted).toBe(false);
    await f.service.run("workspace.fill.cancel", { workspaceId: "two", runId: "run" });
    await vi.waitFor(() => expect(f.events.filter(e => e.value.workspaceId === "two" && e.value.run?.status === "cancelled")).toHaveLength(2));
    expect(f.calls.filter(c => c.command === "store_fill_run_next")).toHaveLength(1);
    expect(f.calls.filter(c => c.command === "store_fill_run_status").map(c => [c.workspaceId, c.args.status])).toEqual([["two", "running"], ["two", "running"], ["one", "paused"], ["two", "cancelled"]]);
  });
  it("retains abort-before-write failure semantics and rejects missing stored runs", async () => {
    const f = await fixture();
    f.fetch.mockImplementation((_url, options) => new Promise<Response>((_resolve, reject) => options.signal!.addEventListener("abort", () => reject(Error("Stopped")), { once: true })));
    await f.ai.handle("fill_start", { recipe: { method: "ai" } }, "two");
    await vi.waitFor(() => expect(f.fetch).toHaveBeenCalledOnce());
    const original = f.invoke.getMockImplementation()!;
    f.invoke.mockImplementation(async (command, args, ws) => { if (command === "store_fill_run_status") throw Error("Status write rejected"); return original(command, args, ws); });
    expect(await f.service.reply("workspace.fill.pause", { workspaceId: "two", runId: "run" })).toMatchObject({ ok: false, error: { code: "execution_failed", message: "Status write rejected" } });
    expect(f.fetch.mock.calls[0][1].signal?.aborted).toBe(true);
    await vi.waitFor(() => expect(f.calls.filter(c => c.command === "store_fill_run")).toHaveLength(3));
    expect(f.runs.get("two:run").status).toBe("running");
    expect(f.calls.some(c => c.command === "store_fill_run_answer")).toBe(false);
    f.invoke.mockImplementation(original);
    for (const operation of ["pause", "resume", "cancel"]) {
      expect(await f.service.reply(`workspace.fill.${operation}`, { workspaceId: "two", runId: "missing" })).toMatchObject({ ok: false, error: { code: "execution_failed", message: "Run not found" } });
    }
    expect(f.fetch).toHaveBeenCalledOnce();
  });
  it("keeps rule start scope, summary, local scheduling and progress identical to legacy", async () => {
    const args = { recipe: { method: "rule", rule: { kind: "formula", formula: "false" } }, ids: ["b", "a", "b"], collectionId: "collection", all: false, sample: true, auto: false, again: true };
    const legacy = await fixture(false), typed = await fixture(false);
    const expected = await legacy.ai.handle("fill_start", args, "two");
    expect(await typed.service.run("workspace.fill.start", { workspaceId: "two", ...args })).toEqual(expected);
    await legacy.finished(); await typed.finished();
    expect(typed.calls.filter(c => c.command !== "actions_main_prepare")).toEqual(legacy.calls);
    expect(typed.calls.find(c => c.command === "store_fill_run_create")).toEqual({ command: "store_fill_run_create", workspaceId: "two", args: { ...args, provider: "rule", model: null } });
    expect(typed.events).toEqual(legacy.events); expect(typed.fetch).not.toHaveBeenCalled();
    expect(typed.office.list).not.toHaveBeenCalled(); expect(typed.desktop).not.toHaveBeenCalled(); expect(typed.launcherChanged).not.toHaveBeenCalled();
  });
  it("uses the configured model with unchanged completion evidence, tokens and final events", async () => {
    const legacy = await fixture(), typed = await fixture();
    const args = { recipe: { method: "ai", property: "Flag" }, ids: ["source"], sample: false };
    expect(await typed.service.run("workspace.fill.start", { workspaceId: "two", ...args })).toEqual(await legacy.ai.handle("fill_start", args, "two"));
    await legacy.finished(); await typed.finished();
    expect(typed.calls.filter(c => c.command !== "actions_main_prepare")).toEqual(legacy.calls);
    expect(typed.events).toEqual(legacy.events);
    expect(typed.fetch).toHaveBeenCalledOnce();
    const [url, options] = typed.fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://fixture.invalid/v1/chat/completions");
    expect(JSON.parse(options.body as string)).toMatchObject({ model: "fixture-model", messages: [{ role: "system", content: "System" }, { role: "user", content: "Evidence" }] });
    expect(typed.calls.find(c => c.command === "store_fill_run_answer")?.args).toEqual({ runId: "run", sourceId: "source", content: '{"value":false}', tokensIn: 7, tokensOut: 2 });
    expect(typed.calls.every(c => c.workspaceId === "two")).toBe(true);
  });
  it("keeps unavailable-provider and rejected-create failures free of driver/provider work", async () => {
    const unavailable = await fixture(false);
    expect(await unavailable.service.reply("workspace.fill.start", { workspaceId: "two", recipe: { method: "ai" } })).toMatchObject({ ok: false, error: { action: "workspace.fill.start", code: "execution_failed", message: expect.stringContaining("Choose an AI provider") } });
    expect(unavailable.calls.map(c => c.command)).toEqual(["actions_main_prepare"]); expect(unavailable.fetch).not.toHaveBeenCalled();
    const rejected = await fixture();
    const original = rejected.invoke.getMockImplementation()!;
    rejected.invoke.mockImplementation(async (command, args, ws) => { if (command === "store_fill_run_create") throw Error("Invalid recipe"); return original(command, args, ws); });
    expect(await rejected.service.reply("workspace.fill.start", { workspaceId: "two", recipe: { method: "rule" } })).toMatchObject({ ok: false, error: { code: "execution_failed", message: "Invalid recipe" } });
    expect(rejected.events).toEqual([]); expect(rejected.fetch).not.toHaveBeenCalled(); expect(rejected.runs.size).toBe(0);
  });
  it("uses pure host preparation, retains validation errors and refuses mismatched command/workspace", async () => {
    const f = await fixture();
    for (const workspaceId of [undefined, "all", "", "  "]) expect(await f.service.reply("workspace.fill.start", { workspaceId, recipe: {} })).toMatchObject({ ok: false, error: { code: "invalid_params" } });
    expect(f.invoke).not.toHaveBeenCalled();
    f.invoke.mockResolvedValueOnce({ ok: false, error: { action: "workspace.fill.start", code: "invalid_params", message: "unknown field provider" } });
    expect(await f.service.reply("workspace.fill.start", { workspaceId: "two", recipe: {}, provider: "other" })).toMatchObject({ ok: false, error: { code: "invalid_params", message: "unknown field provider" } });
    for (const result of [{ workspaceId: "other", command: "fill_start", args: {} }, { workspaceId: "two", command: "store_fill_run_create", args: {} }]) {
      f.invoke.mockResolvedValueOnce({ ok: true, result });
      expect(await f.service.reply("workspace.fill.start", { workspaceId: "two", recipe: {} })).toMatchObject({ ok: false, error: { code: "execution_failed", message: expect.stringContaining("unexpected target") } });
    }
    expect(f.runs.size).toBe(0); expect(f.fetch).not.toHaveBeenCalled();
    expect(() => requireWorkspaceActionOwner("workspace.fill.start", false)).not.toThrow();
  });
});
