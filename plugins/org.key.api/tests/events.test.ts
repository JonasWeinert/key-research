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
  it("resumes from a kernel cursor after a restart and keeps the old ids working", async () => {
    // The kernel's journal outlives this server: a fresh hub replays from it.
    const facts = [
      { seq: 41, workspaceId: "w1", context: { change: "library-changed" } },
      { seq: 42, workspaceId: "w2", context: { change: "library-changed" } },
      { seq: 43, workspaceId: "w1", context: {} },
      { seq: 44, workspaceId: "w1", context: { change: "note-changed" } },
    ];
    const replay = vi.fn(async (after: number) => {
      if (after < 40) throw new Error("replay_unavailable: events before 41 have expired");
      return { events: facts.filter(f => f.seq > after), cursor: 44, more: false };
    });
    const hub = new ApiEvents({ current: async id => ({ id, name: id, createdAt: "", grant: grant({ workspaceIds: ["w1", "w2"] }) }), onRevoked: () => () => {} }, 256, undefined, undefined, replay); hubs.push(hub);
    const open = async (headers: Record<string, string>, url = "/v1/events?workspaceId=w1") => { const res = new MemoryResponse(); await hub.connect("one", "w1", request("", headers, url), res.response); return res; };
    const resumed = await open({ "last-event-id": "k40" });
    expect(resumed.text).toContain("id: k41\nevent: change"); expect(resumed.text).toContain("id: k44"); expect(resumed.text).toContain('"name":"note-changed"');
    expect(resumed.text).not.toContain("k42"); expect(resumed.text).not.toContain("k43");
    // Live changes carry their kernel cursor; the kernel-cursor stream is framed with it.
    hub.change("w1", "links-changed", 45); hub.change("w1", "live-only");
    expect(resumed.text).toContain("id: k45"); expect(resumed.text).toContain('"cursor":"k45"');
    const byQuery = await open({}, "/v1/events?workspaceId=w1&cursor=k43");
    expect(byQuery.text).toContain("id: k44"); expect(byQuery.text).not.toContain("id: k41");
    await expect(open({ "last-event-id": "k1" })).rejects.toMatchObject({ status: 409 });
    // Old numeric ids still replay this server's window.
    const old = await open({ "last-event-id": "0" });
    expect(old.text).toContain("id: 1\nevent: change"); expect(old.text).toContain("id: 2\nevent: change");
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
