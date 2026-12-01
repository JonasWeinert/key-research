import { describe, expect, it, vi } from "vitest";
import { ApiEvents } from "../main/events";
import { ApiHttpHandler } from "../main/http";
import { fixture, grant } from "../main/testing";
import { request, MemoryResponse } from "../main/http-testing";
const token = `key_${"a".repeat(43)}`;
function setup() {
  const f = fixture();
  const authenticate = vi.fn(async (value: string) => value === token ? { id: "client", name: "Agent", grant: grant(), createdAt: "" } : undefined);
  const handler = new ApiHttpHandler({ credentials: { authenticate }, actions: f.api });
  const send = async (path: string, body?: unknown, method = body === undefined ? "GET" : "POST", headers = {}) => {
    const res = new MemoryResponse(); await handler.handle(request(body === undefined ? "" : JSON.stringify(body), { authorization: `Bearer ${token}`, "content-type": "application/json", ...headers }, path, method), res.response, 47616); return res;
  };
  return { ...f, handler, send, authenticate };
}
describe("local API REST handler", () => {
  it("returns the shared catalogue and original action result through authenticated HTTP", async () => {
    const { send, service } = setup();
    const list = await send("/v1/actions?workspaceId=w1"); expect(list.statusCode).toBe(200); expect(list.body).toEqual(await service.list("w1"));
    const run = await send("/v1/actions/library.summary?workspaceId=w1", { workspaceId: "w1" });
    expect(run.statusCode).toBe(200); expect(run.body).toEqual({ ok: true, result: { total: 7 } }); expect(run.headers["cache-control"]).toBe("no-store");
  });
  it("preserves exact B1 validation errors for closed inputs, unknown names and wrong shapes", async () => {
    const { send, service } = setup();
    for (const [name, params, status] of [["ui.tab.activate", { windowId: 1, tabId: "t1", extra: 1 }, 400], ["library.unknown", { workspaceId: "w1" }, 404], ["ui.context", [], 400], ["ui.tab.close", { windowId: 99, tabId: "t1" }, 409]] as const) {
      const res = await send(`/v1/actions/${name}?workspaceId=w1`, params); expect(res.statusCode).toBe(status); expect(res.body).toEqual(await service.reply(name, params as never));
    }
  });
  it("refuses missing/revoked auth, ambiguous query parameters and unsupported methods", async () => {
    const { send, desktop } = setup();
    for (const [path, headers, status] of [["/v1/actions?workspaceId=w1", { authorization: "" }, 401], ["/v1/actions?workspaceId=w1", { origin: "https://evil.test" }, 403], ["/v1/actions?workspaceId=w1&workspaceId=w2", {}, 400], ["/v1/actions?workspaceId=w1&token=secret", {}, 400], ["/v1/actions", {}, 400]] as const) expect((await send(path, undefined, "GET", headers)).statusCode).toBe(status);
    const method = await send("/v1/actions?workspaceId=w1", {}, "POST"); expect(method.statusCode).toBe(405); expect(method.headers.allow).toBe("GET");
    expect(desktop).not.toHaveBeenCalled();
  });
  it("streams a REST dispatch change before its private action result", async () => {
    const f = fixture();
    const hub = new ApiEvents({ ...f.credentials, onRevoked: () => () => {} });
    const external = new (await import("../main/dispatch")).ExternalActions({ catalogue: f.service, credentials: f.credentials, completed: (id, w, action, reply) => hub.completed(id, w, action, reply) });
    f.desktop.mockImplementation(async command => { if (command === "actions_list") return f.desktopCatalogue; hub.change("w1", "library-changed"); return { ok: true, result: { total: 7 } }; });
    const handler = new ApiHttpHandler({ credentials: { authenticate: async () => f.credentials.current() }, actions: external, events: hub });
    const stream = new MemoryResponse();
    try {
      await handler.handle(request("", { authorization: `Bearer ${token}` }, "/v1/events?workspaceId=w1"), stream.response, 47616);
      const res = new MemoryResponse();
      await handler.handle(request('{"workspaceId":"w1"}', { authorization: `Bearer ${token}`, "content-type": "application/json" }, "/v1/actions/library.summary?workspaceId=w1", "POST"), res.response, 47616);
      expect(stream.headers["content-type"]).toBe("text/event-stream");
      expect(stream.text).toMatch(/id: 1\nevent: change[\s\S]*id: 2\nevent: action-result/);
      expect(res.statusCode).toBe(200);
    } finally { hub.stop(); }
  });
  it("does not serialize internal exceptions or accept an encoded multi-action path", async () => {
    const { handler, send, service } = setup(); vi.spyOn(service, "list").mockRejectedValueOnce(Error("secret private path"));
    const failure = await send("/v1/actions?workspaceId=w1"); expect(failure.statusCode).toBe(500); expect(failure.text).not.toContain("secret");
    expect((await send("/v1/actions/ui.context%2Fother?workspaceId=w1", {})).statusCode).toBe(400);
    const res = new MemoryResponse(); await handler.handle(request("{", { authorization: `Bearer ${token}`, "content-type": "application/json" }, "/v1/actions/ui.context?workspaceId=w1", "POST"), res.response, 47616); expect(res.statusCode).toBe(400);
  });
});
