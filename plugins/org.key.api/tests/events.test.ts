import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiEvents } from "../main/events";
import { MemoryResponse, request } from "../main/http-testing";
import { fixture, grant } from "../main/testing";
const hubs: ApiEvents[] = [];
afterEach(() => { hubs.splice(0).forEach(hub => hub.stop()); });
function setup(limit = 256, maxBytes?: number) {
  let revoked: (id: string) => void = () => {};
  const hub = new ApiEvents({ current: async id => ({ id, name: id, createdAt: "", grant: grant({ workspaceIds: ["w1", "w2"] }) }), onRevoked: listener => { revoked = listener; return () => { revoked = () => {}; }; } }, limit, maxBytes); hubs.push(hub);
  const connect = async (id: string, workspace = "w1", cursor?: string) => { const res = new MemoryResponse(); await hub.connect(id, workspace, request("", cursor === undefined ? {} : { "last-event-id": cursor }), res.response); return res; };
  return { hub, connect, revoke: (id: string) => revoked(id) };
}
describe("API event stream", () => {
  it("orders tagged changes before completion and isolates client results and workspaces", async () => {
    const { hub, connect } = setup(); const one = await connect("client"), two = await connect("two"), other = await connect("one", "w2");
    const f = fixture({}, { completed: (id, w, action, reply) => hub.completed(id, w, action, reply) });
    f.desktop.mockImplementation(async command => {
      if (command === "actions_list") return f.desktopCatalogue;
      hub.change("w1", "library-changed"); return { ok: true, result: { total: 7 } };
    });
    await f.api.run("client", "w1", "library.summary.get", { workspaceId: "w1" });
    hub.completed("client", "w1", "private.action", { ok: true, result: { secret: "result" } });
    expect(one.text.indexOf("event: change")).toBeLessThan(one.text.indexOf("event: action-result"));
    expect(two.text).toContain("library-changed"); expect(two.text).not.toContain("event: action-result"); expect(other.text).not.toContain("library-changed");
    expect(one.text).toContain('"secret":"result"'); expect(one.text).not.toContain("clientId");
  });
  it("replays in order without leaking other results and reports expired/invalid cursors", async () => {
    const { hub, connect } = setup(3);
    hub.change("w1", "first"); hub.completed("other", "w1", "private", { ok: true, result: 7 }); hub.change("w1", "third");
    const res = await connect("one", "w1", "0"); expect(res.text).toContain("id: 1"); expect(res.text).toContain("id: 3"); expect(res.text).not.toContain("private");
    hub.change("w1", "fourth"); await expect(connect("one", "w1", "0")).rejects.toMatchObject({ status: 409 });
    for (const cursor of ["999", "-1", "abc", "1\n", "9007199254740992"]) await expect(connect("one", "w1", cursor)).rejects.toMatchObject({ status: 400 });
  });
  it("bounds event data and closes blocked, disconnected, revoked and stopped streams", async () => {
    const { hub, connect, revoke } = setup(256, 300);
    const slow = await connect("slow"), active = await connect("active"), dead = await connect("dead");
    slow.blocked = true; hub.completed("active", "w1", "large", { ok: true, result: "x".repeat(1024) });
    expect(active.text).toContain('"omitted":true'); expect(active.text).not.toContain("x".repeat(1024));
    hub.change("w1", "changed"); expect(slow.writableEnded).toBe(true);
    dead.emit("close"); expect(hub.connections).toBe(1); revoke("active"); expect(active.writableEnded).toBe(true); expect(hub.connections).toBe(0);
    hub.stop(); await expect(connect("new")).rejects.toMatchObject({ status: 503 });
  });
  it("refuses unauthorized workspaces before streaming", async () => {
    const { hub, connect } = setup(); await expect(connect("one", "w3")).rejects.toMatchObject({ status: 403 }); expect(hub.connections).toBe(0);
  });
});
