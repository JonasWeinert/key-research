import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, readFile, rm, stat, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ApiCredentials, validateGrant } from "./credentials";
import { OS_SERVICES, type ApiGrant } from "../../shared/local-api";
export const grant = (patch: Partial<ApiGrant> = {}): ApiGrant => ({ readOnly: false, workspaceIds: null, actionNames: null, preapprovedDestructive: false, os: [], openExternalUrl: false, fileRoots: [], ...patch });
const dirs: string[] = [];
afterEach(async () => { await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true }))); });
async function fixture() { const dir = await mkdtemp(join(tmpdir(), "key-api-auth-")); dirs.push(dir); const file = join(dir, "clients.json"); return { dir, file, credentials: new ApiCredentials(file) }; }
describe("API credentials", () => {
  it("shows random tokens once, persists only digests, reloads and returns detached metadata", async () => {
    const { file, credentials } = await fixture();
    const issued = await credentials.issue(" Agent ", grant({ workspaceIds: ["w"] }));
    expect(issued.token).toMatch(/^key_[\w-]{43}$/); expect(issued.client.name).toBe("Agent");
    const raw = await readFile(file, "utf8"); expect(raw).not.toContain(issued.token); expect(raw).toContain('"digest"');
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    expect(await new ApiCredentials(file).authenticate(issued.token)).toEqual(issued.client);
    issued.client.grant.workspaceIds!.push("other");
    expect((await credentials.list())[0].grant.workspaceIds).toEqual(["w"]);
    expect(await credentials.authenticate(issued.token + "x")).toBeUndefined(); expect(await credentials.authenticate(`key_${"A".repeat(43)}`)).toBeUndefined();
  });
  it("serializes concurrent issuance and durable revocation with listener isolation", async () => {
    const { credentials, file } = await fixture();
    const issued = await Promise.all([credentials.issue("one", grant()), credentials.issue("two", grant({ readOnly: true }))]);
    const seen: string[] = []; credentials.onRevoked(() => { throw Error("stale"); }); const off = credentials.onRevoked(id => seen.push(id));
    await credentials.revoke(issued[0].client.id); await credentials.revoke(issued[0].client.id); off();
    expect(seen).toEqual([issued[0].client.id]); expect(await credentials.authenticate(issued[0].token)).toBeUndefined();
    expect(await credentials.current(issued[0].client.id)).toBeUndefined();
    expect(await new ApiCredentials(file).list()).toEqual([issued[1].client]);
  });
  it("refuses corrupt state and invalid or open grant objects", async () => {
    const { file } = await fixture();
    for (const data of ["{", JSON.stringify({ version: 2, clients: [] }), JSON.stringify({ version: 1, clients: [{ digest: "bad" }] })]) {
      await writeFile(file, data); await expect(new ApiCredentials(file).list()).rejects.toThrow();
    }
    for (const invalid of [grant({ workspaceIds: ["all"] }), grant({ workspaceIds: ["w", "w"] }), grant({ fileRoots: ["relative"] }), grant({ readOnly: true, preapprovedDestructive: true, os: [...OS_SERVICES] }), { ...grant(), extra: true }]) expect(() => validateGrant(invalid)).toThrow("Invalid API grant");
  });
  it("does not expose an issued token or lose a client on failed persistence", async () => {
    const { dir, file, credentials } = await fixture();
    const first = await credentials.issue("one", grant()); await rm(file); await mkdir(file);
    await expect(credentials.issue("two", grant())).rejects.toThrow(); await expect(credentials.revoke(first.client.id)).rejects.toThrow();
    expect(await credentials.authenticate(first.token)).toEqual(first.client); expect(await credentials.list()).toHaveLength(1);
    await expect((await import("node:fs/promises")).readdir(dir)).resolves.toEqual(["clients.json"]);
  });
});
