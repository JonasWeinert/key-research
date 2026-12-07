// MCP `tools/call` without a `workspaceId` asks whether its action takes one. It used to list the
// caller's whole catalogue (every spec merged, cloned and checked by the kernel) on every call;
// it now keeps each client's listing per workspace until the catalogue or the client's grant
// changes (ExternalActions.listCached).
import { describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ApiHttpHandler } from "../main/http";
import { ApiMcp } from "../main/mcp";
import { ExternalActions } from "../main/dispatch";
import { LocalApiRuntime } from "../main/runtime";
import { fixture, grant } from "../main/testing";
import { sdkHttpClient } from "../main/mcp-testing";
import type { ApiClient } from "../ui/api";

function setup() {
  const f = fixture();
  let client: ApiClient = { id: "client", name: "Agent", createdAt: "", grant: grant() };
  const actions = new ExternalActions({ catalogue: f.service, credentials: { current: async () => structuredClone(client) } });
  const listed = vi.spyOn(f.service, "list");
  const mcp = new ApiMcp(actions, { profile: "all" }), token = `key_${"d".repeat(43)}`;
  const handler = new ApiHttpHandler({ actions, credentials: { authenticate: async (value) => value === token ? client : undefined }, mcp: (id, w, req, res) => mcp.handle(id, w, req, res) });
  return { f, actions, listed, handler, token, regrant: (next: ApiClient["grant"]) => { client = { ...client, grant: next }; } };
}

describe("MCP tool calls keep each client's catalogue", () => {
  it("lists once for many calls, again after the catalogue changes, and again for a new grant", async () => {
    const s = setup();
    const { client } = await sdkHttpClient(s.handler, s.token);
    try {
      // library.summary.get takes a workspaceId: the connection's is filled in.
      const call = () => client.callTool({ name: "library_summary_get", arguments: {} });
      for (let i = 0; i < 5; i++) expect(await call()).toHaveProperty("structuredContent.result.total", 7);
      expect(s.listed).toHaveBeenCalledTimes(1);
      expect(s.f.desktop).toHaveBeenCalledWith("actions_run", { action: "library.summary.get", params: { workspaceId: "w1" } }, "w1");

      s.actions.invalidate();
      await call(); await call();
      expect(s.listed).toHaveBeenCalledTimes(2);

      // A narrower grant is a different catalogue: listed again, and the call is decided anew.
      s.regrant(grant({ actionNames: ["note.*"] }));
      expect(await call()).toHaveProperty("structuredContent.error.code", "scope_denied");
      expect(s.listed).toHaveBeenCalledTimes(3);

      // tools/list always answers the current catalogue.
      await client.listTools(); await client.listTools();
      expect(s.listed).toHaveBeenCalledTimes(5);
    } finally { await client.close(); }
  });

  it("keeps listings per workspace and drops a listing that failed", async () => {
    const s = setup();
    expect((await s.actions.listCached("client", "w1")).actions.length).toBeGreaterThan(0);
    await s.actions.listCached("client", "w2");
    await s.actions.listCached("client", "w1");
    expect(s.listed).toHaveBeenCalledTimes(2);
    s.listed.mockRejectedValueOnce(Error("The workspace host is not running"));
    s.actions.invalidate();
    await expect(s.actions.listCached("client", "w1")).rejects.toThrow("not running");
    expect((await s.actions.listCached("client", "w1")).actions.length).toBeGreaterThan(0);
    expect(s.listed).toHaveBeenCalledTimes(4);
  });

  it("is dropped by the runtime when the catalogue changes", async () => {
    const f = fixture(), directory = await mkdtemp(join(tmpdir(), "key-mcp-cache-"));
    let changed: (() => void) | undefined;
    const runtime = new LocalApiRuntime({ directory, catalogue: f.service, workspaceExists: async () => true, officeOwner: () => undefined, officeInfo: async () => ({}), confirm: async () => false, onCatalogueChange: (listener) => { changed = listener; return () => { changed = undefined; }; } });
    const invalidate = vi.spyOn(runtime.actions, "invalidate");
    try {
      changed!();
      expect(invalidate).toHaveBeenCalledTimes(1);
    } finally {
      await runtime.stop(); await rm(directory, { recursive: true, force: true });
    }
    expect(changed).toBeUndefined();
  });
});
