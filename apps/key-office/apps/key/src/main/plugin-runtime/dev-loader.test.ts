import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { repository } from "../kernel/test-paths";
import { devRepinIds, installedPluginFolders, loadDevPackage, loadDevPlugin, pinDevPackages, verifiedInstalledFolders } from "./dev-loader";

vi.mock("electron", () => ({ app: { on: vi.fn() }, ipcMain: { handle: vi.fn(), on: vi.fn() }, protocol: {}, session: {}, WebContentsView: class {}, BrowserWindow: class {} }));

const root = mkdtempSync(join(tmpdir(), "key-dev-loader-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const wordcount = JSON.parse(readFileSync(join(repository, "plugins/examples/packages/org.example.wordcount/manifest.json"), "utf8"));

function folder(name: string, manifest: object, files: Record<string, string> = {}): string {
  const dir = join(root, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest));
  for (const [file, text] of Object.entries(files)) writeFileSync(join(dir, file), text);
  return dir;
}

describe("the developer loader", () => {
  it("takes WASM packages for the plugin host and JS ones for the worker pool", async () => {
    const wasm = await loadDevPackage(folder("wasm", wordcount, { "wordcount.wasm": "\0asm" }));
    expect(wasm).toMatchObject({ kind: "wasm", package: { manifest: { id: "org.example.wordcount" } } });
    const js = { ...wordcount, id: "org.example.js", runtime: { kind: "jsWorker", entry: "main.js" } };
    const loaded = await loadDevPackage(folder("js", js, { "main.js": "export {}" }));
    expect(loaded).toMatchObject({ kind: "jsWorker", plugin: { tier: "development", bundle: "export {}" } });
    await expect(loadDevPlugin(join(root, "wasm"))).rejects.toThrow(/plugin host/);
  });

  it("refuses a WASM package without its component, and Key's own namespace", async () => {
    await expect(loadDevPackage(folder("unbuilt", wordcount))).rejects.toThrow(/build it first/);
    await expect(loadDevPackage(folder("own", { ...wordcount, id: "org.key.mine" }, { "wordcount.wasm": "x" }))).rejects.toThrow(/Key's own namespace/);
  });

  it("loads a WASM package only with the digest the kernel pinned, and says how to trust a rebuild", async () => {
    const pkg = { manifest: wordcount, root: "/dev/wordcount" };
    const pin = vi.fn()
      .mockResolvedValueOnce({ status: "pinned", sha256: "a".repeat(64) })
      .mockResolvedValueOnce({ status: "changed", pinned: "a".repeat(64), found: "b".repeat(64) })
      .mockResolvedValueOnce({ status: "repinned", sha256: "b".repeat(64) });
    const digest = vi.fn().mockResolvedValueOnce("a".repeat(64)).mockResolvedValue("b".repeat(64));
    expect(await pinDevPackages([pkg], { digest, pin })).toEqual({ load: [{ root: "/dev/wordcount", pin: "a".repeat(64), id: "org.example.wordcount" }], issues: [] });
    const changed = await pinDevPackages([pkg], { digest, pin });
    expect(changed.load).toEqual([]);
    expect(changed.issues[0]).toMatch(/--key-plugin-repin=org.example.wordcount/);
    const repinned = await pinDevPackages([pkg], { digest, pin, repin: new Set(["org.example.wordcount"]) });
    expect(pin).toHaveBeenLastCalledWith("org.example.wordcount", "b".repeat(64), true);
    expect(repinned.load[0].pin).toBe("b".repeat(64));
  });

  it("reads the plugins to pin again from the flag and the environment", () => {
    expect([...devRepinIds(["--key-plugin-repin=org.example.a"], { KEY_PLUGIN_REPIN: "org.example.b:org.example.c" })]).toEqual(["org.example.a", "org.example.b", "org.example.c"]);
    expect(devRepinIds([], {}).size).toBe(0);
  });
});

describe("installed packages (M2)", () => {
  it("finds the kernel's installed copies and runs JS ones in the sideloaded tier", async () => {
    const kernel = join(root, "kernel");
    const js = { ...wordcount, id: "org.example.installed", runtime: { kind: "jsWorker", entry: "main.js" } };
    mkdirSync(join(kernel, "installed-plugins"), { recursive: true });
    const copy = folder("kernel/installed-plugins/org.example.installed", js, { "main.js": "export {}" });
    // A copy the kernel was still making, and a stray file, are skipped.
    mkdirSync(join(kernel, "installed-plugins/.org.example.other.installing"), { recursive: true });
    writeFileSync(join(kernel, "installed-plugins/.DS_Store"), "");
    expect(installedPluginFolders(kernel)).toEqual([copy]);
    expect(installedPluginFolders(join(root, "nothing"))).toEqual([]);
    expect(await loadDevPackage(copy, "sideloaded")).toMatchObject({ kind: "jsWorker", plugin: { tier: "sideloaded", manifest: { id: "org.example.installed" } } });
  });
  it("loads the local-transcriber example once built (its manifest passes the schema)", async () => {
    const example = JSON.parse(readFileSync(join(repository, "plugins/examples/local-transcriber/manifest.json"), "utf8"));
    const dir = folder("local-transcriber", example);
    mkdirSync(join(dir, "dist"), { recursive: true });
    writeFileSync(join(dir, "dist/main.js"), "export {}");
    expect(await loadDevPackage(dir, "sideloaded")).toMatchObject({ kind: "jsWorker", plugin: { manifest: { id: "com.example.local-transcriber" } } });
  });
  it("loads an installed package only when the kernel finds its files as installed", async () => {
    const reason = "Changed changed on disk since it was installed, so Key did not load it. Install it again to use it.";
    const verify = vi.fn(async (id: string) => (id === "org.example.changed" ? { ok: false as const, reason } : id === "org.example.broken" ? Promise.reject(new Error("kernel down")) : { ok: true as const }));
    const dir = "/data/kernel/installed-plugins";
    const checked = await verifiedInstalledFolders([`${dir}/org.example.same`, `${dir}/org.example.changed`, `${dir}/org.example.broken`], verify);
    expect(verify.mock.calls.map(([id]) => id)).toEqual(["org.example.same", "org.example.changed", "org.example.broken"]);
    expect(checked.load).toEqual([`${dir}/org.example.same`]);
    expect(checked.issues[0]).toBe(reason);
    expect(checked.issues[1]).toMatch(/org\.example\.broken was not loaded: Key could not check its files/);
  });
});
