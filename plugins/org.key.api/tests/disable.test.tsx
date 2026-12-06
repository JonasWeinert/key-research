// @vitest-environment jsdom
// Turning org.key.api off and on (docs/architecture/plugin-packages.md, "Disabling"), in the
// renderer and main: Settings › Local API & command line leaves Key Settings, and Settings › Local API & command line with it
// (the command line needs the API); main's half stops, so its Settings channels and the
// `org.key.api.sessions` seam go; the rest of Settings stays; turning it on brings all of it back
// without a reload. The listener stopping and starting with real callers is lifecycle.test.ts; the
// kernel's refusals and the `key` binary's answers are
// plugins/org.key.cli/crates/key-cli/tests/lifecycle.rs.
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isPluginEnabled, kernelPlugins, resetPluginsForTest } from "../../../apps/key-office/apps/key/src/renderer/contributions/lifecycle";
import { contributedSettingsSections, settingsSections } from "../../../apps/key-office/apps/key/src/renderer/settings-catalog";
import type { MainPluginContext } from "../../../apps/key-office/apps/key/src/main/app-plugins";
import { API_SESSIONS_SEAM } from "../main/api-sessions";

(globalThis as { key?: object }).key = { on: () => () => {}, action: async () => null, invoke: async () => null };
beforeAll(async () => {
  // As the shell does: every plugin's renderer half, the packages' with them.
  await import("../../../apps/key-office/apps/key/src/renderer/plugin-index");
});
afterEach(resetPluginsForTest);

const API = "org.key.api", CLI = "org.key.cli";
// One page, Local API & command line, with a section from each plugin.
const pages = () => contributedSettingsSections("app", "local-api").map((s) => s.id);
const others = () => settingsSections("app").filter((s) => s.id !== "local-api").length;

it("loads from the package through the shell's plugin index", async () => {
  const { pluginModules } = await import("../../../apps/key-office/apps/key/src/renderer/plugin-index");
  expect(Object.keys(pluginModules).some((file) => file.endsWith("plugins/org.key.api/ui/index.tsx"))).toBe(true);
  expect(pages()).toEqual(["app.local-api.api", "app.local-api.command-line"]);
});

it("takes Settings › Local API & command line and Command Line away while it is off and brings them back", async () => {
  const before = others();
  expect(before).toBeGreaterThan(0);
  await kernelPlugins.setEnabled({ pluginId: API, enabled: false });
  expect([isPluginEnabled(API), isPluginEnabled(CLI)]).toEqual([false, false]);
  expect(pages()).toEqual([]);
  expect(others()).toBe(before);
  // The command line on again needs the API: both come back.
  await kernelPlugins.setEnabled({ pluginId: CLI, enabled: true });
  expect([isPluginEnabled(API), isPluginEnabled(CLI)]).toEqual([true, true]);
  expect(pages()).toEqual(["app.local-api.api", "app.local-api.command-line"]);
});

it("stops main's half with the plugin: its Settings actions and its seam go, and come back", async () => {
  const { MainPlugins } = await import("../../../apps/key-office/apps/key/src/main/app-plugins");
  const { default: api } = await import("../main/plugin");
  const directory = await mkdtemp(join(tmpdir(), "key-api-disable-"));
  const handlers = new Map<string, unknown>();
  const ipc = { handle: vi.fn((channel: string, handler: unknown) => handlers.set(channel, handler)), removeHandler: vi.fn((channel: string) => handlers.delete(channel)) };
  // No call reaches the catalogue here: the listener is off by default (lifecycle.test.ts runs it).
  const catalogue = { list: async () => ({ version: 1, actions: [] }), reply: async () => ({ ok: false }) };
  const context = () => ({
    directory, catalogue, workspaceExists: async () => true, officeDocumentOwner: () => undefined, officeDocumentInfo: async () => ({}),
    confirm: async () => false, appVersion: "1.0.0", workspaces: async () => [], workspaceFolders: async () => [], workspaceParent: () => "/", ask: async () => undefined,
    ipc, requireShell: () => undefined, openPage: () => { throw Error("No windows in tests"); }, broadcast: async () => undefined, invoke: async () => undefined as never,
  }) as unknown as Omit<MainPluginContext, "onWorkspaceChange" | "onOfficeHostStart" | "provide" | "service" | "events" | "hostPrelude" | "actions">;
  const plugins = new MainPlugins([api]);
  const status = () => plugins.runAction("api.status", { workspaceId: "w1" }).then((s) => (s as { listening: boolean }).listening, (e: Error) => e.message);
  try {
    await plugins.activate(context);
    // Settings › Local API & command line is the package's person-only actions now, never an IPC channel.
    expect([...handlers.keys()]).toEqual([]);
    expect(await status()).toBe(false);
    expect(plugins.service(API_SESSIONS_SEAM)).toBeDefined();

    await plugins.stateChanged({ id: API, state: "disabled" });
    expect(await status()).toMatch(/Its plugin is not running/);
    expect(plugins.service(API_SESSIONS_SEAM)).toBeUndefined();
    expect(plugins.running).toBe(false);

    await plugins.stateChanged({ id: API, state: "enabled" });
    expect(await status()).toBe(false);
    expect(plugins.service(API_SESSIONS_SEAM)).toBeDefined();
  } finally { await plugins.stop(); await rm(directory, { recursive: true, force: true }); }
});
