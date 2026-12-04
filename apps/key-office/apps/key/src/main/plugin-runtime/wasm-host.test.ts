// K8 end to end: the real kernel, the real key-plugin-host and the Word Count example
// (plugins/examples/packages). A `<pluginId>.*` action is decided by the kernel and runs in
// the WASM host; the plugin's own call of `library.source.get` comes back through the gate
// as `plugin:org.example.wordcount` and is decided again; the ledger turns it off and
// unloads it; the extractor seam serves the Springer plugin.
import { execFileSync } from "node:child_process";
import { appendFileSync, cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ActionCatalogueService, type ActionHosts } from "../actions";
import { KernelClient } from "../kernel/client";
import { KernelGate } from "../kernel/gate";
import { kernelTestExecutable, repository } from "../kernel/test-paths";
import { hostDigest, pinDevPackages } from "./dev-loader";
import { WasmPluginHost } from "./wasm-host";

const target = process.env.CARGO_TARGET_DIR ?? join(repository, "target");
const hostExecutable = process.env.KEY_PLUGIN_HOST_EXECUTABLE ?? join(target, "debug/key-plugin-host");
const ID = "org.example.wordcount";

describe("the WASM plugin host on the kernel", () => {
  const dataDir = mkdtempSync(join(tmpdir(), "key-wasm-e2e-"));
  let kernel: KernelClient, host: WasmPluginHost, gate: KernelGate;
  const desktop = vi.fn(async (command: string, args: Record<string, unknown>) => {
    // The host lists key-actions' actions and its packages' (library.source.get is the library's): the published catalogue's desktop part.
    if (command === "actions_list") return { version: 1, actions: (JSON.parse(readFileSync(join(repository, "docs/api/catalogue.json"), "utf8")) as { actions: { target: string }[] }).actions.filter((a) => a.target === "desktop") };
    const params = (args.params ?? args) as Record<string, unknown>;
    return { ok: true, result: { id: params.id, fields: { title: "Attention is all you need", abstract: "We propose a new simple network architecture." } } };
  });
  const logs: string[] = [];

  beforeAll(async () => {
    if (!process.env.KEY_PLUGIN_HOST_EXECUTABLE) execFileSync("cargo", ["build", "--quiet", "-p", "key-plugin-host", "--bin", "key-plugin-host"], { cwd: repository, stdio: "inherit", env: { ...process.env, CARGO_TARGET_DIR: target } });
    kernel = new KernelClient({
      executable: kernelTestExecutable(), dataDir, plugins: join(repository, "plugins/first-party"),
      packages: [join(repository, "plugins/examples/packages", ID)],
      firstPartyPackages: [join(repository, "plugins/packages/org.key.springer")],
    });
    const service = new ActionCatalogueService({ desktop: desktop as unknown as ActionHosts["desktop"], office: { list: async () => [], run: vi.fn() }, kernel: () => kernel });
    // The person allows the plugin in the workspace when Key asks (Q13).
    gate = new KernelGate(service, async () => "allow");
    host = new WasmPluginHost({
      executable: hostExecutable, kernel, gate,
      packages: [join(repository, "plugins/packages"), join(repository, "plugins/examples/packages")],
      log: (id, level, message) => logs.push(`${id} ${level} ${message}`),
    });
    const { plugins, issues } = await host.start();
    expect(issues).toEqual([]);
    expect(plugins.map((p) => p.id).sort()).toEqual([ID, "org.key.springer"]);
  }, 600_000);

  afterAll(async () => {
    await host?.stop();
    await kernel?.shutdown();
    rmSync(dataDir, { recursive: true, force: true });
  });

  it("refuses a third-party plugin until the person turns it on", async () => {
    const reply = await gate.reply({ kind: "ui", windowId: 1 }, `${ID}.count`, { text: "one two three" });
    expect(reply).toMatchObject({ ok: false, error: { code: "plugin_disabled" } });
  });

  it("runs the plugin's own actions in WASM and its calls as plugin:<id>", async () => {
    await kernel.enable(ID);
    await vi.waitFor(async () => expect(((await host.status()) as { plugins: { id: string; enabled: boolean }[] }).plugins.find((p) => p.id === ID)?.enabled).toBe(true));
    const counted = await gate.reply({ kind: "ui", windowId: 1 }, `${ID}.count`, { text: "one two three four" });
    expect(counted).toEqual({ ok: true, result: { words: 4, characters: 15, minutes: 1 } });
    // Its call of library.source.get goes through the gate and the kernel as the plugin.
    const source = await gate.reply({ kind: "ui", windowId: 1 }, `${ID}.countSource`, { id: "s1", workspaceId: "w1" });
    expect(source).toMatchObject({ ok: true, result: { id: "s1", words: 12 } });
    const { entries } = await kernel.audit(undefined, 200);
    expect(entries.some((e) => e.caller === `plugin:${ID}` && e.subject === "library.source.get" && e.outcome === "allow")).toBe(true);
    expect(desktop.mock.calls.some(([command]) => command !== "actions_list")).toBe(true);
  }, 60_000);

  it("runs before-hooks and hands over facts for its plugins", async () => {
    await kernel.enable(ID);
    // Word Count exports no listeners: its answer to a hook is to pass the value on.
    expect(await host.hook(ID, "action.run", { action: "library.source.get", params: { id: "s1" } })).toEqual({ kind: "next", value: { action: "library.source.get", params: { id: "s1" } } });
    await expect(host.drain(ID)).resolves.toBeUndefined();
  }, 60_000);

  it("draws the plugin's kit panel and redraws it on its events", async () => {
    await kernel.enable(ID);
    expect((await host.manifests()).map((m) => m.id).sort()).toEqual([ID, "org.key.springer"]);
    expect(await host.enabled(ID)).toBe(true);
    const tree = await host.render(ID, "panel-1", "WordCountPanel", { text: "one two" }) as { component: string; children: { component: string; props: Record<string, unknown>; children?: { props: Record<string, unknown> }[] }[] };
    expect(tree.component).toBe("Section");
    expect(tree.children[0]).toMatchObject({ component: "TextArea", props: { value: "one two", onChange: { $handler: "text" } } });
    expect(tree.children[1].children?.[0].props.text).toBe("2 words");
    const next = await host.uiEvent(ID, "panel-1", "text", ["one two three"]) as typeof tree;
    expect(next.children[1].children?.[0].props.text).toBe("3 words");
    await expect(host.render(ID, "panel-1", "Elsewhere", {})).rejects.toThrow(/WordCountPanel/);
  }, 60_000);

  it("turns off with the kernel and unloads when idle", async () => {
    await kernel.enable(ID);
    await gate.reply({ kind: "ui", windowId: 1 }, `${ID}.count`, { text: "a" });
    await kernel.idle(ID);
    await vi.waitFor(async () => expect(((await host.status()) as { plugins: { id: string; loaded: boolean }[] }).plugins.find((p) => p.id === ID)?.loaded).toBe(false));
    await kernel.disable(ID);
    await vi.waitFor(async () => expect(((await host.status()) as { plugins: { id: string; enabled: boolean }[] }).plugins.find((p) => p.id === ID)?.enabled).toBe(false));
    expect(await gate.reply({ kind: "ui", windowId: 1 }, `${ID}.count`, { text: "a" })).toMatchObject({ ok: false, error: { code: "plugin_disabled" } });
  }, 60_000);

  it("loads a developer folder's WASM package with the digest the kernel pinned, and not once it changed", async () => {
    const copy = join(dataDir, "dev-wordcount");
    cpSync(join(repository, "plugins/examples/packages", ID), copy, { recursive: true });
    const deps = { digest: hostDigest(hostExecutable), pin: (id: string, sha256: string, repin: boolean) => kernel.invoke<never>("packages.pin", { id, sha256, repin }) };
    const pkg = { manifest: { id: ID } as never, root: copy };
    const first = await pinDevPackages([pkg], deps);
    expect(first.issues).toEqual([]);
    const dev = new WasmPluginHost({ executable: hostExecutable, kernel, gate, packages: [], devPackages: first.load });
    try {
      const { plugins, issues } = await dev.start();
      expect(issues).toEqual([]);
      expect(plugins.map((p) => p.id)).toEqual([ID]);
    } finally { await dev.stop(); }
    // A rebuild changes the package: refused until the person pins it again.
    appendFileSync(join(copy, "wordcount.wasm"), "rebuilt");
    const changed = await pinDevPackages([pkg], deps);
    expect(changed.load).toEqual([]);
    expect(changed.issues[0]).toMatch(/changed since it was first loaded/);
    const trusted = await pinDevPackages([pkg], { ...deps, repin: new Set([ID]) });
    expect(trusted.load[0].pin).not.toBe(first.load[0].pin);
  }, 120_000);

  it("serves page snapshots to the first-party Springer extractor", async () => {
    const r = await host.extract({ url: "https://link.springer.com/book/10.1007/978-0-387-84858-7", title: "", meta: [{ name: "og:site_name", content: "SpringerLink" }], jsonLd: ['{"@type":"Book","name":"The Elements of Statistical Learning","isbn":"978-0-387-84858-7"}'], identifiers: [] });
    expect(r.errors).toEqual([]);
    expect(r.proposals).toEqual([expect.objectContaining({ plugin: "org.key.springer", fields: expect.objectContaining({ containerTitle: null, isbn: "9780387848587", itemType: "book" }) })]);
  }, 60_000);
});
