/** Reviewer only: KEY_API_SOCKET_TESTS=1 enables real loopback sockets outside the sandbox. */
import { describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LocalApiServer } from "./server";
import { ApiHttpHandler } from "./http";
import { fixture, grant } from "./testing";
describe.skipIf(process.env.KEY_API_SOCKET_TESTS !== "1")("real loopback API socket", () => {
  it("authenticates and invokes actions over IPv4 HTTP, then releases its listener", async () => {
    const dir = await mkdtemp(join(tmpdir(), "key-api-socket-"));
    const f = fixture(), token = `key_${"a".repeat(43)}`, port = Number(process.env.KEY_API_TEST_PORT ?? 47626);
    const handler = new ApiHttpHandler({ actions: f.api, credentials: { authenticate: async value => value === token ? { id: "client", name: "Agent", createdAt: "", grant: grant() } : undefined } });
    const server = new LocalApiServer({ file: join(dir, "api.json"), handler });
    try {
      await server.configure({ enabled: true, port }); expect(server.status()).toMatchObject({ listening: true });
      const base = `http://127.0.0.1:${port}`;
      expect((await fetch(`${base}/v1/actions?workspaceId=w1`)).status).toBe(401);
      const response = await fetch(`${base}/v1/actions/library.summary?workspaceId=w1`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: '{"workspaceId":"w1"}' });
      expect(response.status).toBe(200); expect(await response.json()).toEqual({ ok: true, result: { total: 7 } });
    } finally { await server.stop(); await rm(dir, { recursive: true, force: true }); }
  });
});
