import { PassThrough } from "node:stream";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { startProxy } from "../../../apps/key-office/packages/key-mcp/index.mjs";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ACTION_ALIASES, ActionCatalogueService, type ActionHosts } from "../../../apps/key-office/apps/key/src/main/actions";
import { WorkspaceActions } from "../../../apps/key-office/apps/key/src/main/actions-workspace";
import { MainPlugins, PACKAGE_MAIN_ACTIONS } from "../../../apps/key-office/apps/key/src/main/app-plugins";
import { KEY_ACTION_NAMES, OfficeActions } from "../../org.key.office/main/office-actions";
import { uiActionSpecs } from "../../../apps/key-office/apps/key/src/shared/actions-ui";
import type { ActionCatalogue } from "../../../apps/key-office/apps/key/src/shared/actions";
import { ExternalActions } from "../main/dispatch";
import { OfficeScope } from "../main/office-scope";
import { ApiMcp } from "../main/mcp";
import { mcpToolName } from "../main/tools";
import { ApiHttpHandler } from "../main/http";
import { fixture, grant } from "../main/testing";
import { request, MemoryResponse } from "../main/http-testing";
import { inProcessApiFetch, sdkHttpClient } from "../main/mcp-testing";
import { toolResult } from "../main/tools";
let fixtureDirectory: string | undefined;
/** Actions checked at once in the exhaustive contract test. */
const CONTRACT_LANES = 8;
/** The office host's own command name for a register name. */
const officeHost = (name: string) => !name.startsWith("office.") ? name : Object.entries(ACTION_ALIASES).find(([, current]) => current === name)?.[0] ?? name.slice("office.".length);
const officeRegister = (host: string) => ACTION_ALIASES[host] ?? `office.${host}`;
/** Key's own office actions (main composes them; the office host does not list them). */
const composed = KEY_ACTION_NAMES.map(officeRegister);
afterEach(async () => { if (fixtureDirectory) await rm(fixtureDirectory, { recursive: true, force: true }); });
const root = new URL("../../../", import.meta.url);
const catalogue: ActionCatalogue = JSON.parse(readFileSync(new URL("docs/api/catalogue.json", root), "utf8"));
function minimum(schema: any): unknown {
  if (schema.enum) return schema.enum[0]; if (schema.const !== undefined) return schema.const;
  if (schema.oneOf || schema.anyOf) return minimum((schema.oneOf ?? schema.anyOf)[0]);
  const type = Array.isArray(schema.type) ? schema.type.find((t: string) => t !== "null") : schema.type;
  if (type === "object") return Object.fromEntries((schema.required ?? []).map((key: string) => [key, minimum(schema.properties?.[key] ?? {})]));
  if (type === "array") return Array.from({ length: schema.minItems ?? 0 }, () => minimum(schema.items ?? {}));
  if (type === "integer" || type === "number") return schema.minimum ?? 1; if (type === "boolean") return false; return "fixture";
}
/** Main's action host as index.ts builds it: its workspace actions and packages' main-side
 *  actions (no package's main part runs here; their closed inputs are refused first). */
function mainHost(workspace: WorkspaceActions): NonNullable<ActionHosts["main"]> {
  const plugins = new MainPlugins([]);
  return {
    handles: (name) => workspace.handles(name) || plugins.handlesAction(name),
    list: async (workspaceId) => [...await workspace.list(workspaceId), ...plugins.actionSpecs()],
    run: (name, params, options) => plugins.handlesAction(name) ? plugins.runAction(name, params, options) : workspace.run(name, params, options),
    packageActions: () => PACKAGE_MAIN_ACTIONS,
  };
}
describe("exhaustive REST / SDK MCP catalogue contract", () => {
  it("rejects a closed input for every exported action with identical Rust/Office/UI errors", async () => {
    const dir = await mkdtemp(join(tmpdir(), "key-api-contract-files-")), path = join(dir, "input.docx"); fixtureDirectory = dir; await writeFile(path, "No engine may open this fixture");
    const cases = new Map(catalogue.actions.map(spec => [spec.name, { $b2_unknown: true, ...minimum(spec.params) as object, ...(spec.params.properties && Object.hasOwn(spec.params.properties as object, "workspaceId") ? { workspaceId: "w1" } : {}), ...(Object.hasOwn((spec.params.properties ?? {}) as object, "path") && (spec.params.required as string[] | undefined)?.includes("path") ? { path } : {}) }]));
    const rustNames = catalogue.actions.filter(spec => spec.target !== "renderer" && !spec.name.startsWith("ui.") && !composed.includes(spec.name));
    // Built once per run by vitest's global setup (KEY_CONTRACT_FIXTURE); run alone, the script builds it.
    const rustFixture: [string, string[]] = process.env.KEY_CONTRACT_FIXTURE ? [process.env.KEY_CONTRACT_FIXTURE, []] : [process.execPath, [fileURLToPath(new URL("apps/key-office/scripts/api-contract-fixture.mjs", root))]];
    const rust = JSON.parse(execFileSync(rustFixture[0], rustFixture[1], { input: JSON.stringify(rustNames.map(spec => ({ name: officeHost(spec.name), target: spec.target, params: cases.get(spec.name) }))), encoding: "utf8", maxBuffer: 4 * 1024 * 1024 }));
    const desktop: ActionCatalogue = { version: 1, actions: catalogue.actions.filter(spec => spec.target === "desktop") }, main: ActionCatalogue = { version: 1, actions: catalogue.actions.filter(spec => spec.target === "main" && !/^(ui|os)\./.test(spec.name) && !PACKAGE_MAIN_ACTIONS.has(spec.name)) };
    const mutate = vi.fn(() => { throw Error("Closed input attempted a mutation"); });
    const transport = async (command: string, args: any): Promise<any> => {
      if (command === "actions_list") return desktop; if (command === "actions_main_list") return main;
      if (!["actions_run", "actions_main_prepare"].includes(command)) return mutate();
      expect(args.params).toEqual(cases.get(args.action)); return { ok: false, error: rust[args.action] };
    };
    const office = new OfficeActions({ office: async (command, args) => {
      if (command === "actions.list") return { result: { actions: catalogue.actions.filter(spec => spec.target === "office" && !composed.includes(spec.name)).map(spec => ({ ...spec, name: officeHost(spec.name) })) } };
      expect(command).toBe("actions.run"); expect(args.params).toEqual(cases.get(officeRegister(args.action as string))); throw Error(rust[args.action as string]);
    }, library: mutate });
    const windows = fixture();
    const service = new ActionCatalogueService({ desktop: transport as ActionHosts["desktop"], office,
      main: mainHost(new WorkspaceActions({ registry: { invoke: transport, rename: mutate, setAppearance: mutate }, refreshWorkspaces: mutate, launcherChanged: mutate })),
      ui: { list: uiActionSpecs, run: (name, params) => windows.service.run(name, params) },
    });
    const client = { id: "client", name: "Contract", createdAt: "", grant: grant({ fileRoots: ["/"] }) };
    const actions = new ExternalActions({ catalogue: service, credentials: { current: async () => client }, confirm: async () => true, office: new OfficeScope({ ownerOf: () => "w1", info: async () => ({ path: null }) }) });
    const mcp = new ApiMcp(actions, { profile: "all" }), token = `key_${"a".repeat(43)}`;
    const handler = new ApiHttpHandler({ credentials: { authenticate: async value => value === token ? client : undefined }, actions, mcp: (id, w, req, res) => mcp.handle(id, w, req, res) });
    const { client: sdk } = await sdkHttpClient(handler, token);
    const input = new PassThrough(), output = new PassThrough();
    const proxy = await startProxy({ environment: { KEY_API_TOKEN: token, KEY_WORKSPACE_ID: "w1" }, input, output, fetch: inProcessApiFetch(handler) });
    const stdio = new Client({ name: "stdio-contract", version: "1" });
    await stdio.connect(new StdioServerTransport(output, input));
    try {
      expect((await stdio.listTools()).tools.map(tool => tool.name)).toEqual(catalogue.actions.map(spec => mcpToolName(spec.name)));
      expect((await sdk.listTools()).tools.map(tool => tool.name)).toEqual(catalogue.actions.map(spec => mcpToolName(spec.name)));
      // Each action over REST, then both MCP clients; actions run CONTRACT_LANES at a time over
      // the same connections (every call is independent and nothing runs: closed inputs only).
      const check = async (spec: (typeof catalogue.actions)[number]) => {
        const params = cases.get(spec.name)!, res = new MemoryResponse();
        await handler.handle(request(JSON.stringify(params), { authorization: `Bearer ${token}`, "content-type": "application/json" }, `/v1/actions/${spec.name}?workspaceId=w1`, "POST"), res.response, 47616);
        const reply = res.body as any;
        // Installing a plugin is the person's act alone: the kernel refuses every client first.
        if (spec.name === "plugin.install") { expect([res.statusCode, reply.error?.code]).toEqual([403, "scope_denied"]); }
        else { expect(reply.ok, spec.name).toBe(false); expect(reply.error?.message, spec.name).toContain("$b2_unknown"); }
        const [viaSdk, viaStdio] = await Promise.all([sdk.callTool({ name: mcpToolName(spec.name), arguments: params }), stdio.callTool({ name: mcpToolName(spec.name), arguments: params })]);
        expect(viaSdk, spec.name).toEqual(toolResult(reply));
        expect(viaStdio, spec.name).toEqual(toolResult(reply));
      };
      const queue = [...catalogue.actions];
      await Promise.all(Array.from({ length: CONTRACT_LANES }, async () => { for (let spec = queue.shift(); spec; spec = queue.shift()) await check(spec); }));
      expect(mutate).not.toHaveBeenCalled(); expect(windows.activate).not.toHaveBeenCalled(); expect(windows.close).not.toHaveBeenCalled();
    } finally { await stdio.close(); await proxy.close(); input.destroy(); output.destroy(); await sdk.close(); await rm(dir, { recursive: true, force: true }); }
  }, 120_000); // About 15 s: the Rust fixture is built before any test runs (test-global.ts).
  it("accepts deprecated names on invoke, never lists them, and refuses out-of-scope calls identically over HTTP and MCP", async () => {
    const token = `key_${"b".repeat(43)}`, client = { id: "client", name: "Scoped", createdAt: "", grant: grant({ readOnly: true, preapprovedDestructive: false, actionNames: ["library.*", "note.*", "ui.context"], os: [] }) };
    const f = fixture(); const actions = new ExternalActions({ catalogue: f.service, credentials: { current: async () => client } });
    const mcp = new ApiMcp(actions, { profile: "all" }), handler = new ApiHttpHandler({ credentials: { authenticate: async value => value === token ? client : undefined }, actions, mcp: (id, w, req, res) => mcp.handle(id, w, req, res) });
    const { client: sdk } = await sdkHttpClient(handler, token);
    const rest = async (name: string, params: unknown) => { const res = new MemoryResponse(); await handler.handle(request(JSON.stringify(params), { authorization: `Bearer ${token}`, "content-type": "application/json" }, `/v1/actions/${name}?workspaceId=w1`, "POST"), res.response, 47616); return res; };
    try {
      const listed = new MemoryResponse(); await handler.handle(request("", { authorization: `Bearer ${token}` }, "/v1/actions?workspaceId=w1", "GET"), listed.response, 47616);
      const names = (listed.body as { actions: { name: string; mutates: boolean }[] }).actions.map(action => action.name), tools = (await sdk.listTools()).tools.map(tool => tool.name);
      expect(tools).toEqual(names.map(mcpToolName)); expect(names).toContain("library.summary.get"); expect(names).toContain("note.get");
      expect(names.filter(name => name in ACTION_ALIASES)).toEqual([]);
      expect(names.some(name => name.startsWith("database.") || name.startsWith("os.") || name === "note.delete")).toBe(false);
      // An alias runs the current action with the same reply over both transports.
      const viaAlias = await rest("library.summary", { workspaceId: "w1" }); expect(viaAlias.statusCode).toBe(200);
      expect(await sdk.callTool({ name: "library.summary", arguments: { workspaceId: "w1" } })).toEqual(toolResult(viaAlias.body as never));
      expect(await sdk.callTool({ name: "library_summary", arguments: { workspaceId: "w1" } })).toEqual(toolResult(viaAlias.body as never));
      expect(f.desktop).toHaveBeenCalledWith("actions_run", { action: "library.summary.get", params: { workspaceId: "w1" } }, "w1");
      // Validation and scope refusals are the same body over HTTP and MCP.
      for (const [name, params, status] of [["library.noSuchAction", { workspaceId: "w1" }, 404], ["note.delete", { workspaceId: "w1", id: "n" }, 403], ["library.note.delete", { workspaceId: "w1", id: "n" }, 403], ["database.open", { workspaceId: "w1", databaseId: "d" }, 403], ["os.share.show", { windowId: 1 }, 403], ["ui.content.open", { windowId: 1, workspaceId: "w1", content: { section: "sources" } }, 403]] as const) {
        const res = await rest(name, params); expect(res.statusCode, name).toBe(status);
        const body = res.body as { ok?: false; error: { code: string; message: string } };
        const tool = await sdk.callTool({ name: mcpToolName(name), arguments: params });
        expect(tool, name).toEqual(body.ok === false ? toolResult(body as never) : { isError: true, content: [{ type: "text", text: JSON.stringify({ error: body.error }) }], structuredContent: { error: body.error } });
      }
    } finally { await sdk.close(); }
  });
});
