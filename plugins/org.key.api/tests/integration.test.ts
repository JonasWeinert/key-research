import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LocalApiRuntime } from "../main/runtime";
import { fixture, grant } from "../main/testing";
import { request, MemoryResponse } from "../main/http-testing";
import { approvalDetails } from "../main/approval";
const directories: string[] = [], runtimes: LocalApiRuntime[] = [];
afterEach(async () => { await Promise.all(runtimes.splice(0).map(runtime => runtime.stop())); await Promise.all(directories.splice(0).map(dir => rm(dir, { recursive: true, force: true }))); });
async function setup(confirm: () => Promise<boolean> = async () => true) {
  const directory = await mkdtemp(join(tmpdir(), "key-api-integration-")); directories.push(directory);
  const f = fixture(), createServer = vi.fn(() => { throw Error("Tests must never bind a socket"); });
  const runtime = new LocalApiRuntime({ directory, catalogue: f.service, workspaceExists: async id => id === "w1" || id === "w2", officeOwner: () => undefined, officeInfo: async () => ({ path: null }), confirm, createServer }); runtimes.push(runtime);
  await runtime.start();
  const send = async (token: string, path: string, body?: unknown, response = new MemoryResponse()) => { await runtime.handler.handle(request(body === undefined ? "" : JSON.stringify(body), { authorization: `Bearer ${token}`, "content-type": "application/json" }, path, body === undefined ? "GET" : "POST"), response.response, 47616); return response; };
  return { ...f, runtime, createServer, send };
}
describe("composed local API runtime", () => {
  it("starts off, uses issued/reloaded credentials, routes the real catalogue and streams private ordered replies", async () => {
    const f = await setup(); expect(f.createServer).not.toHaveBeenCalled(); expect((await f.runtime.settings.status()).listening).toBe(false);
    const { client, token } = await f.runtime.settings.issue("Agent", grant({ workspaceIds: ["w1"], preapprovedDestructive: false }));
    const stream = await f.send(token, "/v1/events?workspaceId=w1");
    const result = await f.send(token, "/v1/actions/ui.tab.close?workspaceId=w1", { windowId: 1, tabId: "t1" }); expect(result.statusCode).toBe(200); expect(f.close).toHaveBeenCalledTimes(1);
    expect(stream.text).toMatch(/id: 1\nevent: change[\s\S]*id: 2\nevent: action-result/);
    expect((await f.runtime.settings.status()).activity[client.id]).toMatchObject({ streams: 1, lastSeenAt: expect.any(String) });
    await f.runtime.settings.revoke(client.id); expect(stream.writableEnded).toBe(true);
    expect((await f.send(token, "/v1/actions?workspaceId=w1")).statusCode).toBe(401);
  });
  it("refuses hidden workspaces and closes streams when the configured server is disabled", async () => {
    const f = await setup(); const { token } = await f.runtime.settings.issue("Agent", grant());
    expect((await f.send(token, "/v1/actions?workspaceId=hidden")).statusCode).toBe(403);
    expect((await f.send(token, "/v1/events?workspaceId=hidden")).statusCode).toBe(403);
    const stream = await f.send(token, "/v1/events?workspaceId=w1"); await f.runtime.settings.configure({ enabled: false, port: 47616 }); expect(stream.writableEnded).toBe(true);
    const next = await f.send(token, "/v1/events?workspaceId=w1"); f.runtime.changed("w1", "library-changed"); expect(next.text).toContain("library-changed");
    await f.runtime.stop(); expect(next.writableEnded).toBe(true); expect(f.runtime.events.connections).toBe(0);
  });
  it("cancels a disconnected HTTP client while it is waiting for write approval", async () => {
    let approve!: (allow: boolean) => void;
    const f = await setup(() => new Promise(resolve => { approve = resolve; }));
    const { token } = await f.runtime.settings.issue("Agent", grant({ preapprovedDestructive: false }));
    const res = new MemoryResponse(); const pending = f.send(token, "/v1/actions/note.delete?workspaceId=w1", { workspaceId: "w1", id: "n" }, res);
    await vi.waitFor(() => expect(approve).toBeTypeOf("function")); res.destroy(); await new Promise(resolve => setTimeout(resolve, 0)); approve(true); await pending;
    expect(f.desktop.mock.calls.some(([command]) => command === "actions_run")).toBe(false);
  });
  it("redacts secret parameters while retaining concrete destructive targets in the approval prompt", () => {
    const text = approvalDetails({ ids: ["source-1"], password: "secret", params: { apiToken: "private" } }); expect(text).toContain("source-1"); expect(text).not.toContain("secret"); expect(text).not.toContain("private"); expect(text).toContain("[redacted]");
    expect(approvalDetails({ text: "x".repeat(5000) })).toContain("remaining parameters omitted");
  });
});
