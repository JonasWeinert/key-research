import { describe, expect, it, vi } from "vitest";
import type { Manifest } from "@key/plugin-api";
import { PluginNet } from "./net";
import { MAX_CALL_BYTES, migratePluginSettings, serviceCall, type ServiceDeps } from "./services";

const manifest = { id: "org.example.p", name: "P", version: "1.0.0", events: [{ event: "library.item.created" }] } as unknown as Manifest;
function deps(over: Partial<ServiceDeps> = {}) {
  const reply = vi.fn(async (_caller: unknown, action: string) => ({ ok: true as const, result: action }));
  return { reply, deps: { kernel: { reply }, manifest: (id: string) => (id === manifest.id ? manifest : undefined), ...over } as ServiceDeps };
}

describe("a JS plugin's kernel services", () => {
  it("runs its data calls as the plugin's own plugin.data.* actions, in the workspace it names", async () => {
    const { reply, deps: d } = deps();
    const answer = await serviceCall(d, "org.example.p", "data.field.set", { workspaceId: "w1", item: { kind: "source", id: "s1" }, field: "minutes", data: 4 });
    expect(answer).toEqual({ ok: true, result: "plugin.data.field.set" });
    expect(reply).toHaveBeenCalledWith({ kind: "plugin", pluginId: "org.example.p" }, "plugin.data.field.set", expect.objectContaining({ field: "minutes" }), { workspaceId: "w1" });
  });
  it("refuses calls without a workspace, oversized calls and unknown plugins", async () => {
    const { reply, deps: d } = deps();
    expect(await serviceCall(d, "org.example.p", "data.record.get", { collection: "c", id: "1" })).toMatchObject({ ok: false, error: { code: "invalid_params" } });
    expect(await serviceCall(d, "org.example.p", "data.record.put", { workspaceId: "w1", collection: "c", data: "x".repeat(MAX_CALL_BYTES) })).toMatchObject({ ok: false, error: { code: "quota_exceeded" } });
    expect(await serviceCall(d, "org.example.other", "data.field.get", { workspaceId: "w1" })).toMatchObject({ ok: false, error: { code: "target_unavailable" } });
    expect(reply).not.toHaveBeenCalled();
    expect(await serviceCall(d, "org.example.p", "actions.run", {})).toBeUndefined();
  });
  it("turns the store's coded failures into codes (the hard quota)", async () => {
    const { deps: d } = deps({ kernel: { reply: async () => ({ ok: false, error: { action: "plugin.data.record.put", code: "execution_failed", message: "quota_exceeded: org.example.p's data would take 70000000 bytes" } }) } });
    expect(await serviceCall(d, "org.example.p", "data.record.put", { workspaceId: "w1", collection: "c", data: {} })).toMatchObject({ ok: false, error: { code: "quota_exceeded" } });
  });
  it("publishes only the plugin's own facts", async () => {
    const publish = vi.fn(async () => []);
    const { deps: d } = deps({ publish });
    expect(await serviceCall(d, "org.example.p", "events.publish", { name: "library.item.deleted" })).toMatchObject({ ok: false, error: { code: "scope_denied" } });
    expect(await serviceCall(d, "org.example.p", "events.publish", { name: "org.example.p.counted", data: { n: 1 }, workspaceId: "w1" })).toEqual({ ok: true, result: null });
    expect(publish).toHaveBeenCalledWith("org.example.p", [{ name: "org.example.p.counted", workspaceId: "w1", data: { n: 1 } }]);
    expect(await serviceCall(d, "org.example.p", "events.subscriptions", null)).toEqual({ ok: true, result: [{ event: "library.item.created" }] });
  });
  it("reads and writes settings through the kernel's store, which validates them", async () => {
    const set = vi.fn(async () => { throw new Error("invalid_params: pace is one of slow, fast"); });
    const { deps: d } = deps({ settings: { get: async () => ({ pace: "slow" }), set } });
    expect(await serviceCall(d, "org.example.p", "settings.get", null)).toEqual({ ok: true, result: { pace: "slow" } });
    expect(await serviceCall(d, "org.example.p", "settings.set", { values: { pace: "walk" } })).toMatchObject({ ok: false, error: { code: "invalid_params", message: "pace is one of slow, fast" } });
  });
  it("fetches through the kernel's net service, which decides every hop", async () => {
    const decide = vi.fn(async (_p: string, url: string) => (url.startsWith("https://api.example.org/") ? { verdict: "allow" as const } : { verdict: "refuse" as const, status: 403, code: "scope_denied", message: `${url} is not in the grant` }));
    const hop = vi.fn(async (_p: string, r: { url: string }) => r.url.endsWith("/moved")
      ? { ok: true as const, result: { status: 302, headers: [], body: "", location: "https://evil.example.com/" } }
      : { ok: true as const, result: { status: 200, headers: [], body: "aGk=" } });
    const { deps: d } = deps({ net: new PluginNet({ decide, hop }) });
    expect(await serviceCall(d, "org.example.p", "net.fetch", { url: "https://api.example.org/a" })).toEqual({ ok: true, result: { status: 200, headers: [], body: "aGk=" } });
    expect(await serviceCall(d, "org.example.p", "net.fetch", { url: "https://elsewhere.example.com/" })).toMatchObject({ ok: false, error: { code: "scope_denied" } });
    // A redirect off the grant is refused before the second hop is fetched.
    expect(await serviceCall(d, "org.example.p", "net.fetch", { url: "https://api.example.org/moved" })).toMatchObject({ ok: false, error: { code: "scope_denied" } });
    expect(hop.mock.calls.map((c) => c[1].url)).toEqual(["https://api.example.org/a", "https://api.example.org/moved"]);
    expect(await serviceCall(d, "org.example.p", "net.fetch", { url: "https://api.example.org/a", method: "TRACE" })).toMatchObject({ ok: false, error: { code: "invalid_params" } });
  });
  it("without the net service or a settings store, says so", async () => {
    const { deps: d } = deps();
    expect(await serviceCall(d, "org.example.p", "net.fetch", { url: "https://api.example.org/" })).toMatchObject({ ok: false, error: { code: "target_unavailable" } });
    expect(await serviceCall(d, "org.example.p", "settings.get", null)).toMatchObject({ ok: false, error: { code: "target_unavailable" } });
  });
});

describe("moving main's old settings file into the kernel", () => {
  const file = (text: string | undefined) => ({ text, read() { return this.text; }, write: vi.fn(function (this: { text?: string }, t: string) { this.text = t; }), retire: vi.fn() });
  it("imports what the kernel knows, keeps the rest and retires an emptied file", async () => {
    const invoke = vi.fn(async () => ({ imported: ["org.a"], pending: ["org.b"], dropped: [] }));
    const f = file(JSON.stringify({ "org.a": { pace: "fast" }, "org.b": { x: 1 } }));
    expect(await migratePluginSettings({ invoke } as never, f)).toEqual({ imported: ["org.a"], pending: ["org.b"], dropped: [] });
    expect(invoke).toHaveBeenCalledWith("plugins.settings.import", { settings: { "org.a": { pace: "fast" }, "org.b": { x: 1 } } });
    expect(JSON.parse(f.text!)).toEqual({ "org.b": { x: 1 } });
    expect(f.retire).not.toHaveBeenCalled();
    const all = file(JSON.stringify({ "org.a": {} }));
    await migratePluginSettings({ invoke: async () => ({ imported: ["org.a"], pending: [], dropped: [] }) } as never, all);
    expect(all.retire).toHaveBeenCalled();
  });
  it("does nothing without a file or with an unreadable one", async () => {
    const invoke = vi.fn();
    expect(await migratePluginSettings({ invoke } as never, file(undefined))).toBeUndefined();
    expect(await migratePluginSettings({ invoke } as never, file("{oops"))).toBeUndefined();
    expect(invoke).not.toHaveBeenCalled();
  });
});
