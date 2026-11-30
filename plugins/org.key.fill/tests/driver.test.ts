// org.key.fill's driver in main (main/driver.ts, main/plugin.ts), over main's real AI service as
// its `org.key.ai.completion` seam with a mocked provider, and a workspace host's fill commands
// as a fixture. Moved from main's fill-driver tests with the driver: restart resumption, workspace
// ownership, automatic recipes (now the `auto` job's action), abort before pause or cancel is
// stored, duplicate-driver suppression, provider errors and the main-side actions' wiring.
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AiService, type AiCompletionSeam } from "../../../apps/key-office/apps/key/src/main/ai/service";
import { estimateCost } from "../../../apps/key-office/apps/key/src/main/ai/providers";
import { FillDriver } from "../main/driver";

vi.mock("electron", () => ({ net: { isOnline: () => true }, powerMonitor: { isOnBatteryPower: () => false, on: vi.fn(), off: vi.fn() } }));

const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

async function fixture(configured = true) {
  const root = await mkdtemp(join(tmpdir(), "key-fill-driver-")), settingsPath = join(root, "ai.json");
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  if (configured) await writeFile(settingsPath, JSON.stringify({ version: 2, provider: "custom", providers: { custom: { baseUrl: "https://fixture.invalid/v1", model: "fixture-model" } } }));
  const runs = new Map<string, any>(), claimed = new Set<string>(), candidates = new Map<string, any[]>();
  const key = (ws: string, id: string) => `${ws}:${id}`;
  const calls: { command: string; args: any; workspaceId: string }[] = [], events: { event: string; value: any }[] = [], notices: string[] = [];
  const invoke = vi.fn(async (workspaceId: string, command: string, args: any): Promise<any> => {
    calls.push({ command, args: structuredClone(args), workspaceId });
    if (command === "store_fill_auto_candidates") return structuredClone(candidates.get(workspaceId) ?? []);
    if (command === "store_fill_run_create") {
      const run = { id: "run", status: "running", recipe: args.recipe, provider: args.provider, model: args.model, sample: args.sample, auto: args.auto, again: args.again, total: 1, done: 0, tokensIn: 0, tokensOut: 0 };
      runs.set(key(workspaceId, run.id), run);
      return structuredClone(run);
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
  const service = new AiService({ settingsPath, secrets: () => undefined, invoke: (() => Promise.reject(Error("unused"))) as never, emit: () => {}, fetch });
  const ai: AiCompletionSeam = { ask: (request, signal) => service.ask(request, signal), status: () => service.status(), ready: () => service.ready(), cost: estimateCost };
  const driver = new FillDriver({ invoke, ai: () => ai, emit: (event, value) => events.push({ event, value }), notify: (message) => notices.push(message) });
  const progress = () => events.filter((e) => e.event === "fill-progress");
  const finished = () => vi.waitFor(() => { expect(progress().at(-1)?.value.run?.status).toBe("done"); expect(progress().filter((e) => e.value.run?.status === "done").length).toBeGreaterThanOrEqual(2); });
  return { driver, runs, candidates, calls, events, progress, notices, fetch, invoke, finished };
}
const hang = (f: { fetch: ReturnType<typeof vi.fn> }) =>
  f.fetch.mockImplementation((_url: string, options: RequestInit) => new Promise<Response>((_resolve, reject) => options.signal!.addEventListener("abort", () => reject(Error("Stopped")), { once: true })));

describe("fill driver", () => {
  it("resumes running runs once per workspace after a restart and keeps to that workspace", async () => {
    const f = await fixture();
    for (const status of ["running", "paused", "done", "cancelled"]) f.runs.set(`two:${status}`, { id: status, status, recipe: { method: "ai" } });
    f.runs.set("one:foreign", { id: "foreign", status: "running", recipe: { method: "ai" } });
    hang(f);
    expect(await f.driver.active("two")).toEqual([]);
    await vi.waitFor(() => expect(f.fetch).toHaveBeenCalledOnce());
    await f.driver.active("two");
    expect(f.calls.filter((c) => c.command === "store_fill_runs")).toEqual([{ command: "store_fill_runs", args: { limit: 20 }, workspaceId: "two" }]);
    expect(f.calls.filter((c) => c.command === "store_fill_run_next").map((c) => c.args.runId)).toEqual(["running"]);
    f.runs.set("two:late", { id: "late", status: "running", recipe: { method: "rule" } });
    await f.driver.active("two");
    expect(f.calls.some((c) => c.args.runId === "late")).toBe(false);
    await f.driver.setRun("two", "running", "cancelled");
    await vi.waitFor(() => expect(f.progress().filter((e) => e.value.run?.status === "cancelled")).toHaveLength(2));
    expect(f.runs.get("one:foreign").status).toBe("running");
  });

  it("swallows a failed restart listing and does not retry once the workspace is watched", async () => {
    const f = await fixture(false), original = f.invoke.getMockImplementation()!;
    f.invoke.mockImplementation(async (ws, command, args) => { if (command === "store_fill_runs") throw Error("Listing unavailable"); return original(ws, command, args); });
    expect(await f.driver.active("two")).toEqual([]);
    f.invoke.mockClear();
    expect(await f.driver.active("two")).toEqual([]);
    expect(f.invoke).not.toHaveBeenCalled();
    expect(f.fetch).not.toHaveBeenCalled(); expect(f.events).toEqual([]);
  });

  it("answers with the reason when there is no provider, and runs automatic recipes only in watched workspaces", async () => {
    const f = await fixture(false);
    f.runs.set("two:restart", { id: "restart", status: "running", recipe: { method: "ai" } });
    expect(await f.driver.active("two")).toEqual([]);
    await f.finished();
    expect(f.calls.find((c) => c.command === "store_fill_run_answer")?.args).toMatchObject({ runId: "restart", sourceId: "source", error: expect.stringContaining("Choose an AI provider") });
    f.calls.length = 0; f.events.length = 0;
    f.candidates.set("two", [
      { recipe: { id: "rule", method: "rule", property: "Flag" }, ids: ["source"], again: true },
      { recipe: { id: "ai", method: "ai", property: "Remote" }, ids: ["source"] },
      { recipe: { id: "limited", property: "Limited" }, ids: [], capped: true, waiting: 4, dailyTokens: 10 },
    ]);
    f.candidates.set("one", [{ recipe: { method: "rule" }, ids: ["foreign"] }]);
    await f.driver.auto("one");
    expect(f.calls).toEqual([]);
    await f.driver.auto("two"); await f.finished();
    expect(f.calls.find((c) => c.command === "store_fill_auto_candidates")).toEqual({ command: "store_fill_auto_candidates", args: { limit: 50, settleMs: Number(process.env.KEY_FILL_SETTLE_MS ?? 20000) }, workspaceId: "two" });
    expect(f.calls.filter((c) => c.command === "store_fill_run_create")).toEqual([{ command: "store_fill_run_create", workspaceId: "two", args: { recipe: { id: "rule", method: "rule", property: "Flag" }, ids: ["source"], collectionId: null, all: false, sample: false, auto: true, again: true, provider: "rule", model: null } }]);
    expect(f.events[0]).toEqual({ event: "fill-progress", value: { workspaceId: "two", auto: { capped: [{ recipeId: "limited", property: "Limited", waiting: 4, dailyTokens: 10 }] } } });
    expect(f.calls.every((c) => c.workspaceId === "two")).toBe(true); expect(f.fetch).not.toHaveBeenCalled();
  });

  it("aborts provider work before a pause or cancel is stored", async () => {
    for (const operation of ["paused", "cancelled"] as const) {
      const f = await fixture();
      const signals: AbortSignal[] = [];
      f.fetch.mockImplementation((_url: string, options: RequestInit) => new Promise<Response>((_resolve, reject) => {
        const signal = options.signal!; signals.push(signal);
        signal.addEventListener("abort", () => reject(Error("Fixture aborted")), { once: true });
      }));
      await f.driver.start("two", { recipe: { method: "ai" }, ids: ["source"] });
      await vi.waitFor(() => expect(f.fetch).toHaveBeenCalledOnce());
      const original = f.invoke.getMockImplementation()!;
      f.invoke.mockImplementation(async (ws, command, args) => {
        if (command === "store_fill_run_status") expect(f.fetch.mock.calls[0][1].signal?.aborted).toBe(true);
        return original(ws, command, args);
      });
      expect(await f.driver.setRun("two", "run", operation)).toMatchObject({ id: "run", status: operation });
      await vi.waitFor(() => expect(f.progress().filter((e) => e.value.run?.status === operation)).toHaveLength(2));
      expect(signals.every((signal) => signal.aborted)).toBe(true);
      expect(f.calls.some((c) => c.command === "store_fill_run_answer")).toBe(false);
    }
  });

  it("resumes only the named workspace and drives a run once", async () => {
    const f = await fixture();
    f.runs.set("one:run", { id: "run", status: "paused", recipe: { method: "ai" } });
    f.runs.set("two:run", { id: "run", status: "paused", recipe: { method: "ai" } });
    hang(f);
    expect(await f.driver.setRun("two", "run", "running")).toMatchObject({ id: "run", status: "running" });
    await vi.waitFor(() => expect(f.fetch).toHaveBeenCalledOnce());
    await f.driver.setRun("two", "run", "running");
    expect(f.fetch).toHaveBeenCalledOnce(); expect(f.calls.every((c) => c.workspaceId === "two")).toBe(true);
    expect(f.runs.get("one:run").status).toBe("paused");
    await f.driver.setRun("one", "run", "paused");
    expect(f.fetch.mock.calls[0][1].signal?.aborted).toBe(false);
    await f.driver.setRun("two", "run", "cancelled");
    await vi.waitFor(() => expect(f.progress().filter((e) => e.value.workspaceId === "two" && e.value.run?.status === "cancelled")).toHaveLength(2));
    expect(f.calls.filter((c) => c.command === "store_fill_run_next")).toHaveLength(1);
    expect(f.calls.filter((c) => c.command === "store_fill_run_status").map((c) => [c.workspaceId, c.args.status])).toEqual([["two", "running"], ["two", "running"], ["one", "paused"], ["two", "cancelled"]]);
  });

  it("keeps aborted work unwritten when storing a pause fails, and refuses runs it does not have", async () => {
    const f = await fixture();
    hang(f);
    await f.driver.start("two", { recipe: { method: "ai" } });
    await vi.waitFor(() => expect(f.fetch).toHaveBeenCalledOnce());
    const original = f.invoke.getMockImplementation()!;
    f.invoke.mockImplementation(async (ws, command, args) => { if (command === "store_fill_run_status") throw Error("Status write rejected"); return original(ws, command, args); });
    await expect(f.driver.setRun("two", "run", "paused")).rejects.toThrow("Status write rejected");
    expect(f.fetch.mock.calls[0][1].signal?.aborted).toBe(true);
    await vi.waitFor(() => expect(f.calls.filter((c) => c.command === "store_fill_run")).toHaveLength(3));
    expect(f.runs.get("two:run").status).toBe("running");
    expect(f.calls.some((c) => c.command === "store_fill_run_answer")).toBe(false);
    f.invoke.mockImplementation(original);
    for (const status of ["paused", "running", "cancelled"] as const) await expect(f.driver.setRun("two", "missing", status)).rejects.toThrow("Run not found");
    expect(f.fetch).toHaveBeenCalledOnce();
  });

  it("starts a rule recipe with its scope and no provider", async () => {
    const f = await fixture(false);
    const args = { recipe: { method: "rule", rule: { kind: "formula", formula: "false" } }, ids: ["b", "a", "b"], collectionId: "collection", all: false, sample: true, auto: false, again: true };
    expect(await f.driver.start("two", args)).toMatchObject({ id: "run", provider: "rule", model: null });
    await f.finished();
    expect(f.calls.find((c) => c.command === "store_fill_run_create")).toEqual({ command: "store_fill_run_create", workspaceId: "two", args: { ...args, provider: "rule", model: null } });
    expect(f.events.at(-1)).toEqual({ event: "library-changed", value: undefined });
    expect(f.fetch).not.toHaveBeenCalled();
  });

  it("asks the configured model and hands back the answer with its tokens", async () => {
    const f = await fixture();
    await f.driver.start("two", { recipe: { method: "ai", property: "Flag" }, ids: ["source"], sample: false });
    await f.finished();
    expect(f.calls.find((c) => c.command === "store_fill_run_create")?.args).toMatchObject({ provider: "custom", model: "fixture-model" });
    expect(f.fetch).toHaveBeenCalledOnce();
    const [url, options] = f.fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://fixture.invalid/v1/chat/completions");
    expect(JSON.parse(options.body as string)).toMatchObject({ model: "fixture-model", messages: [{ role: "system", content: "System" }, { role: "user", content: "Evidence" }] });
    expect(f.calls.find((c) => c.command === "store_fill_run_answer")?.args).toEqual({ runId: "run", sourceId: "source", content: '{"value":false}', tokensIn: 7, tokensOut: 2 });
    expect(f.calls.every((c) => c.workspaceId === "two")).toBe(true);
  });

  it("stops a run when the provider refuses the key, and says so", async () => {
    const f = await fixture();
    f.fetch.mockImplementation(async () => new Response(JSON.stringify({ error: { message: "Invalid key" } }), { status: 401, headers: { "content-type": "application/json" } }));
    await f.driver.start("two", { recipe: { method: "ai" }, ids: ["source"] });
    await vi.waitFor(() => expect(f.runs.get("two:run").status).toBe("paused"));
    expect(f.notices).toHaveLength(1);
    expect(f.calls.some((c) => c.command === "store_fill_run_answer")).toBe(false);
  });

  it("starts nothing without a provider or when the host refuses the run", async () => {
    const unavailable = await fixture(false);
    await expect(unavailable.driver.start("two", { recipe: { method: "ai" } })).rejects.toThrow("Choose an AI provider");
    expect(unavailable.calls).toEqual([]); expect(unavailable.fetch).not.toHaveBeenCalled();
    const rejected = await fixture();
    const original = rejected.invoke.getMockImplementation()!;
    rejected.invoke.mockImplementation(async (ws, command, args) => { if (command === "store_fill_run_create") throw Error("Invalid recipe"); return original(ws, command, args); });
    await expect(rejected.driver.start("two", { recipe: { method: "rule" } })).rejects.toThrow("Invalid recipe");
    expect(rejected.events).toEqual([]); expect(rejected.fetch).not.toHaveBeenCalled(); expect(rejected.runs.size).toBe(0);
  });
});

describe("fill's main part", () => {
  it("runs the driver's actions while it is on, checked against the manifest, and stops its work when off", async () => {
    const { MainPlugins } = await import("../../../apps/key-office/apps/key/src/main/app-plugins");
    const { default: fill } = await import("../main/plugin");
    const invoked: [string, string, Record<string, unknown>][] = [];
    const plugins = new MainPlugins([fill]);
    plugins.provideHost("org.key.ai.completion", { ask: async () => ({ content: "", tokensIn: 0, tokensOut: 0, model: "" }), status: () => ({ available: false, reason: "Choose an AI provider in Key Settings › AI assistant" }) } satisfies AiCompletionSeam);
    await plugins.activate(() => ({ invoke: async (ws: string, command: string, args: Record<string, unknown>) => (invoked.push([ws, command, args]), command === "store_fill_runs" ? [] : null) }) as never);
    expect(plugins.handlesAction("fill.driver.auto")).toBe(true);
    expect(await plugins.runAction("fill.driver.active", { workspaceId: "w1" })).toEqual([]);
    expect(invoked).toEqual([["w1", "store_fill_runs", { limit: 20 }]]);
    await expect(plugins.runAction("fill.driver.active", { workspaceId: "w1", runId: "x" })).rejects.toMatchObject({ failure: { code: "invalid_params" } });
    await expect(plugins.runAction("fill.driver.start", { workspaceId: "w1", recipe: { method: "ai" } })).rejects.toThrow("Choose an AI provider");
    await plugins.stateChanged({ id: "org.key.fill", state: "disabled" });
    await expect(plugins.runAction("fill.driver.active", { workspaceId: "w1" })).rejects.toMatchObject({ failure: { code: "target_unavailable" } });
    await plugins.stateChanged({ id: "org.key.fill", state: "enabled" });
    expect(await plugins.runAction("fill.driver.auto", { workspaceId: "w1" })).toBeNull();
    await plugins.stop();
  });
});
