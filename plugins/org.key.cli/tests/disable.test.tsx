// @vitest-environment jsdom
// Turning org.key.cli off and on (docs/architecture/plugin-packages.md, "Disabling"), in the
// renderer and main: Settings › Command Line leaves Key Settings while Settings › Local API stays
// (the API does not need the command line); main's install channels go; turning it on brings both
// back without a reload. Pairing and CLI callers refused while it is off: the kernel and the `key`
// binary in crates/key-cli/tests/lifecycle.rs, main in plugins/org.key.api/tests/lifecycle.test.ts.
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { isPluginEnabled, kernelPlugins, resetPluginsForTest } from "../../../apps/key-office/apps/key/src/renderer/contributions/lifecycle";
import { settingsSections } from "../../../apps/key-office/apps/key/src/renderer/settings-catalog";
import type { MainPluginContext } from "../../../apps/key-office/apps/key/src/main/app-plugins";

vi.mock("electron", () => ({ app: { isPackaged: false, getAppPath: () => "/nowhere/apps/key-office/apps/key" } }));

(globalThis as { key?: object }).key = { on: () => () => {}, action: async () => null, invoke: async () => null };
beforeAll(async () => {
  // As the shell does: every plugin's renderer half, the packages' with them.
  await import("../../../apps/key-office/apps/key/src/renderer/plugin-index");
});
afterEach(resetPluginsForTest);

const API = "org.key.api", CLI = "org.key.cli";
const pages = () => settingsSections("app").map((s) => s.id).filter((id) => id === "local-api" || id === "command-line");

it("loads from the package through the shell's plugin index", async () => {
  const { pluginModules } = await import("../../../apps/key-office/apps/key/src/renderer/plugin-index");
  expect(Object.keys(pluginModules).some((file) => file.endsWith("plugins/org.key.cli/ui/index.tsx"))).toBe(true);
  expect(pages()).toEqual(["local-api", "command-line"]);
});

it("takes Settings › Command Line away while it is off, leaves Local API, and brings it back", async () => {
  await kernelPlugins.setEnabled({ pluginId: CLI, enabled: false });
  expect([isPluginEnabled(API), isPluginEnabled(CLI)]).toEqual([true, false]);
  expect(pages()).toEqual(["local-api"]);
  await kernelPlugins.setEnabled({ pluginId: CLI, enabled: true });
  expect(pages()).toEqual(["local-api", "command-line"]);
});

it("stops main's half with the plugin: its install channels go, and come back", async () => {
  const { MainPlugins } = await import("../../../apps/key-office/apps/key/src/main/app-plugins");
  const { default: cli } = await import("../main/plugin");
  const handlers = new Map<string, unknown>();
  const ipc = { handle: vi.fn((channel: string, handler: unknown) => handlers.set(channel, handler)), removeHandler: vi.fn((channel: string) => handlers.delete(channel)) };
  const context = () => ({ ipc, requireShell: () => undefined }) as unknown as Omit<MainPluginContext, "onWorkspaceChange" | "onOfficeHostStart" | "provide" | "service" | "events" | "hostPrelude" | "actions">;
  const channels = ["key:cli-install", "key:cli-status", "key:cli-uninstall"];
  const plugins = new MainPlugins([cli]);
  try {
    await plugins.activate(context);
    expect([...handlers.keys()].sort()).toEqual(channels);
    await plugins.stateChanged({ id: CLI, state: "disabled" });
    expect([...handlers.keys()]).toEqual([]);
    expect(plugins.running).toBe(false);
    await plugins.stateChanged({ id: CLI, state: "enabled" });
    expect([...handlers.keys()].sort()).toEqual(channels);
  } finally { await plugins.stop(); }
});
