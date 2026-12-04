import { describe, expect, it } from "vitest";
import { usageReport } from "./app-plugins";
import { PluginNet, hopBytes } from "./plugin-runtime/net";

describe("usage outside calls on the ledger", () => {
  it("books a plugin's own tokens and bytes, never zero or negative usage", () => {
    expect(usageReport("org.key.agent", { tokens: 1234.4 })).toEqual({ kind: "usage", plugin: "org.key.agent", usage: { cpuMs: 0, wallMs: 0, netBytes: 0, tokens: 1234 } });
    expect(usageReport("org.key.ai", { tokens: 0, netBytes: -5 })).toBeUndefined();
  });

  it("books every hop of a plugin's net.fetch, the refused redirect's request too", async () => {
    const booked: [string, number][] = [];
    const body = Buffer.alloc(3000, 1).toString("base64");
    const net = new PluginNet({
      decide: async () => ({ verdict: "allow" }) as never,
      hop: async (_id, request) => request.url.endsWith("/a")
        ? { ok: true, result: { status: 302, headers: [], body: "", location: "https://example.org/b" } }
        : { ok: true, result: { status: 200, headers: [{ name: "content-type", value: "text/plain" }], body } },
      book: (id, bytes) => booked.push([id, bytes]),
    });
    const reply = await net.fetch("org.example.p", { method: "GET", url: "https://example.org/a", headers: [] });
    expect(reply.ok).toBe(true);
    expect(booked.map(([id]) => id)).toEqual(["org.example.p", "org.example.p"]);
    expect(booked[1][1]).toBeGreaterThan(3000);
    expect(hopBytes({ method: "GET", url: "https://x.org", headers: [] })).toBeLessThan(40);
  });
});
