// org.key.api's session seam on loopback: a session caller's grant, where its questions go,
// and that its token dies with the session.
import { afterEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ActionReply, ActionSpec } from "../../../apps/key-office/apps/key/src/shared/actions";
import { ApiSessionHost } from "../main/sessions";

const spec = (name: string, extra: Partial<ActionSpec> = {}): ActionSpec => ({
  name, title: name, description: name, kinds: [], mutates: false, contexts: ["workspace"], target: "desktop",
  params: { type: "object", additionalProperties: true }, result: { type: "object" }, ...extra,
});
const actions = [
  spec("library.source.get"),
  spec("library.source.delete", { mutates: true, destructive: true }),
  spec("os.dialog.open", { mutates: false, target: "main" }),
  spec("os.url.open", { target: "main" }),
  spec("os.share.items", { target: "main" }),
  spec("os.file.open", { target: "main" }),
];
const stops: (() => Promise<void>)[] = [];
afterEach(async () => { for (const stop of stops.splice(0)) await stop(); });

function host() {
  const asked: string[] = [];
  const ran: string[] = [];
  const sessions = new ApiSessionHost({
    catalogue: {
      list: async () => ({ version: 1, actions: structuredClone(actions) }),
      describe: async (name) => structuredClone(actions.find((a) => a.name === name)),
      reply: async (name): Promise<ActionReply> => { ran.push(name); return { ok: true, result: { name } }; },
    },
    workspaceExists: async () => true,
    confirmInKey: async (_client, s) => { asked.push(`key:${s.name}`); return true; },
  });
  stops.push(() => sessions.stop());
  return { sessions, asked, ran };
}

async function rpc(session: { mcp: { url: string; headers: Record<string, string> } }, method: string, params: object, workspaceId?: string) {
  const url = new URL(session.mcp.url);
  if (workspaceId) url.searchParams.set("workspaceId", workspaceId);
  const response = await fetch(url, { method: "POST", headers: { ...session.mcp.headers, "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  return { status: response.status, body: await response.json() };
}

describe("ApiSessionHost", () => {
  it("grants one workspace, sends destructive calls to the session and sealed OS calls to Key", async () => {
    const { sessions, asked, ran } = host();
    const session = await sessions.open({ name: "Agent: Test", workspaceId: "w", confirm: async (s) => { asked.push(`session:${s.name}`); return true; }, stop: async () => {} });
    const listed = (await rpc(session, "tools/list", {})).body.result.tools.map((t: { name: string }) => t.name);
    // Links and open OS services are outside a session's grant; dialogs are in, and always ask.
    // An agent's session lists the core set (delete is reached through key_run_action or by name).
    expect(listed).toEqual(["library_source_get", "os_dialog_open", "key_find_actions", "key_run_action"]);
    expect(session.mcp.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp\?workspaceId=w$/);
    expect((await rpc(session, "tools/call", { name: "library_source_delete", arguments: { workspaceId: "w", ids: ["a"] } })).body.result.isError).toBeUndefined();
    expect((await rpc(session, "tools/call", { name: "os_dialog_open", arguments: {} })).body.result.isError).toBeUndefined();
    expect(asked).toEqual(["session:library.source.delete", "key:os.dialog.open"]);
    const elsewhere = await rpc(session, "tools/list", {}, "other");
    expect(JSON.stringify(elsewhere.body)).toMatch(/outside this client's grant/);
    expect(ran).toEqual(["library.source.delete", "os.dialog.open"]);
  });

  it("refuses another session's token, and the endpoint closes with its last session", async () => {
    const { sessions } = host();
    const one = await sessions.open({ name: "One", workspaceId: "w", confirm: async () => false, stop: async () => {} });
    const two = await sessions.open({ name: "Two", workspaceId: "w", confirm: async () => false, stop: async () => {} });
    expect(new URL(one.mcp.url).port).toBe(new URL(two.mcp.url).port);
    await two.close();
    expect((await rpc(two, "tools/list", {})).status).toBe(401);
    expect((await rpc(one, "tools/list", {})).status).toBe(200);
    await one.close();
    await expect(rpc(one, "tools/list", {})).rejects.toThrow();
  });

  it("grants the thread's folder and nothing else, lists sessions and stops them from Settings", async () => {
    const { sessions, ran } = host();
    const root = realpathSync(mkdtempSync(join(tmpdir(), "key-api-session-")));
    stops.push(async () => rmSync(root, { recursive: true, force: true }));
    const folder = join(root, "thesis"), outside = join(root, "elsewhere");
    for (const dir of [folder, outside]) mkdirSync(dir);
    writeFileSync(join(folder, "draft.docx"), "x"); writeFileSync(join(outside, "secret.docx"), "x");
    let stopped = 0;
    const session = await sessions.open({ name: "Tidy the methods", workspaceId: "w", folder, confirm: async () => false, stop: async () => { stopped++; } });
    const listed = (await rpc(session, "tools/list", {})).body.result.tools.map((t: { name: string }) => t.name);
    expect(listed).toContain("os_file_open");
    const inside = await rpc(session, "tools/call", { name: "os_file_open", arguments: { path: join(folder, "draft.docx") } });
    expect(inside.body.result.isError).toBeUndefined();
    const refused = await rpc(session, "tools/call", { name: "os_file_open", arguments: { path: join(outside, "secret.docx") } });
    expect(refused.body.result.isError).toBe(true);
    expect(ran).toEqual(["os.file.open"]);
    // Without a folder there are no file actions at all.
    const bare = await sessions.open({ name: "No folder", workspaceId: "w", confirm: async () => false, stop: async () => {} });
    expect((await rpc(bare, "tools/list", {})).body.result.tools.map((t: { name: string }) => t.name)).not.toContain("os_file_open");
    expect((await sessions.list()).map((s) => [s.name, s.workspaceId, s.fileRoots])).toEqual([["Tidy the methods", "w", [folder]], ["No folder", "w", []]]);
    await sessions.stopSession(session.clientId);
    expect(stopped).toBe(1);
    expect((await rpc(session, "tools/list", {})).status).toBe(401);
    expect((await sessions.list()).map((s) => s.name)).toEqual(["No folder"]);
    await expect(sessions.stopSession(session.clientId)).rejects.toThrow(/already ended/);
  });
});
