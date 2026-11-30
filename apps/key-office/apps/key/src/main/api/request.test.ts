import { describe, expect, it } from "vitest";
import { Readable } from "node:stream";
import type { IncomingMessage } from "node:http";
import { bearer, checkRequest, readJson } from "./request";
export function request(body: string | Buffer = "", headers: Record<string, string> = {}, url = "/v1/actions", method = "GET"): IncomingMessage {
  const stream = Readable.from([body]);
  return Object.assign(stream, { headers: { host: "127.0.0.1:47616", ...headers }, rawHeaders: Object.entries(headers).flat(), url, method, socket: { remoteAddress: "127.0.0.1" } }) as unknown as IncomingMessage;
}
describe("local request boundary", () => {
  it("accepts exact loopback authority and refuses DNS rebinding, remote peers and browser origins", () => {
    expect(checkRequest(request(), 47616).pathname).toBe("/v1/actions");
    for (const headers of [{ host: "localhost:47616" }, { host: "evil.test:47616" }, { host: "127.0.0.1:47617" }, { origin: "null" }, { origin: "https://evil.test" }]) expect(() => checkRequest(request("", headers), 47616)).toThrow();
    const remote = request(); Object.assign(remote.socket, { remoteAddress: "192.168.1.1" }); expect(() => checkRequest(remote, 47616)).toThrow("Loopback");
    for (const path of ["http://evil.test/v1/actions", "//evil.test/", "/\\evil.test/", "/v1/actions#x"]) expect(() => checkRequest(request("", {}, path), 47616)).toThrow();
    const duplicate = request(); duplicate.rawHeaders = ["Host", "127.0.0.1:47616", "host", "evil.test"];
    expect(() => checkRequest(duplicate, 47616)).toThrow("Duplicate host");
  });
  it("requires one bearer token with no query/cookie fallback", () => {
    const token = `key_${"a".repeat(43)}`;
    expect(bearer(request("", { authorization: `Bearer ${token}` }))).toBe(token);
    for (const authorization of ["", `Basic ${token}`, `Bearer ${token} extra`, `Bearer ${token},${token}`, `Bearer ${token}\n`]) expect(() => bearer(request("", { authorization }))).toThrow();
    expect(() => bearer(request("", { cookie: `token=${token}` }, `/?token=${token}`))).toThrow();
  });
  it("parses JSON bytes and refuses invalid media, lengths, JSON and UTF-8", async () => {
    expect(await readJson(request('{"text":"é"}', { "content-type": "application/json; charset=utf-8" }))).toEqual({ text: "é" });
    for (const data of ["", "{", Buffer.from([0x22, 0xff, 0x22])]) await expect(readJson(request(data, { "content-type": "application/json" }))).rejects.toMatchObject({ status: 400 });
    await expect(readJson(request("{}"))).rejects.toMatchObject({ status: 415 });
    await expect(readJson(request("{}", { "content-type": "application/json", "content-length": "9999" }), 8)).rejects.toMatchObject({ status: 413 });
    await expect(readJson(request('"ééééé"', { "content-type": "application/json" }), 8)).rejects.toMatchObject({ status: 413 });
  });
});
