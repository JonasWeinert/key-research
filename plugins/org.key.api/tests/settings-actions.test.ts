// Settings › Local API & command line and › Command Line. Every action is exposed to clients (2026-12-04). The
// changes (tokens, the listener, sessions, the shell's PATH) are shell-only (manifest `shellOnly`,
// which implies `personOnly`): in Key's windows only a workspace shell runs them, not a view in it,
// a plugin's page window or main; the local API, MCP and the CLI see them and may call them, and
// Key asks the person first (the kernel decides; crates/key-kernel/tests/settings_actions.rs
// covers every caller). No preload bridge names either plugin any more.
import { readFileSync } from "node:fs";
import type { IpcMain } from "electron";
import { describe, expect, it, vi } from "vitest";
import { ActionCatalogueService, type ActionHosts } from "../../../apps/key-office/apps/key/src/main/actions";
import { registerActionIpc } from "../../../apps/key-office/apps/key/src/main/actions-ipc";
import { MainPlugins, PACKAGE_MAIN_ACTIONS, PACKAGE_MAIN_SPECS, type MainPlugin } from "../../../apps/key-office/apps/key/src/main/app-plugins";
import type { ActionCatalogue } from "../../../apps/key-office/apps/key/src/shared/actions";
import { ExternalActions } from "../main/dispatch";
import { ApiHttpHandler } from "../main/http";
import { request, MemoryResponse } from "../main/http-testing";
import { ApiMcp } from "../main/mcp";
import { sdkHttpClient } from "../main/mcp-testing";
import { grant } from "../main/testing";
import { mcpToolName } from "../main/tools";

const SETTINGS = ["api.status", "api.configure", "api.clients.issue", "api.clients.update", "api.clients.revoke", "api.clients.activity", "api.sessions.stop", "cli.install.status", "cli.install.add", "cli.install.remove"];
/** What reads state only: plain actions, run from anywhere. */
const READS = ["api.status", "cli.install.status"];
const repo = new URL("../../../", import.meta.url);

/** The packages' main halves as far as these actions go: each answers with its own name. */
const fake = (id: string, prefix: string): MainPlugin => ({
  id,
  async activate(context) {
    const off = context.actions(Object.fromEntries(SETTINGS.filter((n) => n.startsWith(prefix)).map((name) => [name, async (params: Record<string, unknown>) => ({ ran: name, params })])));
    return { async stop() { off(); } };
  },
});

async function setup() {
  const plugins = new MainPlugins([fake("org.key.api", "api."), fake("org.key.cli", "cli.")]);
  await plugins.activate(() => ({}) as never);
  // The host lists key-actions' actions and its packages' (the library's among them): the published catalogue's desktop part.
  const published: ActionCatalogue = JSON.parse(readFileSync(new URL("docs/api/catalogue.json", repo), "utf8"));
  const desktop: ActionCatalogue = { version: 1, actions: published.actions.filter((a) => a.target === "desktop") };
  const service = new ActionCatalogueService({
    desktop: vi.fn(async (command: string) => command === "actions_list" ? desktop : { ok: true, result: { total: 7 } }) as ActionHosts["desktop"],
    office: { list: async () => [], run: vi.fn() },
    main: { handles: (name) => plugins.handlesAction(name), list: async () => plugins.actionSpecs(), run: (name, params, options) => plugins.runAction(name, params, options), packageActions: () => PACKAGE_MAIN_ACTIONS },
  });
  const token = `key_${"c".repeat(43)}`, client = { id: "client", name: "Everything", createdAt: "", grant: grant({ fileRoots: ["/"] }) };
  const actions = new ExternalActions({ catalogue: service, credentials: { current: async () => client }, confirm: async () => true });
  const mcp = new ApiMcp(actions, { profile: "all" });
  const handler = new ApiHttpHandler({ credentials: { authenticate: async (value) => value === token ? client : undefined }, actions, mcp: (id, w, req, res) => mcp.handle(id, w, req, res) });
  const rest = async (method: "GET" | "POST", path: string, body?: unknown) => {
    const res = new MemoryResponse();
    await handler.handle(request(body === undefined ? "" : JSON.stringify(body), { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "content-type": "application/json" }) }, path, method), res.response, 47616);
    return res;
  };
  return { plugins, service, handler, token, rest };
}

describe("the Settings pages' actions", () => {
  it("are the packages' manifest actions, run in main; the changes are shell-only", () => {
    const specs = PACKAGE_MAIN_SPECS.filter((s) => SETTINGS.includes(s.name));
    expect(specs.map((s) => s.name).sort()).toEqual([...SETTINGS].sort());
    for (const id of ["org.key.api", "org.key.cli"]) {
      const manifest = JSON.parse(readFileSync(new URL(`plugins/${id}/manifest.json`, repo), "utf8"));
      for (const action of manifest.contributes.actions) {
        const change = !READS.includes(action.name);
        expect([action.name, !!action.personOnly, !!action.shellOnly, action.target]).toEqual([action.name, change, change, "main"]);
      }
    }
  });

  it("change things from a workspace shell only, not from a view in it or from main", async () => {
    const { plugins, service } = await setup();
    // The renderer's action IPC as main/shell-main.ts registers it: sender 7 is a window's shell, 8 a view.
    const handlers = new Map<string, (...args: unknown[]) => Promise<unknown>>();
    registerActionIpc({ handle: (name: string, handler: (...args: unknown[]) => Promise<unknown>) => { handlers.set(name, handler); } } as unknown as Pick<IpcMain, "handle">, service, () => 1, (sender) => (sender === 7 ? "shell" : "view"));
    const params = (name: string) => ({ workspaceId: "w1", ...(name.endsWith(".add") || name.endsWith(".remove") ? { dir: "/usr/local/bin" } : {}), ...(name === "api.configure" ? { enabled: true, port: 47616 } : {}), ...(name === "api.clients.issue" ? { name: "Agent", grant: grant() } : {}), ...(name === "api.clients.revoke" || name === "api.sessions.stop" ? { id: "c" } : {}), ...(name === "api.clients.update" ? { id: "c", grant: grant() } : {}), ...(name === "api.clients.activity" ? { clientId: "c" } : {}) });
    const from = (sender: number, name: string) => handlers.get("key:action")!({ sender: { id: sender } }, name, params(name));
    try {
      for (const name of SETTINGS) {
        expect(await from(7, name), name).toMatchObject({ ok: true, result: { ran: name } });
        const elsewhere = READS.includes(name) ? { ok: true } : { ok: false, error: { code: "scope_denied" } };
        expect(await from(8, name), name).toMatchObject(elsewhere);
        expect(await service.reply(name, params(name)), `${name} for main`).toMatchObject(elsewhere);
      }
      // Main's own listing for the person's window shows them.
      const listed = (await service.listFor({ kind: "ui", windowId: 1 }, "w1")).actions.map((a) => a.name);
      expect(SETTINGS.every((name) => listed.includes(name))).toBe(true);
    } finally { await plugins.stop(); }
  });

  it("are listed over REST and MCP and run once the person allows them", async () => {
    const { plugins, handler, token, rest } = await setup();
    const { client: sdk } = await sdkHttpClient(handler, token);
    try {
      const listed = (await rest("GET", "/v1/actions?workspaceId=w1")).body as { actions: { name: string }[] };
      const names = listed.actions.map((a) => a.name);
      expect(SETTINGS.every((n) => names.includes(n))).toBe(true);
      const tools = (await sdk.listTools()).tools.map((t) => t.name);
      expect(SETTINGS.map(mcpToolName).every((t) => tools.includes(t))).toBe(true);
      const res = await rest("POST", `/v1/actions/api.status?workspaceId=w1`, { workspaceId: "w1" });
      expect(res.body).toMatchObject({ ok: true, result: { ran: "api.status" } });
    } finally { await sdk.close(); await plugins.stop(); }
  }, 30_000);

  it("are in the published catalogue and MCP tools (docs/api), as is every package action", () => {
    const catalogue = JSON.parse(readFileSync(new URL("docs/api/catalogue.json", repo), "utf8")) as ActionCatalogue;
    const tools = JSON.parse(readFileSync(new URL("docs/api/mcp-tools.json", repo), "utf8")) as { tools: { name: string }[] };
    const published = new Set(catalogue.actions.map((a) => a.name));
    expect(SETTINGS.filter((n) => !published.has(n))).toEqual([]);
    expect(SETTINGS.map(mcpToolName).filter((t) => !tools.tools.some((x) => x.name === t))).toEqual([]);
    // Every first-party package action is published (first-party plugins opt out of nothing).
    expect(PACKAGE_MAIN_SPECS.map((s) => s.name).filter((n) => !published.has(n))).toEqual([]);
  });
});
