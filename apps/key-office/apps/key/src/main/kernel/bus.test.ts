// The event bus in main over the real kernel (K6): command and host facts are journaled with
// cursors and delivered in order; live events are not journaled; host events wait for a kernel
// that is down; app plugins hear scoped changes from the bus; action.run interceptors run
// before a call and the kernel decides each answer.
import { describe, expect, it, vi } from "vitest";
import { ActionCatalogueService, type ActionHosts } from "../actions";
import { MainPlugins, type MainPlugin } from "../app-plugins";
import { fixture } from "../../../../../../../plugins/org.key.api/main/testing";
import type { BusEvent, HookResult } from "../../shared/kernel";
import { EventBus } from "./bus";
import { KernelUnavailableError, kernel, type KernelClient } from "./client";

function recorded(bus: EventBus) {
  const events: BusEvent[] = [];
  bus.on((event) => events.push(event));
  return events;
}

describe("event bus", () => {
  it("delivers a command's facts in journal order and lets a reader replay them", async () => {
    const bus = new EventBus(kernel);
    const events = recorded(bus);
    await kernel().events.subscribe("main:test-reader");
    const { followSharedFiles } = await bus.command("store_undo", {}, { entry: null }, "w1");
    expect(followSharedFiles).toBe(true);
    expect(events.map((e) => e.renderer ?? e.name)).toEqual(["review-changed", "source-metadata-changed", "library-changed", "property-definitions-changed", "links-changed", "history.changed"]);
    const seqs = events.map((e) => e.seq!);
    expect(seqs.every((seq, i) => i === 0 || seq > seqs[i - 1])).toBe(true);
    expect(events[2]).toMatchObject({ name: "library.changed", workspaceId: "w1" });
    expect(events[2].change).toBeUndefined();
    expect(events[0]).toMatchObject({ change: "review-changed", payload: { workspaceId: "w1" } });
    const batch = await kernel().events.read("main:test-reader");
    expect(batch.events.map((f) => f.seq)).toEqual(seqs);
    expect((await kernel().events.read("main:test-reader")).events).toEqual([]);
    await kernel().events.ack("main:test-reader", batch.cursor);
    // Large arguments are cut before they cross to the kernel.
    await expect(bus.command("store_import_files", { paths: Array.from({ length: 5000 }, (_, i) => `/tmp/${"x".repeat(2000)}${i}`) }, {}, "w1")).resolves.toEqual({ followSharedFiles: false });
    expect(events.slice(-2).map((e) => e.name)).toEqual(["library.changed", "library.source.added"]);
  });

  it("keeps live events out of the journal and scopes them as main's emit did", async () => {
    const bus = new EventBus(kernel);
    const events = recorded(bus);
    const before = (await kernel().events.replay(0, [], 1024)).cursor;
    bus.emit("proxies-changed");
    bus.emit("review-changed", { workspaceId: "w2", reviewId: "r" });
    bus.emit("agent-event", { threadId: "t" }, "all");
    expect(events).toEqual([
      { name: "proxies-changed", renderer: "proxies-changed", payload: undefined },
      { name: "review-changed", renderer: "review-changed", payload: { workspaceId: "w2", reviewId: "r" }, workspaceId: "w2", change: "review-changed" },
      { name: "agent-event", renderer: "agent-event", payload: { threadId: "t" }, windows: "all" },
    ]);
    expect((await kernel().events.replay(before, [], 1024)).events).toEqual([]);
    await expect(kernel().events.live("history.changed")).rejects.toThrow(/fact/);
    // A fact main observes is delivered at once and journaled after.
    bus.fact("action.changed", "w1", "action-changed");
    expect(events.at(-1)).toMatchObject({ name: "action.changed", change: "action-changed" });
    await vi.waitFor(async () => expect((await kernel().events.replay(before, [{ event: "action.changed" }])).events).toHaveLength(1));
  });

  it("holds host events while the kernel is down and sends them on in order", async () => {
    let down = true;
    const fake = { events: { host: vi.fn(async (workspaceId: string, name: string) => {
      if (down) throw new KernelUnavailableError("restarting");
      return { notices: [{ name: name === "library-changed" ? "library.sources.changed" : name, workspaceId, renderer: "library-sources-changed", payload: { workspaceId }, change: "library-sources-changed" }] };
    }) } } as unknown as KernelClient;
    const bus = new EventBus(() => fake);
    const events = recorded(bus);
    await bus.host("w1", "library-changed", null);
    await bus.host("w2", "library-changed", null);
    expect(events).toEqual([]);
    down = false;
    await bus.flush();
    expect(events.map((e) => e.workspaceId)).toEqual(["w1", "w2"]);
    // The real kernel maps database commits and ignores malformed ones.
    const real = new EventBus(kernel), seen = recorded(real);
    await real.host("w1", "database-changed", { databaseId: "d", revision: 4 });
    await real.host("w1", "database-changed", { databaseId: 4 });
    expect(seen).toEqual([expect.objectContaining({ name: "database.changed", renderer: "database-changed", payload: { workspaceId: "w1", databaseId: "d", revision: 4 }, change: "database-changed" })]);
  });

  it("gives app plugins scoped changes and events from the bus, undone when they stop", async () => {
    const bus = new EventBus(kernel);
    const heard: string[] = [];
    const plugin: MainPlugin = { id: "org.key.test", async activate(context) {
      context.onWorkspaceChange((workspaceId, name) => heard.push(`${workspaceId}:${name}`));
      context.events.on((event) => heard.push(`live:${event.name}`), (event) => event.name === "agent.contextChanged");
      return { stop: async () => {} };
    } };
    const plugins = new MainPlugins([plugin]);
    plugins.useBus(bus);
    await plugins.activate(() => ({}) as never);
    bus.emit("library-changed");
    bus.emit("note-changed", { workspaceId: "w1", noteId: "n" });
    bus.live("agent.contextChanged", { sessionId: "s" });
    bus.live("action-changed", undefined, "w2", "action-changed");
    expect(heard).toEqual(["w1:note-changed", "live:agent.contextChanged", "w2:action-changed"]);
    await plugins.stateChanged({ id: "org.key.test", state: "disabled" });
    bus.emit("note-changed", { workspaceId: "w1" });
    expect(heard).toHaveLength(3);
  });
});

describe("action.run interceptors", () => {
  function catalogue(run: (plugin: string, value: any) => HookResult) {
    const f = fixture();
    const desktop = vi.fn(async (command: string, args: any) => command === "actions_list" ? f.desktopCatalogue : { ok: true, result: { params: args.params } });
    const service = new ActionCatalogueService({ desktop: desktop as ActionHosts["desktop"], office: { list: async () => [], run: vi.fn() }, hooks: { run: async (plugin, _hook, value) => run(plugin, value) } });
    return { service, desktop };
  }

  it("rewrites, answers or vetoes before the call runs, and leaves sealed actions alone", async () => {
    await kernel().register("org.key.notes", { kind: "hook", hook: "action.run" });
    const seen: string[] = [];
    const rewrite = catalogue((plugin, value) => { seen.push(plugin); return { kind: "next", value: { ...value, params: { ...value.params, limit: 3 } } }; });
    expect(await rewrite.service.reply("library.summary.get", { workspaceId: "w1" })).toEqual({ ok: true, result: { params: { workspaceId: "w1", limit: 3 } } });
    expect(seen).toEqual(["org.key.notes"]);
    const answer = catalogue(() => ({ kind: "answer", value: { cached: true } }));
    expect(await answer.service.reply("library.summary.get", { workspaceId: "w1" })).toEqual({ ok: true, result: { cached: true } });
    expect(answer.desktop).not.toHaveBeenCalledWith("actions_run", expect.anything(), expect.anything());
    const veto = catalogue(() => ({ kind: "veto", reason: "Not on Sundays" }));
    expect(await veto.service.reply("library.summary.get", { workspaceId: "w1" })).toMatchObject({ ok: false, error: { code: "vetoed", message: "Not on Sundays" } });
    // A listener that tries to act after the call is refused and skipped (fail-open).
    const after = catalogue(() => ({ kind: "after", value: "late" }));
    expect(await after.service.reply("library.summary.get", { workspaceId: "w1" })).toEqual({ ok: true, result: { params: { workspaceId: "w1" } } });
    const audit = (await kernel().audit(undefined, 500)).entries.filter((e) => e.kind === "hook");
    expect(audit.map((e) => e.outcome)).toEqual(expect.arrayContaining(["next", "continue", "answered", "veto", "vetoed", "rejected"]));
    // Sealed actions name no interceptors.
    const decision = await rewrite.service.decide({ kind: "main" }, "history.undo", { workspaceId: "w1" });
    expect(decision.interceptors ?? []).toEqual([]);
  });
});

describe("operation hooks", () => {
  it("runs an operation's own hooks before it (note.save) and over its results (search.rank)", async () => {
    await kernel().register("org.key.notes", { kind: "hook", hook: "note.save" });
    await kernel().register("org.key.notes", { kind: "hook", hook: "search.rank" });
    const f = fixture();
    const desktop = vi.fn(async (command: string, args: any) => command === "actions_list" ? f.desktopCatalogue : { ok: true, result: args.action === "library.source.search" ? { hits: ["a", "b"] } : { params: args.params } });
    const seen: string[] = [];
    const hooks = { run: async (_plugin: string, hook: string, value: any): Promise<HookResult> => {
      seen.push(hook);
      if (hook === "note.save") return { kind: "next", value: { ...value, params: { ...value.params, body: "Signed" } } };
      if (hook === "search.rank") return { kind: "next", value: { ...value, result: { hits: [...value.result.hits].reverse() } } };
      return { kind: "next", value };
    } };
    const service = new ActionCatalogueService({ desktop: desktop as ActionHosts["desktop"], office: { list: async () => [], run: vi.fn() }, hooks });
    const decision = await service.decide({ kind: "main" }, "note.save", { workspaceId: "w1", body: "Draft" });
    expect(decision.hooks).toEqual([{ hook: "note.save", stage: "before" }]);
    expect(await service.reply("note.save", { workspaceId: "w1", body: "Draft" })).toMatchObject({ ok: true, result: { params: { workspaceId: "w1", body: "Signed" } } });
    expect(await service.reply("library.source.search", { workspaceId: "w1", query: "x" })).toEqual({ ok: true, result: { hits: ["b", "a"] } });
    expect(seen).toEqual(expect.arrayContaining(["note.save", "search.rank"]));
  });
});
