// @vitest-environment jsdom
// Turning org.key.agent off and on (docs/architecture/plugin-packages.md, "Disabling"), in the
// renderer and main: the agent sidebar, its window as a view, the palette's Show agent, Settings ›
// Agent and the activity bar's Agent go at once and come back without a reload; main stops its
// action handlers (its `agent.*` actions answer that it is not running) and starts them again.
// The kernel's half (refused while off, person-only) is crates/key-kernel/tests/app_packages.rs.
import { afterEach, expect, it, vi } from "vitest";
import { isPluginEnabled, kernelPlugins, resetPluginsForTest } from "../../../apps/key-office/apps/key/src/renderer/contributions/lifecycle";
import { activityItems } from "../../../apps/key-office/apps/key/src/renderer/contributions/activity";
import { menus } from "../../../apps/key-office/apps/key/src/renderer/contributions/menus";
import { panels } from "../../../apps/key-office/apps/key/src/renderer/contributions/panels";
import { views } from "../../../apps/key-office/apps/key/src/renderer/contributions/views";
import { settingsPages, settingsSectionsPoint } from "../../../apps/key-office/apps/key/src/renderer/settings-catalog";
vi.hoisted(() => { (globalThis as { key?: object }).key = { on: () => () => {}, action: async () => null, invoke: async () => null }; });
// As the shell does: every plugin's renderer half, the packages' with them. Imported statically,
// so loading them (slow under load) happens while the file is collected, under no hook's timeout.
import { pluginModules } from "../../../apps/key-office/apps/key/src/renderer/plugin-index";
import { MainPlugins } from "../../../apps/key-office/apps/key/src/main/app-plugins";
import agent from "../main/plugin";

vi.mock("electron", () => ({ app: { getAppPath: () => "/app", isPackaged: false, getPath: () => "/tmp", emit: vi.fn() }, shell: { openExternal: vi.fn() }, BrowserWindow: class {} }));

const AGENT = "org.key.agent";
afterEach(resetPluginsForTest);

const owned = (point: { all(): readonly { owner: string; data: object }[] }) => point.all().filter((c) => c.owner === AGENT).map((c) => (c.data as { id?: string; action?: string }).id ?? (c.data as { action: string }).action);
const surfaces = () => ({ panels: owned(panels), views: owned(views), menus: owned(menus), settings: owned(settingsSectionsPoint), activity: owned(activityItems) });
const ON = { panels: ["agent", "agent.bottom"], views: ["agent"], menus: ["agent.panel.toggle", "agent.thread.newTab"], settings: ["app.agents.agent"], activity: ["agent"] };

it("loads from the package through the shell's plugin index", async () => {
  expect(Object.keys(pluginModules).some((file) => file.endsWith("plugins/org.key.agent/ui/index.tsx"))).toBe(true);
  expect(surfaces()).toEqual(ON);
});

it("hides every agent surface while it is off and brings them back", async () => {
  await kernelPlugins.setEnabled({ pluginId: AGENT, enabled: false });
  expect(isPluginEnabled(AGENT)).toBe(false);
  expect(surfaces()).toEqual({ panels: [], views: [], menus: [], settings: [], activity: [] });
  // The rest of the shell's contributions stay.
  expect(panels.all().length + views.all().length + settingsPages.all().length).toBeGreaterThan(0);
  expect(settingsPages.all().some((p) => p.owner === "org.key.shell")).toBe(true);
  await kernelPlugins.setEnabled({ pluginId: AGENT, enabled: true });
  expect(surfaces()).toEqual(ON);
});

it("the sidebar reaches the agent through its typed app actions, naming no workspace but the window's", async () => {
  const calls: [string, Record<string, unknown>][] = [];
  (globalThis as { key?: object }).key = { on: () => () => {}, invoke: async () => null, action: async (name: string, params: Record<string, unknown>) => (calls.push([name, params]), name === "agent.threads" ? [] : {}) };
  const { agentApi } = await import("../ui/useAgent");
  const api = agentApi()!;
  await api.threads();
  await api.respond("t1", "r1", "allow", { scope: "thread" });
  await api.configure!("t1", { model: null });
  await api.openWindow("w1", null);
  expect(calls).toEqual([
    ["agent.threads", {}],
    ["agent.respond", { id: "t1", requestId: "r1", decision: "allow", scope: "thread" }],
    ["agent.configure", { id: "t1", model: null }],
    // The agent window opens on a workspace: its address names it.
    ["agent.openWindow", { workspaceId: "w1", threadId: null }],
  ]);
});

it("stops main's half with the plugin and starts it again", async () => {
  const plugins = new MainPlugins([agent]);
  await plugins.activate(() => ({ directory: "/tmp/key-agent-test" }) as never);
  expect(plugins.handlesAction("agent.openLink")).toBe(true);
  // Running: its handler checks the link.
  await expect(plugins.runAction("agent.openLink", { url: "file:///etc/passwd" })).rejects.toThrow("Unknown link");
  // Threads are the app's (`scope: "app"`): a call names no workspace.
  await expect(plugins.runAction("agent.openLink", { workspaceId: "w1", url: "https://example.org" })).rejects.toMatchObject({ failure: { code: "invalid_params", message: expect.stringContaining("params.workspaceId is not a parameter") } });
  await plugins.stateChanged({ id: AGENT, state: "disabled" });
  expect(plugins.running).toBe(false);
  await expect(plugins.runAction("agent.openLink", { url: "https://example.org" })).rejects.toMatchObject({ failure: { code: "target_unavailable" } });
  await plugins.stateChanged({ id: AGENT, state: "enabled" });
  await expect(plugins.runAction("agent.openLink", { url: "file:///etc/passwd" })).rejects.toThrow("Unknown link");
  // Closed parameters, checked against the manifest before the handler runs.
  await expect(plugins.runAction("agent.send", { id: "t1" })).rejects.toMatchObject({ failure: { code: "invalid_params" } });
  await plugins.stop();
});
