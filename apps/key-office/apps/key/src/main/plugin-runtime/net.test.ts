import { describe, expect, it, vi } from "vitest";
import { MAX_REDIRECTS, netRequest, PluginNet, type NetRequest } from "./net";

const allow = async () => ({ verdict: "allow" as const });
const req = (over: Partial<NetRequest> = {}): NetRequest => ({ method: "GET", url: "https://a.example.org/x", headers: [], ...over });

describe("the kernel's net service for plugins", () => {
  it("checks a request's shape", () => {
    expect(netRequest({ url: "https://a.example.org/", headers: { Accept: "text/plain" } })).toEqual({ method: "GET", url: "https://a.example.org/", headers: [{ name: "Accept", value: "text/plain" }] });
    expect(netRequest({ url: "" })).toBeTypeOf("string");
    expect(netRequest({ url: "https://a.example.org/", method: "CONNECT" })).toBeTypeOf("string");
    expect(netRequest({ url: "https://a.example.org/", body: 5 })).toBeTypeOf("string");
    expect(netRequest({ url: "https://a.example.org/", headers: Array.from({ length: 65 }, () => ({ name: "x", value: "y" })) })).toBeTypeOf("string");
  });
  it("fails closed when the kernel cannot decide, and without the plugin host", async () => {
    const hop = vi.fn();
    expect(await new PluginNet({ decide: async () => { throw new Error("down"); }, hop }).fetch("p", req())).toMatchObject({ ok: false, code: "kernel_unavailable" });
    expect(hop).not.toHaveBeenCalled();
    expect(await new PluginNet({ decide: allow }).fetch("p", req())).toMatchObject({ ok: false, code: "target_unavailable" });
  });
  it("keeps secrets sealed", async () => {
    const hop = vi.fn();
    expect(await new PluginNet({ decide: allow, hop }).fetch("p", req({ secret: { name: "token" } }))).toMatchObject({ ok: false, code: "unauthorized" });
    expect(hop).not.toHaveBeenCalled();
  });
  it("lets the kernel place a granted secret into the first hop only, never into a redirect", async () => {
    const seen: NetRequest[] = [];
    const hop = vi.fn(async (_p: string, r: NetRequest) => {
      seen.push(r);
      return seen.length === 1
        ? { ok: true as const, result: { status: 302, headers: [], body: "", location: "https://a.example.org/next" } }
        : { ok: true as const, result: { status: 200, headers: [], body: "" } };
    });
    const place = vi.fn(async () => ({ verdict: "allow" as const, insert: { header: ["X-Api-Key", "v4lue"] as [string, string] } }));
    const answer = await new PluginNet({ decide: allow, hop, place }).fetch("p", req({ secret: { name: "token", header: "X-Api-Key" } }));
    expect(answer).toMatchObject({ ok: true });
    expect(place).toHaveBeenCalledWith("p", "https://a.example.org/x", { name: "token", header: "X-Api-Key" });
    expect(seen[0]).toEqual({ method: "GET", url: "https://a.example.org/x", headers: [{ name: "X-Api-Key", value: "v4lue" }] });
    expect(seen[1].headers).toEqual([]);
    const refused = vi.fn(async () => ({ verdict: "refuse" as const, status: 403, code: "scope_denied", message: "no grant" }));
    expect(await new PluginNet({ decide: allow, hop, place: refused }).fetch("p", req({ secret: { name: "token", query: "key" } }))).toMatchObject({ ok: false, code: "scope_denied" });
    expect(hop).toHaveBeenCalledTimes(2);
  });
  it("follows redirects itself, turning a POST's 303 into a GET and dropping credentials across origins", async () => {
    const seen: NetRequest[] = [];
    const hop = vi.fn(async (_p: string, r: NetRequest) => {
      seen.push(r);
      return seen.length === 1
        ? { ok: true as const, result: { status: 303, headers: [], body: "", location: "https://b.example.org/done" } }
        : { ok: true as const, result: { status: 200, headers: [], body: "" } };
    });
    const answer = await new PluginNet({ decide: allow, hop }).fetch("p", req({ method: "POST", body: "eA==", headers: [{ name: "Authorization", value: "x" }, { name: "Accept", value: "*/*" }] }));
    expect(answer).toMatchObject({ ok: true, result: { status: 200 } });
    expect(seen[1]).toEqual({ method: "GET", url: "https://b.example.org/done", headers: [{ name: "Accept", value: "*/*" }] });
  });
  it("stops after too many redirects", async () => {
    const hop = vi.fn(async () => ({ ok: true as const, result: { status: 302, headers: [], body: "", location: "https://a.example.org/again" } }));
    expect(await new PluginNet({ decide: allow, hop }).fetch("p", req())).toMatchObject({ ok: false, message: "Too many redirects" });
    expect(hop).toHaveBeenCalledTimes(MAX_REDIRECTS + 1);
  });
});
