// K9: org.key.api, org.key.cli and org.key.agent as app plugins on the kernel's lifecycle.
// Turning one off in Settings › Plugins (the kernel's `plugins.disable`) stops its server or
// sessions and refuses its callers; turning it on starts them again.
import { afterAll, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MainPlugins, type MainPluginContext } from "../../../apps/key-office/apps/key/src/main/app-plugins";
import { kernel } from "../../../apps/key-office/apps/key/src/main/kernel/client";
import apiPlugin from "../main/plugin";
import { LocalApiRuntime } from "../main/runtime";
import { ApiSessionHost } from "../main/sessions";
import { pairingGrant } from "../main/pairing";
import { request, MemoryResponse } from "../main/http-testing";
import { fixture } from "../main/testing";

const dirs: string[] = [];
afterAll(async () => {
  // Leave this file's kernel as it found it.
  for (const id of ["org.key.cli", "org.key.agent"]) await kernel().enable(id).catch(() => undefined);
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
});
const folder = async () => { const dir = await mkdtemp(join(tmpdir(), "key-api-lifecycle-")); dirs.push(dir); return dir; };
const state = async (id: string) => (await kernel().plugins()).plugins.find((p) => p.id === id)?.state;

describe("app plugins on the kernel's lifecycle", () => {
  it("org.key.api: turning it off closes the server and refuses its clients; on starts it again", async () => {
    const directory = await folder(), port = 47680 + Math.floor(Math.random() * 40);
    await writeFile(join(directory, "settings.json"), JSON.stringify({ enabled: true, port }));
    const f = fixture();
    const context = (): Omit<MainPluginContext, "onWorkspaceChange" | "onOfficeHostStart" | "onCommand" | "provide" | "service" | "events" | "hostPrelude" | "actions"> => ({
      directory, catalogue: f.service as unknown as MainPluginContext["catalogue"], workspaceExists: async () => true,
      officeDocumentOwner: () => undefined, officeDocumentInfo: async () => ({}), confirm: async () => false, appVersion: "1.0.0",
      workspaces: async () => [{ id: "w1", name: "Thesis" }], workspaceFolders: async () => [{ id: "w1", root: "/Thesis" }], workspaceParent: () => "/", ask: async () => undefined,
      ipc: { handle: vi.fn(), removeHandler: vi.fn() } as unknown as MainPluginContext["ipc"], requireShell: () => undefined,
      openPage: () => { throw Error("No windows in tests"); },
      broadcast: async () => undefined,
      invoke: async () => undefined as never,
      shownWorkspaces: () => [],
    });
    const plugins = new MainPlugins([apiPlugin]);
    const off = kernel().onEvent((name, result) => { if (name === "plugin.stateChanged") void plugins.stateChanged(result as { id: string; state: string }); });
    try {
      await plugins.activate(context);
      const info = () => fetch(`http://127.0.0.1:${port}/v1/info`).then((r) => r.status, () => 0);
      expect(await info()).toBe(200);
      const { client, token } = await kernel().clients.issue("Agent", pairingGrant(true, ["w1"]));
      const summary = () => fetch(`http://127.0.0.1:${port}/v1/actions/library.summary.get?workspaceId=w1`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ workspaceId: "w1" }) }).then((r) => r.status, () => 0);
      expect(await summary()).toBe(200);

      expect(await kernel().disable("org.key.api")).toEqual(["org.key.cli", "org.key.api"]);
      await expect.poll(info, { timeout: 5000 }).toBe(0);
      const refused = await kernel().decide({ caller: { kind: "api", clientId: client.id }, action: "library.summary.get", params: { workspaceId: "w1" }, workspaceId: "w1" });
      expect(refused).toMatchObject({ verdict: "refuse", code: "plugin_disabled" });
      expect(vi.mocked(context().ipc.handle)).toBeDefined();

      await kernel().enable("org.key.cli");
      expect(await state("org.key.api")).not.toBe("disabled");
      await expect.poll(info, { timeout: 5000 }).toBe(200);
      expect(await summary()).toBe(200);
      expect((await kernel().clients.get(client.id))?.name).toBe("Agent");
    } finally { off(); await plugins.stop(); }
  });

  it("org.key.cli: turning it off refuses pairing and CLI callers but not API clients; on restores both", async () => {
    const f = fixture();
    const runtime = new LocalApiRuntime({ directory: await folder(), catalogue: f.service, workspaceExists: async () => true, officeOwner: () => undefined, officeInfo: async () => ({}), confirm: async () => false,
      workspaces: async () => [{ id: "w1", name: "Thesis" }], ask: async () => ({ response: 0, checked: false, workspaceId: "w1" }) });
    const send = async (path: string, body?: unknown, token?: string) => {
      const res = new MemoryResponse();
      await runtime.handler.handle(request(body === undefined ? "" : JSON.stringify(body), { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, path, body === undefined ? "GET" : "POST"), res.response, 47616);
      return res;
    };
    try {
      const paired = await send("/v1/pair", { name: "key on Mac", code: "123-456" });
      expect(paired.statusCode).toBe(200);
      const cli = paired.body as { token: string; client: { id: string; kind: string } };
      expect(cli.client.kind).toBe("cli");
      const api = await runtime.credentials.issue("Agent", pairingGrant(true, ["w1"]));
      const call = (token: string) => send("/v1/actions/library.summary.get?workspaceId=w1", { workspaceId: "w1" }, token);
      expect((await call(cli.token)).statusCode).toBe(200);

      await kernel().disable("org.key.cli");
      expect((await call(cli.token)).body).toMatchObject({ error: { code: "plugin_disabled" } });
      expect((await call(api.token)).statusCode).toBe(200);
      const refused = await send("/v1/pair", { name: "again", code: "123-456" });
      expect([refused.statusCode, (refused.body as { error: { code: string } }).error.code]).toEqual([403, "plugin_disabled"]);
      await expect(runtime.credentials.issue("cli", pairingGrant(true, ["w1"]), "cli")).rejects.toThrow(/Command Line is turned off/);

      await kernel().enable("org.key.cli");
      expect((await call(cli.token)).statusCode).toBe(200);
      expect((await send("/v1/pair", { name: "again", code: "123-456" })).statusCode).toBe(200);
      // One audit trail: the CLI client's calls with how they arrived, including the one refused
      // before any action was decided while the plugin was off.
      const activity = await runtime.credentials.activity(cli.client.id);
      expect(activity.map((a) => [a.action, a.via, a.outcome, a.code ?? null])).toEqual([
        ["library.summary.get", "rest", "ok", null], ["library.summary.get", "rest", "refused", "plugin_disabled"], ["library.summary.get", "rest", "ok", null],
      ]);
      expect(activity[0].caller).toBe(`cli:${cli.client.id}`);
    } finally { await runtime.stop(); }
  });

  it("org.key.agent: turning it off ends its sessions in the kernel; on lets new ones open", async () => {
    const f = fixture();
    const sessions = new ApiSessionHost({ catalogue: f.service, workspaceExists: async () => true, confirmInKey: async () => false });
    const rpc = async (session: { mcp: { url: string; headers: Record<string, string> } }) => {
      const response = await fetch(session.mcp.url, { method: "POST", headers: { ...session.mcp.headers, "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "library_summary_get", arguments: {} } }) });
      return (await response.json()) as { result: { isError?: boolean; structuredContent?: { error?: { code: string } } } };
    };
    try {
      const working = await folder();
      const session = await sessions.open({ name: "Tidy citations", workspaceId: "w1", folder: working, confirm: async () => false, stop: async () => {} });
      expect((await rpc(session)).result.isError).toBeUndefined();
      expect((await sessions.list()).map((s) => s.name)).toEqual(["Tidy citations"]);

      await kernel().disable("org.key.agent");
      expect(await sessions.list()).toEqual([]);
      expect((await rpc(session)).result.structuredContent?.error?.code).toBe("plugin_disabled");
      await expect(sessions.open({ name: "Another", workspaceId: "w1", confirm: async () => false, stop: async () => {} })).rejects.toThrow(/Agent is turned off/);

      await kernel().enable("org.key.agent");
      expect((await rpc(session)).result.structuredContent?.error?.code).toBe("unauthorized");
      const fresh = await sessions.open({ name: "Another", workspaceId: "w1", confirm: async () => false, stop: async () => {} });
      expect((await rpc(fresh)).result.isError).toBeUndefined();
      expect((await kernel().callerActivity({ kind: "agent", sessionId: fresh.clientId })).map((a) => [a.action, a.via, a.outcome])).toEqual([["library.summary.get", "mcp", "ok"]]);
    } finally { await sessions.stop(); }
  });
});
