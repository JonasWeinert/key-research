import { describe, expect, it, vi } from "vitest";
import { MessageChannel, type MessagePort } from "node:worker_threads";
import { createElement, useState } from "react";
import type { Manifest } from "@key/plugin-api";
import { hook, runPlugin, type PluginDefinition } from "../../../../../packages/plugin-ui/src/runtime";
import { connectKernel } from "./kernel-wiring";
import { Button, Text } from "../../../../../packages/plugin-ui/src/components";
import { applyPatches } from "../../../../../packages/plugin-ui/src/diff";
import type { Node } from "../../../../../packages/plugin-ui/src/kit";
import { InterimKernel } from "./kernel-bridge";
import { RendererPool, type SandboxProcess } from "./pool";
import { PluginRuntime, type PortEnd, type SurfaceMessage, type SurfaceSink } from "./runtime";

const manifest = (id: string, patterns: string[] = []): Manifest => ({
  manifestVersion: 1, id, name: id.split(".").at(-1)!, version: "1.0.0", publisher: { id: "com.example", name: "Example" }, description: "", license: "MIT", layer: "user", keyApi: "^0.1",
  runtime: { kind: "jsWorker", entry: "main.js" },
  permissions: patterns.length ? [{ permission: { kind: "actions", patterns }, reason: "test" }] : [],
});
const nodeEnd = (port: MessagePort): PortEnd => ({ post: (m) => port.postMessage(m), listen: (fn) => port.on("message", fn), close: () => port.close() });
const tick = (ms = 40) => new Promise((r) => setTimeout(r, ms));

/** A pool whose "renderers" run plugin definitions in-process on real message ports. */
function setup(definitions: Record<string, PluginDefinition>, run = vi.fn(async (name: string, params: Record<string, unknown>) => ({ ok: true as const, result: { name, params } }))) {
  const exits: ((reason: string) => void)[] = [];
  const pool = new RendererPool((): SandboxProcess => {
    const ports: MessagePort[] = [];
    return {
      label: "fake",
      load: async (pluginId, _bundle, port) => {
        ports.push(port as MessagePort);
        runPlugin(definitions[pluginId], { post: (m) => (port as MessagePort).postMessage(m), listen: (fn) => (port as MessagePort).on("message", fn) });
      },
      terminate: () => {},
      destroy: () => ports.forEach((p) => p.close()),
      onExit: (fn) => void exits.push(fn),
      pid: () => 1,
    };
  }, {}, { crashed: (_r, lost, reason) => runtime.lost(lost, reason) });
  const kernel = new InterimKernel({
    manifest: (id) => runtime.manifest(id),
    run,
    destructive: (name) => name === "library.source.delete",
    pluginAction: (id, name, params) => runtime.runAction(id, name, params),
    pluginIds: () => runtime.pluginIds(),
  });
  const runtime: PluginRuntime = new PluginRuntime({
    pool, kernel, callBudgetMs: 300,
    channel: () => { const { port1, port2 } = new MessageChannel(); return { main: nodeEnd(port1), remote: port2 }; },
  });
  return { runtime, pool, run, exits };
}
function sink() {
  const messages: SurfaceMessage[] = [];
  let tree: Node | null = null;
  const s: SurfaceSink & { messages: SurfaceMessage[]; tree(): Node | null } = {
    messages, alive: () => true, tree: () => tree,
    send: (m) => { messages.push(m); if (m.t === "patch") tree = applyPatches(tree, m.patches); },
  };
  return s;
}

describe("plugin runtime", () => {
  it("mounts a surface, proxies its events and stamps its kernel calls with the plugin caller", async () => {
    const calls: unknown[] = [];
    const { runtime, run } = setup({
      "com.example.counter": {
        surfaces: {
          Counter: ({ start }: { start: number }) => {
            const [n, setN] = useState(start);
            return createElement("Stack", {}, createElement(Text, { text: `n=${n}` }), createElement(Button, { title: "Add", onPress: () => setN(n + 1) }));
          },
        },
        actions: { save: async (_p, key) => { calls.push(await key.actions.run("library.source.get", { id: "s1", workspaceId: "w" })); } },
      },
    });
    runtime.register({ manifest: manifest("com.example.counter", ["library.source.get"]), tier: "directory", bundle: "" });
    const window = sink();
    await runtime.mount("s1", "com.example.counter", "Counter", { start: 2 }, window);
    await tick();
    expect(window.tree()!.children![0].props!.text).toBe("n=2");
    const handler = (window.tree()!.children![1].props!.onPress as { $handler: string }).$handler;
    runtime.event("s1", sink(), handler, []); // another window cannot drive it
    runtime.event("s1", window, handler, []);
    await tick();
    expect(window.tree()!.children![0].props!.text).toBe("n=3");
    const reply = await runtime.runAction("com.example.counter", "save", {});
    expect(reply).toEqual({ ok: true, result: null });
    expect(run).toHaveBeenCalledWith("library.source.get", { id: "s1", workspaceId: "w" }, {});
    expect(calls).toEqual([{ name: "library.source.get", params: { id: "s1", workspaceId: "w" } }]);
  });

  it("refuses calls outside the plugin's grant and destructive calls", async () => {
    const results: string[] = [];
    const { runtime, run } = setup({
      "com.example.greedy": {
        actions: {
          go: async (_p, key) => {
            for (const name of ["library.source.list", "library.source.delete", "com.example.other.secret"]) {
              try { await key.actions.run(name, {}); results.push(`${name}: ran`); } catch (e) { results.push(`${name}: ${(e as { code: string }).code}`); }
            }
            try { await key.call("secrets.get", { name: "x" }); } catch (e) { results.push(`secrets.get: ${(e as { code: string }).code}`); }
          },
        },
      },
    });
    runtime.register({ manifest: manifest("com.example.greedy", ["library.source.get", "library.source.delete"]), tier: "directory", bundle: "" });
    await runtime.runAction("com.example.greedy", "go", {});
    expect(results).toEqual(["library.source.list: scope_denied", "library.source.delete: confirmation_required", "com.example.other.secret: scope_denied", "secrets.get: unknown_action"]);
    expect(run).not.toHaveBeenCalled();
  });

  it("routes a plugin's own action names to its worker", async () => {
    const { runtime } = setup({ "com.example.own": { actions: { twice: (p: { n: number }) => p.n * 2, outer: async (_p, key) => key.actions.run("com.example.own.twice", { n: 21 }) } } });
    runtime.register({ manifest: manifest("com.example.own"), tier: "directory", bundle: "" });
    expect(await runtime.runAction("com.example.own", "outer", {})).toEqual({ ok: true, result: 42 });
  });

  it("stops an action that overruns its wall-time budget", async () => {
    const { runtime, pool } = setup({ "com.example.slow": { actions: { hang: () => new Promise(() => {}) } } });
    runtime.register({ manifest: manifest("com.example.slow"), tier: "directory", bundle: "" });
    const reply = await runtime.runAction("com.example.slow", "hang", {});
    expect(reply.ok).toBe(false);
    expect(runtime.running("com.example.slow")).toBe(false);
    expect(pool.rendererOf("com.example.slow")).toBeUndefined();
  });

  it("re-mounts surfaces after a renderer crash and stops a plugin that keeps crashing", async () => {
    const { runtime, exits } = setup({ "com.example.c": { surfaces: { View: () => createElement(Text, { text: "alive" }) } } });
    runtime.register({ manifest: manifest("com.example.c"), tier: "directory", bundle: "" });
    const window = sink();
    await runtime.mount("v", "com.example.c", "View", {}, window);
    await tick();
    for (let i = 0; i < 3; i++) {
      exits.at(-1)!("crashed");
      await tick(20);
    }
    const states = window.messages.filter((m) => m.t === "state").map((m) => (m as { state: string }).state);
    expect(states).toEqual(["starting", "running", "restarting", "starting", "running", "restarting", "starting", "running", "stopped"]);
    expect(window.tree()).toEqual({ component: "Text", props: { text: "alive" } });
  });
});

describe("plugin runtime and the ledger", () => {
  it("reports on-demand starts, unloads idle plugins nobody shows and keeps shown ones", async () => {
    const started: string[] = [];
    const { runtime } = setup({ "com.example.shown": { surfaces: { View: () => createElement(Text, { text: "x" }) } }, "com.example.hidden": { actions: { go: () => 1 } } });
    (runtime as unknown as { options: { activated?: (id: string) => void } }).options.activated = (id) => started.push(id);
    runtime.register({ manifest: manifest("com.example.shown"), tier: "directory", bundle: "" });
    runtime.register({ manifest: manifest("com.example.hidden"), tier: "directory", bundle: "" });
    await runtime.mount("v", "com.example.shown", "View", {}, sink());
    await runtime.runAction("com.example.hidden", "go", {});
    expect(started).toEqual(["com.example.shown", "com.example.hidden"]);
    expect(runtime.idle("com.example.hidden")).toBe(true);
    expect(runtime.running("com.example.hidden")).toBe(false);
    expect(runtime.idle("com.example.shown")).toBe(false);
    expect(runtime.running("com.example.shown")).toBe(true);
    expect(await runtime.runAction("com.example.hidden", "go", {})).toEqual({ ok: true, result: 1 });
  });
});

describe("plugin runtime hooks and data upgrades", () => {
  const hooked = (id: string, hooks: string[]): Manifest => ({ ...manifest(id), hooks: hooks.map((h) => ({ hook: h, mode: "serial" as const, priority: 0 })) });

  it("runs the before-hooks a manifest registers in the worker, like WASM listeners", async () => {
    const { runtime, pool } = setup({
      "com.example.guard": {
        hooks: {
          "action.run": (value) => {
            const v = value as { params: Record<string, unknown> };
            if (v.params.forbid) return hook.veto("guard vetoed action.run");
            if (v.params.answer) return hook.answer({ answeredBy: "guard" });
            if (v.params.keep) return undefined;
            if (v.params.hang) return new Promise(() => {});
            if (v.params.throw) throw new Error("guard broke");
            return { ...v, params: { ...v.params, seenByGuard: true } };
          },
        },
      },
    });
    runtime.register({ manifest: hooked("com.example.guard", ["action.run", "item.create"]), tier: "directory", bundle: "" });
    const value = { action: "library.source.get", params: { id: "s1" } };
    expect(await runtime.runHook("com.example.guard", "action.run", value)).toEqual({ kind: "next", value: { action: "library.source.get", params: { id: "s1", seenByGuard: true } } });
    expect(await runtime.runHook("com.example.guard", "action.run", { params: { forbid: true } })).toEqual({ kind: "veto", reason: "guard vetoed action.run" });
    expect(await runtime.runHook("com.example.guard", "action.run", { params: { answer: true } })).toEqual({ kind: "answer", value: { answeredBy: "guard" } });
    expect(await runtime.runHook("com.example.guard", "action.run", { params: { keep: true } })).toEqual({ kind: "next", value: { params: { keep: true } } });
    expect(await runtime.runHook("com.example.guard", "action.run", { params: { throw: true } })).toEqual({ kind: "error", message: "guard broke" });
    // Registered without a handler: passes the value on. Not registered: refused unrun.
    expect(await runtime.runHook("com.example.guard", "item.create", { a: 1 })).toEqual({ kind: "next", value: { a: 1 } });
    expect((await runtime.runHook("com.example.guard", "export.write", {})).kind).toBe("error");
    // Past the hook's budget the kernel hears an error; past the call budget the worker stops.
    const late = await runtime.runHook("com.example.guard", "action.run", { params: { hang: true } }, 50);
    expect(late).toEqual({ kind: "error", message: "guard's action.run hook ran longer than 50 ms" });
    expect(runtime.running("com.example.guard")).toBe(true);
    await tick(320);
    expect(runtime.running("com.example.guard")).toBe(false);
    expect(pool.rendererOf("com.example.guard")).toBeUndefined();
  });

  it("is the gate's hook runner for its own plugins", async () => {
    const { runtime } = setup({ "com.example.guard": { hooks: { "action.run": () => hook.veto("no") } } });
    runtime.register({ manifest: hooked("com.example.guard", ["action.run"]), tier: "directory", bundle: "" });
    const runners: { run: (id: string, hook: string, value: unknown, budgetMs?: number) => Promise<unknown>; owns?: (id: string) => boolean }[] = [];
    const ledger = { enable: async () => [], activate: async () => {}, activity: async () => ({}), onEvent: () => () => {} };
    const stop = connectKernel(runtime, { useRuntime: () => {}, useHooks: (run, owns) => void runners.push({ run, owns }) }, ledger);
    expect(runners[0].owns!("com.example.guard")).toBe(true);
    expect(runners[0].owns!("com.example.wasm")).toBe(false);
    expect(await runners[0].run("com.example.guard", "action.run", { params: {} }, 1000)).toEqual({ kind: "veto", reason: "no" });
    stop();
  });

  it("runs the plugin's upgrade function one step at a time", async () => {
    const { runtime } = setup({
      "com.example.up": { upgrade: (version, value) => { if ((value as { refuse?: boolean }).refuse) throw new Error("cannot"); return { ...(value as object), [`v${version + 1}`]: true }; } },
      "com.example.none": {},
    });
    runtime.register({ manifest: manifest("com.example.up"), tier: "directory", bundle: "" });
    runtime.register({ manifest: manifest("com.example.none"), tier: "directory", bundle: "" });
    expect(await runtime.upgradeRecord("com.example.up", 1, { doi: "x" })).toEqual({ doi: "x", v2: true });
    await expect(runtime.upgradeRecord("com.example.up", 1, { refuse: true })).rejects.toThrow("cannot");
    await expect(runtime.upgradeRecord("com.example.none", 1, {})).rejects.toThrow("no upgrade function");
  });
});
