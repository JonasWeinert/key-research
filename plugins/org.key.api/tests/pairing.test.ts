import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import type { Server, createServer } from "node:http";
import { EventEmitter } from "node:events";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ApiCredentials } from "../main/credentials";
import { ApiHttpHandler } from "../main/http";
import { ADDIN_ACTIONS, ApiPairing, addinGrant, pairingGrant, refreshAddinGrants, validatePairing, type PairingAnswer, type PairingPrompt } from "../main/pairing";
import { LocalApiServer } from "../main/server";
import { addinFile } from "../main/runtime";
import { request, MemoryResponse } from "../main/http-testing";
import { fixture } from "../main/testing";

const dirs: string[] = [];
afterEach(async () => { await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))); });
const workspaces = async () => [{ id: "w1", name: "Thesis" }, { id: "w2", name: "Teaching" }];

async function setup(answer: (workspaceId: string | undefined) => PairingAnswer | undefined) {
  const dir = await mkdtemp(join(tmpdir(), "key-api-pair-")); dirs.push(dir);
  const credentials = new ApiCredentials(join(dir, "clients.json"));
  const ask = vi.fn(async (workspaceId: string | undefined, _prompt: PairingPrompt) => answer(workspaceId));
  const pairing = new ApiPairing({ credentials, workspaces, ask });
  const f = fixture();
  const handler = new ApiHttpHandler({ credentials, actions: f.api, version: "1.2.3", pairing, session: { workspaces, current: (id) => credentials.current(id), revoke: (id) => credentials.revoke(id) } });
  const send = async (path: string, body?: unknown, method = body === undefined ? "GET" : "POST", headers: Record<string, string> = {}) => {
    const res = new MemoryResponse();
    await handler.handle(request(body === undefined ? "" : JSON.stringify(body), { "content-type": "application/json", ...headers }, path, method), res.response, 47616);
    return res;
  };
  return { credentials, ask, pairing, send };
}

describe("pairing a command-line client", () => {
  it("validates requests strictly", () => {
    expect(validatePairing({ name: " key on Mac ", code: "123-456" })).toEqual({ name: "key on Mac", code: "123-456", readOnly: false });
    for (const bad of [null, [], { name: "x" }, { name: "", code: "123-456" }, { name: "x", code: "123456" }, { name: "x", code: "123-456", extra: 1 }, { name: "x", code: "123-456", readOnly: "yes" }, { name: "a\u0007", code: "123-456" }]) {
      expect(() => validatePairing(bad)).toThrow();
    }
  });

  it("answers /v1/info without a token", async () => {
    const { send } = await setup(() => undefined);
    const info = await send("/v1/info");
    expect(info.statusCode).toBe(200);
    expect(info.body).toEqual({ name: "Key", version: "1.2.3", api: 1, pairing: true });
    expect((await send("/v1/info", {})).statusCode).toBe(405);
  });

  it("issues a read-only token for the window's workspace after the person allows it", async () => {
    const { send, ask, credentials } = await setup(() => ({ response: 1, checked: false, workspaceId: "w1" }));
    const res = await send("/v1/pair", { name: "key on Mac", code: "482-913" });
    expect(res.statusCode).toBe(200);
    const body = res.body as { token: string; client: { id: string; grant: unknown }; workspaces: unknown; workspaceId: string };
    expect(body.token).toMatch(/^key_[A-Za-z0-9_-]{43}$/);
    expect(body.client.grant).toEqual(pairingGrant(true, ["w1"]));
    expect(body.workspaces).toEqual([{ id: "w1", name: "Thesis" }]);
    expect(body.workspaceId).toBe("w1");
    const prompt = ask.mock.calls[0][1] as { message: string; detail: string; buttons: string[] };
    expect(prompt.message).toBe("Allow “key on Mac” to use Key?");
    expect(prompt.detail).toContain("482-913");
    expect(prompt.buttons).toEqual(["Read and Write", "Read Only", "Don't Allow"]);
    expect((await credentials.authenticate(body.token))?.name).toBe("key on Mac");
  });

  it("gives every workspace when the box is ticked, and puts Read Only first when asked", async () => {
    const { send, ask } = await setup(() => ({ response: 1, checked: true, workspaceId: "w2" }));
    const res = await send("/v1/pair", { name: "agent", code: "000-001", readOnly: true, workspace: "teaching" });
    expect(ask.mock.calls[0][0]).toBe("w2");
    expect((ask.mock.calls[0][1] as { buttons: string[] }).buttons[0]).toBe("Read Only");
    expect((res.body as { client: { grant: unknown } }).client.grant).toEqual(pairingGrant(false, null));
  });

  it("refuses when denied, when no window can ask, for unknown workspaces and while one is pending", async () => {
    expect((await (await setup(() => ({ response: 2, checked: false, workspaceId: "w1" }))).send("/v1/pair", { name: "x", code: "111-111" })).body).toEqual({ error: { code: "pairing_denied", message: "Pairing was not allowed in Key" } });
    expect((await (await setup(() => undefined)).send("/v1/pair", { name: "x", code: "111-111" })).statusCode).toBe(409);
    expect((await (await setup(() => undefined)).send("/v1/pair", { name: "x", code: "111-111", workspace: "Nope" })).statusCode).toBe(404);
    let release!: (answer: PairingAnswer) => void;
    const dir = await mkdtemp(join(tmpdir(), "key-api-pair-")); dirs.push(dir);
    const pairing = new ApiPairing({ credentials: new ApiCredentials(join(dir, "c.json")), workspaces, ask: () => new Promise((done) => { release = done; }) });
    const first = pairing.pair({ name: "a", code: "111-111" }, new AbortController().signal);
    await vi.waitFor(() => expect(release).toBeDefined());
    await expect(pairing.pair({ name: "b", code: "222-222" }, new AbortController().signal)).rejects.toMatchObject({ status: 409, code: "pairing_pending" });
    release({ response: 0, checked: false, workspaceId: "w1" });
    await expect(first).resolves.toMatchObject({ workspaceId: "w1" });
  });

  it("issues nothing when the request went away, and limits requests per minute", async () => {
    const dir = await mkdtemp(join(tmpdir(), "key-api-pair-")); dirs.push(dir);
    const issue = vi.fn();
    const cancel = new AbortController();
    const pairing = new ApiPairing({ credentials: { issue }, workspaces, ask: async () => { cancel.abort(); return { response: 0, checked: false, workspaceId: "w1" }; }, now: () => 0 });
    await expect(pairing.pair({ name: "a", code: "111-111" }, cancel.signal)).rejects.toMatchObject({ status: 400 });
    expect(issue).not.toHaveBeenCalled();
    for (let i = 0; i < 9; i++) await pairing.pair({ name: "a", code: "111-111" }, cancel.signal).catch(() => undefined);
    await expect(pairing.pair({ name: "a", code: "111-111" }, cancel.signal)).rejects.toMatchObject({ status: 429 });
  });

  it("pairs an add-in with a read-only token for citing and review outputs only, and only while Documents is on", async () => {
    const { send, ask, credentials } = await setup(() => ({ response: 0, checked: false, workspaceId: "w1" }));
    const res = await send("/v1/pair", { name: "Key Cite for Word", code: "314-159", addin: true });
    expect(res.statusCode).toBe(200);
    const body = res.body as { token: string; client: { grant: unknown; kind?: string } };
    expect(body.client.grant).toEqual(addinGrant(["w1"]));
    expect(addinGrant(null)).toMatchObject({ readOnly: true, workspaceIds: null, actionNames: ADDIN_ACTIONS });
    expect(body.client.kind ?? "api").toBe("api");
    const prompt = ask.mock.calls[0][1] as PairingPrompt;
    expect(prompt.buttons).toEqual(["Allow", "Don't Allow"]);
    expect(prompt.detail).toContain("314-159");
    expect(prompt.detail).toContain("cannot change anything");
    expect((await credentials.authenticate(body.token))?.name).toBe("Key Cite for Word");
    expect((await (await setup(() => ({ response: 1, checked: false, workspaceId: "w1" }))).send("/v1/pair", { name: "x", code: "111-111", addin: true })).statusCode).toBe(403);
    expect(() => validatePairing({ name: "x", code: "111-111", addin: "yes" })).toThrow();
    const off = new ApiPairing({ credentials: { issue: vi.fn() }, workspaces, ask: vi.fn(), enabled: async () => false, addinsEnabled: async () => false });
    await expect(off.pair({ name: "x", code: "111-111", addin: true }, new AbortController().signal)).rejects.toMatchObject({ status: 403, code: "plugin_disabled" });
  });

  it("serves a served add-in's files without a token, and nothing else", async () => {
    const dir = await mkdtemp(join(tmpdir(), "key-api-addin-")); dirs.push(dir);
    await mkdir(join(dir, "word-key-cite"));
    await writeFile(join(dir, "word-key-cite", "taskpane.html"), "<p>pane</p>");
    await writeFile(join(dir, "secret.json"), "{}");
    const at = (name: string) => join(dir, name);
    expect(await addinFile(at, "word-key-cite", "taskpane.html")).toMatchObject({ type: "text/html; charset=utf-8" });
    expect(await addinFile(at, "word-key-cite", "missing.js")).toBeUndefined();
    expect(await addinFile(at, "word-key-cite", "taskpane.txt")).toBeUndefined();
    expect(await addinFile(at, "other", "taskpane.html")).toBeUndefined();
    const credentials = new ApiCredentials(join(dir, "clients.json"));
    const handler = new ApiHttpHandler({ credentials, actions: fixture().api, addins: { file: (name, file) => addinFile(at, name, file) } });
    const get = async (path: string, method = "GET") => {
      const res = new MemoryResponse();
      await handler.handle(request("", {}, path, method), res.response, 47616);
      return res;
    };
    expect((await get("/addins/word-key-cite/taskpane.html")).statusCode).toBe(200);
    // Word opens the pane with its own query added.
    expect((await get("/addins/word-key-cite/taskpane.html?_host_Info=Word$Mac$16.01$en-US$$$$0")).statusCode).toBe(200);
    expect((await get("/addins/word-key-cite/taskpane.html", "POST")).statusCode).toBe(405);
    // Word checks the ribbon's icons with HEAD.
    expect((await get("/addins/word-key-cite/taskpane.html", "HEAD")).statusCode).toBe(200);
    for (const bad of ["/addins/word-key-cite/../secret.json", "/addins/word-key-cite/..%2Fsecret.json", "/addins/word-key-cite/nope.js"]) {
      expect((await get(bad)).statusCode, bad).not.toBe(200);
    }
  });

  it("reports and revokes the client's own session", async () => {
    const { send, credentials } = await setup(() => undefined);
    const { token, client } = await credentials.issue("cli", pairingGrant(true, ["w2"]));
    const auth = { authorization: `Bearer ${token}` };
    const session = await send("/v1/session", undefined, "GET", auth);
    expect(session.statusCode).toBe(200);
    expect(session.body).toEqual({ client, workspaces: [{ id: "w2", name: "Teaching" }], app: { version: "1.2.3" } });
    expect((await send("/v1/session", undefined, "GET")).statusCode).toBe(401);
    expect((await send("/v1/session", undefined, "DELETE", auth)).body).toEqual({ revoked: true });
    expect(await credentials.current(client.id)).toBeUndefined();
    expect((await send("/v1/session", undefined, "GET", auth)).statusCode).toBe(401);
  });
});

describe("add-in grants after an update", () => {
  it("gives an add-in paired earlier what it needs now, and leaves other clients alone", async () => {
    const old = { ...addinGrant(["w1"]), actionNames: ["office.citation.*", "library.cite.render"] };
    const clients = [
      { id: "a", name: "Key Cite for Word", grant: old },
      { id: "b", name: "Key Cite for Word", grant: addinGrant(["w1"]) },
      { id: "c", name: "cli", grant: pairingGrant(false, null) },
    ];
    const update = vi.fn(async () => ({}) as never);
    expect(await refreshAddinGrants({ list: async () => clients as never, update })).toBe(1);
    expect(update).toHaveBeenCalledTimes(1);
    const [id, grant] = update.mock.calls[0] as unknown as [string, typeof old];
    expect(id).toBe("a");
    expect(grant).toMatchObject({ readOnly: true, workspaceIds: ["w1"] });
    expect(new Set(grant.actionNames)).toEqual(new Set(ADDIN_ACTIONS));
  });
});

describe("connection file", () => {
  it("is written while listening and removed on close or when the API is off", async () => {
    const dir = await mkdtemp(join(tmpdir(), "key-api-conn-")); dirs.push(dir);
    const create = vi.fn(() => Object.assign(new EventEmitter(), { listen: vi.fn((_p: number, _h: string, done: () => void) => queueMicrotask(done)), close: vi.fn((done: () => void) => done()), closeAllConnections: vi.fn(), closeIdleConnections: vi.fn() }) as unknown as Server);
    const connectionFile = join(dir, "connection.json");
    const server = new LocalApiServer({ file: join(dir, "settings.json"), connectionFile, version: "1.2.3", create: create as unknown as typeof createServer, handler: { handle: vi.fn() } });
    await server.configure({ enabled: true, port: 47630 });
    expect(JSON.parse(await readFile(connectionFile, "utf8"))).toEqual({ version: 1, url: "http://127.0.0.1:47630", port: 47630, pid: process.pid, appVersion: "1.2.3" });
    await server.configure({ enabled: false, port: 47630 });
    await expect(readFile(connectionFile, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
  });
});
