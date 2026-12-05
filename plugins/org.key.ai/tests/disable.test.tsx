// @vitest-environment jsdom
// Turning org.key.ai off and on (docs/architecture/plugin-packages.md, "Disabling"), in the
// renderer and main: Key Settings › AI assistant and the seam other areas draw AI through go at
// once; a database formula offers no "Describe it in words" and fill's sheet says why an AI recipe
// cannot run, while rule recipes stay, and so do the on-device models (the kernel's model store:
// Settings › Search & indexing's group, the model card and the sidebar's model line); main's ai.* handlers and the `org.key.ai.completion` seam go, so fill's and the
// review's AI steps say the plugin is off. Keys stay in the secret store, which lends the plugin
// only its own `ai:` names. Turning it on brings all of it back. The kernel's half is
// crates/key-kernel/tests/ai_package.rs.
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { isPluginEnabled, kernelPlugins, resetPluginsForTest } from "../../../apps/key-office/apps/key/src/renderer/contributions/lifecycle";
import { seam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import { hosts } from "../../../apps/key-office/apps/key/src/renderer/contributions/hosts";
import { contributedSettingsSections, settingsSections } from "../../../apps/key-office/apps/key/src/renderer/settings-catalog";
import type { AiHostSeam } from "../main/plugin";

vi.mock("electron", () => ({ app: { getPath: () => "/tmp" }, net: { isOnline: () => true }, powerMonitor: { isOnBatteryPower: () => false, on: vi.fn(), off: vi.fn() } }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
const asked: string[] = [];
(globalThis as { key?: object }).key = {
  on: () => () => {},
  action: async (name: string) => {
    asked.push(name);
    if (name === "ai.status") return { configured: true, available: true, provider: "anthropic", providerName: "Anthropic (Claude)", model: "claude-haiku-4-5" };
    if (name === "database.formula.catalog") return { functions: [], fields: [], properties: [], templates: [], examples: [] };
    return null;
  },
};
beforeAll(async () => {
  // As the shell does: every plugin's renderer half, the packages' with them.
  await import("../../../apps/key-office/apps/key/src/renderer/plugin-index");
});
afterEach(resetPluginsForTest);

const AI = "org.key.ai";
const surfaces = () => ({
  settings: contributedSettingsSections("app", "ai").some((s) => s.id === "app.ai.key-ai"),
  assist: !!seam("org.key.ai.assist"),
  // The sidebar's model line is search's (the kernel's model store), whichever way AI is.
  modelLine: hosts.all().some((c) => c.data.id === "model-progress" && c.owner === "org.key.search"),
});
const ON = { settings: true, assist: true, modelLine: true };

async function draw(element: React.ReactElement) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(element));
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
  const text = host.textContent ?? "";
  await act(async () => root.unmount());
  host.remove();
  return text;
}

it("loads from the package through the shell's plugin index", async () => {
  const { pluginModules } = await import("../../../apps/key-office/apps/key/src/renderer/plugin-index");
  expect(Object.keys(pluginModules).some((file) => file.endsWith("plugins/org.key.ai/ui/index.tsx"))).toBe(true);
  expect(surfaces()).toEqual(ON);
});

it("hides every AI surface while it is off and brings them back, in place", async () => {
  const order = () => settingsSections("app").map((s) => s.id);
  const before = order();
  // AI & agents, right after Services & API keys: one page for Key's own AI and the agent.
  expect(before.slice(before.indexOf("services"), before.indexOf("services") + 2)).toEqual(["services", "ai"]);
  expect(before).not.toContain("agent");
  await kernelPlugins.setEnabled({ pluginId: AI, enabled: false });
  expect(isPluginEnabled(AI)).toBe(false);
  expect(surfaces()).toEqual({ settings: false, assist: false, modelLine: true });
  // The rest of Settings stays, the page included: the agent's section is still on it.
  expect(order()).toEqual(before);
  await kernelPlugins.setEnabled({ pluginId: AI, enabled: true });
  expect(surfaces()).toEqual(ON);
  expect(order()).toEqual(before);
});

it("drops a formula's \"Describe it in words\" while off and asks nothing of AI", async () => {
  const { default: FormulaBuilder } = await import("../../../apps/key-office/apps/key/src/renderer/FormulaBuilder");
  const builder = () => draw(<FormulaBuilder invoke={(async () => null) as never} workspaceId="w1" name="Age" formula="" onDone={() => {}} onCancel={() => {}} />);
  asked.length = 0;
  expect(await builder()).toContain("Describe it in words");
  expect(asked).toContain("ai.status");
  await kernelPlugins.setEnabled({ pluginId: AI, enabled: false });
  asked.length = 0;
  const off = await builder();
  expect(off).not.toContain("Describe it in words");
  expect(off).toContain("Start from an example");
  expect(asked.filter((name) => name.startsWith("ai."))).toEqual([]);
  await kernelPlugins.setEnabled({ pluginId: AI, enabled: true });
  expect(await builder()).toContain("Describe it in words");
});

it("withdraws main's AI actions and completion seam while off, keeps keys in the store, and runs them again after", async () => {
  const { MainPlugins } = await import("../../../apps/key-office/apps/key/src/main/app-plugins");
  const { default: ai } = await import("../main/plugin");
  const keys = new Map<string, string>();
  const scoped = (name: string) => {
    if (!name.startsWith("ai:")) throw Error("The AI service keeps only its own keys");
    return name;
  };
  const lent: AiHostSeam = {
    settingsPath: join(await mkdtemp(join(tmpdir(), "key-ai-")), "ai-settings.json"),
    secrets: () => ({
      status: () => ({ backend: "test", locked: false }) as never,
      get: (name) => keys.get(scoped(name)),
      info: (name) => ({ set: keys.has(scoped(name)), hint: keys.get(name)?.slice(-4) }) as never,
      set: async (name, value) => void keys.set(scoped(name), value) as never,
      delete: async (name) => void keys.delete(scoped(name)) as never,
    }),
    openExternal: () => {},
    notify: () => {},
  };
  const invoke = vi.fn(async (_workspaceId: string, command: string) => (command === "store_models" ? { models: [] } : null));
  const plugins = new MainPlugins([ai]);
  plugins.provideHost("org.key.shell.ai", lent);
  await plugins.activate(() => ({ invoke }) as never);
  await plugins.runAction("ai.choose", { workspaceId: "w1", provider: "anthropic" });
  await plugins.runAction("ai.setKey", { workspaceId: "w1", provider: "anthropic", key: "sk-ant-test-7f3a" });
  expect(keys.get("ai:anthropic")).toBe("sk-ant-test-7f3a");
  // The renderer sees whether a key is set, never the key.
  const listing = (await plugins.runAction("ai.providers", { workspaceId: "w1" })) as { providers: { id: string; key: unknown }[] };
  expect(JSON.stringify(listing)).not.toContain("sk-ant-test-7f3a");
  expect((await plugins.runAction("ai.status", { workspaceId: "w1" })) as object).toMatchObject({ configured: true, provider: "anthropic" });
  expect(plugins.service("org.key.ai.completion")).toBeDefined();

  await plugins.stateChanged({ id: AI, state: "disabled" });
  await expect(plugins.runAction("ai.status", { workspaceId: "w1" })).rejects.toMatchObject({ failure: { code: "target_unavailable" } });
  expect(plugins.service("org.key.ai.completion")).toBeUndefined();
  // Turned off, nothing is lost: the key stays in the secret store.
  expect(keys.get("ai:anthropic")).toBe("sk-ant-test-7f3a");

  await plugins.stateChanged({ id: AI, state: "enabled" });
  expect(plugins.service("org.key.ai.completion")).toBeDefined();
  expect((await plugins.runAction("ai.status", { workspaceId: "w1" })) as object).toMatchObject({ configured: true, provider: "anthropic", model: "claude-haiku-4-5" });
  await plugins.stop();
});
