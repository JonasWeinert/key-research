// Turning org.key.browser-bridge off and on (docs/architecture/plugin-packages.md, "Disabling"):
// the local listener closes (the extension finds no Key and says it is not connected), its seams
// leave (institutional access sees no browser; the review's outbox says the bridge is not
// running), its actions answer that it is not running, the pairings are kept, and turning it on
// listens again with the same paired browsers. The kernel's half is
// crates/key-kernel/tests/app_packages.rs.
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MainPlugins } from "../../../apps/key-office/apps/key/src/main/app-plugins";
import { BROWSER_EXTENSION_SEAM, type BrowserExtensionHost } from "../../../apps/key-office/apps/key/src/shared/browser-extension";
import type { BridgeConnection, BridgeOutbox } from "../main/api";

vi.mock("electron", () => ({ shell: { openExternal: vi.fn() } }));
// The bridge listens on the extension's fixed address; here on a free port of its own.
vi.mock("../main/bridge", async (actual) => {
  const real = await actual<typeof import("../main/bridge")>();
  class TestBridge extends real.BrowserBridge {
    constructor(options: ConstructorParameters<typeof real.BrowserBridge>[0]) { super({ ...options, port: testPort }); }
  }
  return { ...real, BrowserBridge: TestBridge };
});
let testPort = 0;
const freePort = () => new Promise<number>((done) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const { port } = s.address() as { port: number }; s.close(() => done(port)); }); });
const reachable = () => new Promise<boolean>((done) => {
  const r = request({ host: "127.0.0.1", port: testPort, path: "/status", method: "GET", headers: { host: `127.0.0.1:${testPort}` } }, (res) => { res.resume(); done(true); });
  r.on("error", () => done(false));
  r.end();
});

const BRIDGE = "org.key.browser-bridge";
let dir: string;
let plugins: MainPlugins;
const emitted: string[] = [];
const host = (): BrowserExtensionHost => ({
  listen: true, file: join(dir, "browser-bridge.json"), incoming: join(dir, "incoming"), developmentReload: false,
  extensionFolder: () => undefined, reveal: () => {}, invoke: async () => null as never, action: async () => null as never,
  workspace: () => ({ id: "w1", name: "Research" }), workspaces: () => [{ id: "w1", name: "Research" }], changed: () => {}, theme: async () => undefined,
  contributions: async () => [], contribute: async () => ({}),
});
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "key-bridge-disable-"));
  testPort = await freePort();
  // A browser paired before: kept across turning the bridge off.
  await writeFile(join(dir, "browser-bridge.json"), JSON.stringify({ browsers: [{ id: "chrome", name: "Google Chrome", token: "t".repeat(40), pairedAt: 1 }] }));
  const { default: bridge } = await import("../main/plugin");
  plugins = new MainPlugins([bridge]);
  plugins.provideHost(BROWSER_EXTENSION_SEAM, host());
  await plugins.activate(() => ({ events: undefined }) as never);
});
afterEach(async () => { await plugins.stop(); await rm(dir, { recursive: true, force: true }); emitted.length = 0; });

it("listens, provides its seams and runs its actions while on", async () => {
  expect(await reachable()).toBe(true);
  expect(plugins.service<BridgeConnection>(`${BRIDGE}.connection`)).toBeDefined();
  expect(plugins.service<BridgeOutbox>(`${BRIDGE}.outbox`)!.put({ block: { kind: "paragraph", text: "PRISMA flow" } })).toMatchObject({ queued: true, connected: false });
  const status = await plugins.runAction("browserBridge.status", {}) as { listening: boolean; browsers: { id: string }[] };
  expect(status.listening).toBe(true);
  expect(status.browsers.map((b) => b.id)).toEqual(["chrome"]);
  // Pairings are the app's (`scope: "app"`): a call names no workspace.
  await expect(plugins.runAction("browserBridge.status", { workspaceId: "w1" })).rejects.toMatchObject({ failure: { code: "invalid_params" } });
});

it("closes the listener, withdraws its seams and actions while off, and comes back with the same pairings", async () => {
  await plugins.stateChanged({ id: BRIDGE, state: "disabled" });
  expect(plugins.running).toBe(false);
  // The extension finds nothing at Key's address: it shows "Key not connected".
  expect(await reachable()).toBe(false);
  expect(plugins.service(`${BRIDGE}.connection`)).toBeUndefined();
  expect(plugins.service(`${BRIDGE}.outbox`)).toBeUndefined();
  await expect(plugins.runAction("browserBridge.status", {})).rejects.toMatchObject({ failure: { code: "target_unavailable" } });
  // The pairings are kept, untouched.
  expect(JSON.parse(await readFile(join(dir, "browser-bridge.json"), "utf8")).browsers.map((b: { id: string }) => b.id)).toEqual(["chrome"]);

  await plugins.stateChanged({ id: BRIDGE, state: "enabled" });
  expect(await reachable()).toBe(true);
  const status = await plugins.runAction("browserBridge.status", {}) as { listening: boolean; browsers: { id: string }[] };
  expect(status).toMatchObject({ listening: true });
  expect(status.browsers.map((b) => b.id)).toEqual(["chrome"]);
});

it("never listens in a test run of the app, and says so rather than failing", async () => {
  await plugins.stop();
  const { default: bridge } = await import("../main/plugin");
  plugins = new MainPlugins([bridge]);
  plugins.provideHost(BROWSER_EXTENSION_SEAM, { ...host(), listen: false });
  await plugins.activate(() => ({}) as never);
  expect(await reachable()).toBe(false);
  const connection = plugins.service<BridgeConnection>(`${BRIDGE}.connection`)!;
  expect(connection.connected()).toBeUndefined();
  expect(await connection.fetchPdf("https://example.org/a.pdf")).toMatchObject({ ok: false, reason: "not-connected" });
  expect(() => plugins.service<BridgeOutbox>(`${BRIDGE}.outbox`)!.put({ block: { kind: "paragraph" } })).toThrow("The browser bridge is not running");
});
