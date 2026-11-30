import { describe, expect, it, vi } from "vitest";
import { BrowserContributions, capabilityPhrase, sanitizeKit, urlMatches, type BrowserManifest } from "./browser-contributions";

const manifest: BrowserManifest = {
  id: "org.example.wordcount", name: "Word Count",
  contributes: { browser: {
    pageActions: [
      { id: "count", title: "Count words", placement: "pill", action: "org.example.wordcount.count", matches: ["https://docs.example.org/*"], capabilities: ["readSelection", "insertAtCursor", "fetchPdf"] },
    ],
    panelSections: [{ id: "count", title: "Word count", matches: ["https://*/*"], render: "org.example.wordcount.panel" }],
    saveFields: [{ id: "length", label: "Length", input: "choice", options: [{ value: "short", label: "Short read" }], matches: ["https://*/*"], action: "org.example.wordcount.tag" }],
  } },
};

function service(opts: { granted?: string[]; yes?: boolean; result?: unknown } = {}) {
  const granted = new Set(opts.granted ?? []);
  const kernel = { invoke: vi.fn(async (_c: string, a: Record<string, unknown> = {}) => {
    if (a.confirmed) granted.add(String(a.capability));
    return granted.has(String(a.capability)) ? { verdict: "allow" } : { verdict: "confirm", by: "key", reason: "first use" };
  }) };
  const gate = { reply: vi.fn(async (_caller: unknown, action: string, params: Record<string, unknown>) => ({ ok: true as const, result: opts.result ?? { action, params } })) };
  const confirm = vi.fn(async () => opts.yes ?? true);
  return { s: new BrowserContributions({ manifests: async () => [manifest], kernel: kernel as never, gate: gate as never, confirm }), kernel, gate, confirm };
}

describe("browser contributions", () => {
  it("lists only what matches the page, with the fixed capabilities only", async () => {
    const { s } = service();
    const { plugins } = await s.list("https://docs.example.org/d/1") as { plugins: { pageActions: { capabilities: string[] }[]; panelSections: unknown[]; saveFields: unknown[] }[] };
    expect(plugins[0].pageActions[0].capabilities).toEqual(["readSelection", "insertAtCursor"]);
    expect(plugins[0].panelSections).toHaveLength(1);
    expect((await s.list("https://other.test/") as { plugins: { pageActions: unknown[] }[] }).plugins[0].pageActions).toEqual([]);
    expect(await s.list("chrome://settings")).toEqual({ plugins: [] });
  });

  it("asks the person once per site, in Key, and honours a no", async () => {
    const no = service({ yes: false });
    expect(await no.s.contribute({ phase: "grant", pluginId: manifest.id, kind: "pageAction", id: "count", url: "https://docs.example.org/d/1" })).toEqual({ capabilities: [], declined: true });
    const yes = service({ yes: true });
    expect(await yes.s.contribute({ phase: "grant", pluginId: manifest.id, kind: "pageAction", id: "count", url: "https://docs.example.org/d/1" })).toEqual({ capabilities: ["readSelection", "insertAtCursor"] });
    expect(yes.confirm).toHaveBeenCalledWith("Word Count", "https://docs.example.org", ["readSelection", "insertAtCursor"]);
    expect(yes.kernel.invoke).toHaveBeenCalledWith("browser.decide", expect.objectContaining({ capability: "insertAtCursor", confirmed: true }));
  });

  it("passes only granted results to the plugin and lets the add-on insert only with the grant", async () => {
    const { s, gate } = service({ granted: ["readSelection"], result: { insert: "4 words" } });
    const out = await s.contribute({ phase: "run", pluginId: manifest.id, kind: "pageAction", id: "count", url: "https://docs.example.org/d/1", results: { readSelection: { text: "a b" }, readMetadata: { title: "x" } } });
    expect(gate.reply).toHaveBeenCalledWith({ kind: "main" }, "org.example.wordcount.count", { url: "https://docs.example.org/d/1", selection: { text: "a b" } }, { gesture: true });
    expect(out).toEqual({ result: { insert: "4 words" } });
    const granted = service({ granted: ["readSelection", "insertAtCursor"], result: { insert: "4 words" } });
    expect(await granted.s.contribute({ phase: "run", pluginId: manifest.id, kind: "pageAction", id: "count", url: "https://docs.example.org/d/1" })).toMatchObject({ insert: "4 words" });
    await expect(s.contribute({ phase: "run", pluginId: manifest.id, kind: "pageAction", id: "count", url: "https://other.test/" })).rejects.toThrow(/nothing for this page/);
  });

  it("renders panel sections as sanitized kit trees and sends Save-card values", async () => {
    const tree = { component: "Section", props: { title: "Word count", onPress: { $handler: 1 } }, children: [{ component: "Script", props: {} }, { component: "Badge", props: { text: "3 words" } }] };
    const { s, gate } = service({ result: tree });
    expect(await s.contribute({ phase: "run", pluginId: manifest.id, kind: "panelSection", id: "count", url: "https://a.test/" })).toEqual({ tree: { component: "Section", props: { title: "Word count" }, children: [{ component: "Badge", props: { text: "3 words" } }] } });
    await s.contribute({ phase: "run", pluginId: manifest.id, kind: "saveField", id: "length", url: "https://a.test/", value: "short", sourceId: "s1" });
    expect(gate.reply).toHaveBeenLastCalledWith({ kind: "main" }, "org.example.wordcount.tag", { url: "https://a.test/", value: "short", sourceId: "s1" }, { gesture: true });
  });

  it("globs, kit limits and phrases", () => {
    expect(urlMatches("https://*/*", "https://a.test/x")).toBe(true);
    expect(urlMatches("https://docs.example.org/*", "https://docs.example.org.evil.test/")).toBe(false);
    let deep: Record<string, unknown> = { component: "Text", props: { text: "x" } };
    for (let i = 0; i < 20; i++) deep = { component: "Stack", children: [deep] };
    expect(JSON.stringify(sanitizeKit(deep))).not.toContain("Text");
    expect(capabilityPhrase(["readSelection", "insertAtCursor"])).toBe("read the text you select and insert text where you type");
  });
});
