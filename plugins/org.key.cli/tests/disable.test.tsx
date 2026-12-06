// @vitest-environment jsdom
// Turning org.key.cli off and on (docs/architecture/plugin-packages.md, "Disabling"), in the
// renderer and main: Settings › Local API & command line leaves Key Settings while Settings › Local API & command line stays
// (the API does not need the command line); main's install channels go; turning it on brings both
// back without a reload. Pairing and CLI callers refused while it is off: the kernel and the `key`
// binary in crates/key-cli/tests/lifecycle.rs, main in plugins/org.key.api/tests/lifecycle.test.ts.
import { afterEach, expect, it, vi } from "vitest";
import { isPluginEnabled, kernelPlugins, resetPluginsForTest } from "../../../apps/key-office/apps/key/src/renderer/contributions/lifecycle";
import { contributedSettingsSections } from "../../../apps/key-office/apps/key/src/renderer/settings-catalog";
import type { MainPluginContext } from "../../../apps/key-office/apps/key/src/main/app-plugins";
vi.hoisted(() => { (globalThis as { key?: object }).key = { on: () => () => {}, action: async () => null, invoke: async () => null }; });
// As the shell does: every plugin's renderer half, the packages' with them. Imported statically,
// so loading them (slow under load) happens while the file is collected, under no hook's timeout.
import { pluginModules } from "../../../apps/key-office/apps/key/src/renderer/plugin-index";
import { MainPlugins } from "../../../apps/key-office/apps/key/src/main/app-plugins";
import cli from "../main/plugin";

vi.mock("electron", () => ({ app: { isPackaged: false, getAppPath: () => "/nowhere/apps/key-office/apps/key" } }));
// The person's login shell is not asked: starting it (`$SHELL -ilc`) takes seconds on a busy machine.
vi.mock("../main/install", async (original) => ({ ...await original<typeof import("../main/install")>(), loginShellPath: async () => ["/usr/bin"] }));

afterEach(resetPluginsForTest);

const API = "org.key.api", CLI = "org.key.cli";
// One page, Local API & command line, with a section from each plugin.
const pages = () => contributedSettingsSections("app", "local-api").map((s) => s.id);

it("loads from the package through the shell's plugin index", async () => {
  expect(Object.keys(pluginModules).some((file) => file.endsWith("plugins/org.key.cli/ui/index.tsx"))).toBe(true);
  expect(pages()).toEqual(["app.local-api.api", "app.local-api.command-line"]);
});

it("takes Settings › Local API & command line away while it is off, leaves Local API, and brings it back", async () => {
  await kernelPlugins.setEnabled({ pluginId: CLI, enabled: false });
  expect([isPluginEnabled(API), isPluginEnabled(CLI)]).toEqual([true, false]);
  expect(pages()).toEqual(["app.local-api.api"]);
  await kernelPlugins.setEnabled({ pluginId: CLI, enabled: true });
  expect(pages()).toEqual(["app.local-api.api", "app.local-api.command-line"]);
});

it("stops main's half with the plugin: its install actions go, and come back", async () => {
  const handlers = new Map<string, unknown>();
  const ipc = { handle: vi.fn((channel: string, handler: unknown) => handlers.set(channel, handler)), removeHandler: vi.fn((channel: string) => handlers.delete(channel)) };
  const context = () => ({ ipc, requireShell: () => undefined }) as unknown as Omit<MainPluginContext, "onWorkspaceChange" | "onOfficeHostStart" | "provide" | "service" | "events" | "hostPrelude" | "actions">;
  const plugins = new MainPlugins([cli]);
  const status = () => plugins.runAction("cli.install.status", { workspaceId: "w1" }).then((s) => Array.isArray((s as { locations: unknown }).locations), (e: Error) => e.message);
  try {
    await plugins.activate(context);
    // Settings › Local API & command line is the package's person-only actions now, never an IPC channel.
    expect([...handlers.keys()]).toEqual([]);
    expect(await status()).toBe(true);
    await plugins.stateChanged({ id: CLI, state: "disabled" });
    expect(await status()).toMatch(/Its plugin is not running/);
    expect(plugins.running).toBe(false);
    await plugins.stateChanged({ id: CLI, state: "enabled" });
    expect(await status()).toBe(true);
  } finally { await plugins.stop(); }
});
