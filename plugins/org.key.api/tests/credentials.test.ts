// API clients live in the kernel (`kernel.permissions`, K9): tokens are hashed there, B2's old
// store migrates into it once, revocation is immediate and grants are validated by Rust.
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ApiCredentials } from "../main/credentials";
import { KernelClient } from "../../../apps/key-office/apps/key/src/main/kernel/client";
import { kernelTestExecutable, repository } from "../../../apps/key-office/apps/key/src/main/kernel/test-paths";
import { OS_SERVICES, type ApiGrant } from "../ui/api";

export const grant = (patch: Partial<ApiGrant> = {}): ApiGrant => ({ readOnly: false, workspaceIds: null, actionNames: null, preapprovedDestructive: false, os: [], openExternalUrl: false, fileRoots: [], ...patch });
const dirs: string[] = [];
afterEach(async () => { await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true }))); });

// A kernel of this file's own, so its permissions file can be read.
const dataDir = mkdtempSync(join(tmpdir(), "key-kernel-credentials-"));
const own = new KernelClient({ executable: kernelTestExecutable(), dataDir, plugins: join(repository, "plugins/first-party") });
afterAll(async () => { await own.shutdown(); rmSync(dataDir, { recursive: true, force: true }); });
async function legacy() { const dir = await mkdtemp(join(tmpdir(), "key-api-legacy-")); dirs.push(dir); return join(dir, "clients.json"); }

describe("API credentials in the kernel", () => {
  it("shows random tokens once and the kernel persists only their digests", async () => {
    const credentials = new ApiCredentials(undefined, () => own);
    const issued = await credentials.issue(" Agent ", grant({ workspaceIds: ["w"] }));
    expect(issued.token).toMatch(/^key_[\w-]{43}$/); expect(issued.client.name).toBe("Agent"); expect(issued.client.kind).toBe("api");
    const file = join(dataDir, "permissions.json"), raw = await readFile(file, "utf8");
    expect(raw).not.toContain(issued.token);
    expect(raw).toContain(createHash("sha256").update(issued.token).digest("hex"));
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    expect(await credentials.authenticate(issued.token)).toEqual(issued.client);
    issued.client.grant.workspaceIds!.push("other");
    expect((await credentials.current(issued.client.id))?.grant.workspaceIds).toEqual(["w"]);
    expect(await credentials.authenticate(issued.token + "x")).toBeUndefined(); expect(await credentials.authenticate(`key_${"A".repeat(43)}`)).toBeUndefined();
    // A restarted kernel still knows the client.
    own.kill();
    await expect.poll(async () => (await credentials.authenticate(issued.token).catch(() => undefined))?.id, { timeout: 10_000 }).toBe(issued.client.id);
  });

  it("migrates B2's old store into the kernel once and removes it", async () => {
    const file = await legacy();
    const token = `key_${"m".repeat(43)}`;
    const old = { id: "legacy-client", name: "Old agent", createdAt: "2026-10-01T09:00:00.000Z", grant: grant({ readOnly: true, workspaceIds: ["w1"] }), digest: createHash("sha256").update(token).digest("hex") };
    await writeFile(file, JSON.stringify({ version: 1, clients: [old] }), { mode: 0o600 });
    const credentials = new ApiCredentials(file, () => own);
    const { digest: _digest, ...client } = old;
    expect(await credentials.authenticate(token)).toEqual({ ...client, kind: "api" });
    expect(existsSync(file)).toBe(false);
    expect(await new ApiCredentials(file, () => own).list()).toContainEqual({ ...client, kind: "api" });
    expect((await own.audit(undefined, 500)).entries.some((e) => e.subject === "kernel.permissions" && e.outcome === "imported")).toBe(true);
  });

  it("revokes at once, tells every listener, and survives listener errors", async () => {
    const credentials = new ApiCredentials(undefined, () => own);
    const issued = await Promise.all([credentials.issue("one", grant()), credentials.issue("two", grant({ readOnly: true }))]);
    const seen: string[] = []; credentials.onRevoked(() => { throw Error("stale"); }); const off = credentials.onRevoked(id => seen.push(id));
    await credentials.revoke(issued[0].client.id); await credentials.revoke(issued[0].client.id);
    expect(await credentials.authenticate(issued[0].token)).toBeUndefined();
    expect(await credentials.current(issued[0].client.id)).toBeUndefined();
    expect(seen[0]).toBe(issued[0].client.id);
    off();
    // Revoking elsewhere (another runtime, `DELETE /v1/session`) reaches listeners through the kernel's event.
    const other: string[] = []; credentials.onRevoked(id => other.push(id));
    await own.clients.revoke(issued[1].client.id);
    await expect.poll(() => other).toEqual([issued[1].client.id]);
    credentials.close();
  });

  it("hears revocations from the event bus when it is given one", async () => {
    const { EventBus } = await import("../../../apps/key-office/apps/key/src/main/kernel/bus");
    const bus = new EventBus(() => own);
    const off = own.onEvent((name, result) => { if (name === "client.revoked") bus.live("client.revoked", result); });
    const credentials = new ApiCredentials(undefined, () => own, (listener) => bus.on((event) => listener((event.payload as { id: string }).id), (event) => event.name === "client.revoked"));
    const { client } = await credentials.issue("bus", grant());
    const heard: string[] = []; credentials.onRevoked((id) => heard.push(id));
    await own.clients.revoke(client.id);
    await expect.poll(() => heard).toEqual([client.id]);
    off(); credentials.close();
  });

  it("refuses invalid grants in the kernel", async () => {
    const credentials = new ApiCredentials(undefined, () => own);
    for (const invalid of [grant({ workspaceIds: ["all"] }), grant({ workspaceIds: ["w", "w"] }), grant({ fileRoots: ["relative"] }), grant({ readOnly: true, preapprovedDestructive: true, os: [...OS_SERVICES] }), { ...grant(), extra: true }]) {
      await expect(credentials.issue("bad", invalid as ApiGrant)).rejects.toThrow(/Invalid/);
    }
    await expect(credentials.issue(" ", grant())).rejects.toThrow(/Name the API client/);
  });
});
