// @vitest-environment jsdom
// Turning org.key.access off and on (docs/architecture/plugin-packages.md, "Disabling"), in the
// renderer and main: every access surface goes at once (Settings › Library access, the passkey
// sign-in card over a browser tab, the notice that a fetch waits in the person's browser), the
// rest of Settings keeps its pages and order, main's half stops (its actions are refused, its
// `org.key.access.route` seam goes) and Find PDF does without it, and turning it on brings all of
// it back without a reload. The kernel's and the host's halves are tested in
// crates/key-access/tests/lifecycle.rs.
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { isPluginEnabled, kernelPlugins, resetPluginsForTest } from "../../../apps/key-office/apps/key/src/renderer/contributions/lifecycle";
import { hosts } from "../../../apps/key-office/apps/key/src/renderer/contributions/hosts";
import { contributedSettingsPage, contributedSettingsSections, settingsSections } from "../../../apps/key-office/apps/key/src/renderer/settings-catalog";
import { specimenSettings } from "../../../apps/key-office/apps/key/src/renderer/action-specimen-model";
import { BROWSER_ACCESS, type BrowserAccessSeam } from "../../../apps/key-office/apps/key/src/main/browser/access-seam";
import { ACCESS_ROUTE, type AccessRouteSeam } from "../main/api";
import type { BridgeConnection } from "../../org.key.browser-bridge/main/api";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const ACCESS = "org.key.access";
// The preload bridge, as far as Settings › Library access uses it: typed actions (each recorded;
// the kernel refuses the plugin's while it is off, as crates/key-access/tests/lifecycle.rs shows).
const asked: { name: string; params: Record<string, unknown> }[] = [];
const answers: Record<string, unknown> = {
  "access.status.get": { listening: true, available: true, browsers: [{ id: "chrome", name: "Google Chrome", connected: true, version: "1.4.0" }], installed: [{ id: "chrome", name: "Google Chrome" }] },
  "access.platform.list": { platforms: [{ id: "elsevier", name: "Elsevier" }] },
  "access.proxy.list": { proxies: [] },
};
(globalThis as { key?: object }).key = {
  on: () => () => {},
  action: async (name: string, params: Record<string, unknown>) => {
    asked.push({ name, params });
    if (name.startsWith("access.") && !isPluginEnabled(ACCESS)) throw Error("Institutional access is turned off in Settings › Plugins");
    return answers[name] ?? null;
  },
  invoke: async () => null,
};
beforeAll(async () => {
  // As the shell does: every plugin's renderer half, the packages' with them.
  await import("../../../apps/key-office/apps/key/src/renderer/plugin-index");
});
afterEach(resetPluginsForTest);

const appPages = () => settingsSections("app").map((s) => s.id);
const surfaces = () => ({
  settings: appPages().includes("access"),
  hosts: hosts.all().filter((c) => c.owner === ACCESS).map((c) => `${c.data.slot} ${c.data.id}`).sort(),
});

it("loads from the package through the shell's plugin index, with its page where it always was", async () => {
  const { pluginModules } = await import("../../../apps/key-office/apps/key/src/renderer/plugin-index");
  expect(Object.keys(pluginModules).some((file) => file.endsWith("plugins/org.key.access/ui/index.tsx"))).toBe(true);
  expect(surfaces()).toEqual({ settings: true, hosts: ["app.end needs-you"] });
  const pages = appPages();
  expect(pages.slice(pages.indexOf("web"), pages.indexOf("web") + 3)).toEqual(["web", "access", "extension"]);
});

it("hides every access surface while it is off, keeps the rest of Settings, and brings them back", async () => {
  const before = appPages();
  await kernelPlugins.setEnabled({ pluginId: ACCESS, enabled: false });
  expect(isPluginEnabled(ACCESS)).toBe(false);
  expect(surfaces()).toEqual({ settings: false, hosts: [] });
  expect(contributedSettingsPage("app", "access")).toBeUndefined();
  expect(appPages()).toEqual(before.filter((id) => id !== "access"));
  await kernelPlugins.setEnabled({ pluginId: ACCESS, enabled: true });
  expect(surfaces()).toEqual({ settings: true, hosts: ["app.end needs-you"] });
  expect(appPages()).toEqual(before);
});

it("draws Settings › Library access with the plugin's typed actions only", async () => {
  const render = contributedSettingsPage("app", "access")!;
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  asked.length = 0;
  await act(async () => root.render(<>{render({ workspaces: [], workspaceId: "w1", settings: specimenSettings, onSettings: () => {} })}</>));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  expect(host.textContent).toContain("Your institution");
  // Whether a browser is connected is said here; the browsers themselves are on Browser extension.
  expect(host.textContent).toContain("Browser extensionConnected in");
  expect(asked.map((a) => a.name).sort()).toEqual(["access.platform.list", "access.proxy.list", "access.status.get"]);
  expect(asked.every((a) => a.params.workspaceId === "w1")).toBe(true);
  await act(async () => root.unmount());
  host.remove();
});

it("draws its browsers on Settings › Browser extension", async () => {
  const section = contributedSettingsSections("app", "extension").find((s) => s.id === "app.extension.browsers")!;
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  asked.length = 0;
  await act(async () => root.render(<>{section.render({ workspaces: [], workspaceId: "w1", settings: specimenSettings, onSettings: () => {} })}</>));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  expect(host.textContent).toContain("Connected · extension 1.4.0");
  // The extension's floating button settings are the browser bridge's (app-scoped: no workspace).
  expect(asked.map((a) => a.name).sort()).toEqual(["access.status.get", "browserBridge.pill.get"]);
  expect(asked.every((a) => a.name.startsWith("browserBridge.") || a.params.workspaceId === "w1")).toBe(true);
  await act(async () => root.unmount());
  host.remove();
});

it("stops main's half with the plugin: its actions and route go, Find PDF does without them, and both come back", async () => {
  const { MainPlugins } = await import("../../../apps/key-office/apps/key/src/main/app-plugins");
  const { WebSearch } = await import("../../../apps/key-office/apps/key/src/main/web-search/index");
  const { default: access } = await import("../main/plugin");
  const fetchPdf = vi.fn(async () => ({ ok: true as const, path: "/tmp/job/a.pdf", from: "https://cdn.example/a.pdf" }));
  // The browser bridge (org.key.browser-bridge), as its seam lends the paired browsers.
  const connection: BridgeConnection = {
    connected: () => ({ id: "chrome", name: "Google Chrome" }) as never,
    fetchPdf: fetchPdf as never,
    status: async () => ({ listening: true, browsers: [], installed: [] }),
    savesPdfs: async () => false,
    bringForward: async () => true,
  };
  const browser: BrowserAccessSeam = {
    routing: true,
    settings: () => ({ browserRoute: true, pace: { default: [2, 3], publishers: {} } }),
    needsYou: () => {},
    savedProxy: () => undefined,
    direct: async () => undefined,
    proxies: async () => ({ proxies: [] }),
    importProxies: async () => ({}),
    setProxyPrefs: async () => ({}),
    saveProxy: async () => ({}),
    removeProxy: async () => ({}),
    proxyNetwork: async () => ({}),
  };
  const invoke = vi.fn(async () => ({ routes: [{ kind: "direct", url: "https://publisher.example/a", label: "The page as it is" }], pace: { min: 0, max: 0 } }));
  const plugins = new MainPlugins([access]);
  plugins.provideHost(BROWSER_ACCESS, browser);
  plugins.provideHost("org.key.browser-bridge.connection", connection);
  await plugins.activate(() => ({ invoke }) as never);
  const route = () => plugins.service<AccessRouteSeam>(ACCESS_ROUTE);
  expect(route()?.available()).toBe(true);
  expect(await plugins.runAction("access.status.get", { workspaceId: "w1" })).toMatchObject({ listening: true, bridge: true, available: true, settings: { browserRoute: true } });
  // Find PDF for a library source: the host's answer is "behind the publisher's page".
  const host = vi.fn(async () => ({ status: "browser", url: "https://doi.org/10.1/x" }));
  const attachPdf = vi.fn(async () => undefined);
  const search = new WebSearch({ invoke: host, emit: vi.fn(), anyWorkspace: () => "w1", accessRoute: route, attachPdf });
  expect(await search.handle("web_find_pdf", { id: "s1", title: "A paper", through: "one" }, "w1")).toMatchObject({ status: "attached", via: "browser" });
  expect(invoke).toHaveBeenCalledWith("w1", "web_access_routes", expect.objectContaining({ url: "https://doi.org/10.1/x" }));

  await plugins.stateChanged({ id: ACCESS, state: "disabled" });
  expect(route()).toBeUndefined();
  await expect(plugins.runAction("access.status.get", { workspaceId: "w1" })).rejects.toMatchObject({ failure: { code: "target_unavailable" } });
  fetchPdf.mockClear();
  attachPdf.mockClear();
  // Off: the open-access chain's answer as it is; the page opens in Key's browser, no browser fetch.
  expect(await search.handle("web_find_pdf", { id: "s1", title: "A paper", through: "one" }, "w1")).toEqual({ status: "browser", url: "https://doi.org/10.1/x" });
  expect(fetchPdf).not.toHaveBeenCalled();
  expect(attachPdf).not.toHaveBeenCalled();

  await plugins.stateChanged({ id: ACCESS, state: "enabled" });
  expect(route()?.available()).toBe(true);
  expect(await plugins.runAction("access.publisher.retry", { workspaceId: "w1" })).toBeNull();
  await plugins.stop();
});

it("runs the library proxies as its typed actions (no proxies IPC), refuses them while off, and runs them again", async () => {
  const { MainPlugins } = await import("../../../apps/key-office/apps/key/src/main/app-plugins");
  const { default: access } = await import("../main/plugin");
  // The browser shell's proxy service, as `org.key.browser.access` lends it: each step answers
  // the person's settings, proxies and learned networks.
  const snapshot = { prefs: { mode: "auto" }, proxies: [{ id: "p1", name: "LSE Library", hosts: ["www.jstor.org"], enabled: true }], networks: [{ id: "n1" }] };
  const shell = {
    proxies: vi.fn(async () => snapshot),
    importProxies: vi.fn(async () => ({ found: [], added: 0, updated: 0, data: snapshot })),
    setProxyPrefs: vi.fn(async () => snapshot),
    saveProxy: vi.fn(async () => snapshot),
    removeProxy: vi.fn(async () => snapshot),
    proxyNetwork: vi.fn(async () => snapshot),
  };
  const browser: BrowserAccessSeam = {
    routing: false,
    settings: () => ({ browserRoute: true, pace: { default: [2, 3], publishers: {} } }),
    needsYou: () => {},
    savedProxy: () => undefined,
    direct: async () => undefined,
    ...shell,
  };
  const plugins = new MainPlugins([access]);
  plugins.provideHost(BROWSER_ACCESS, browser);
  await plugins.activate(() => ({ invoke: vi.fn() }) as never);
  const steps: [string, Record<string, unknown>, () => unknown][] = [
    ["access.proxy.list", {}, () => expect(shell.proxies).toHaveBeenCalled()],
    ["access.proxy.import", { follow: true }, () => expect(shell.importProxies).toHaveBeenCalledWith({ follow: true })],
    ["access.proxy.prefs.set", { prefs: { mode: "always", followZotero: true } }, () => expect(shell.setProxyPrefs).toHaveBeenCalledWith({ mode: "always", followZotero: true })],
    ["access.proxy.save", { proxy: { name: "Mine", scheme: "https://login.proxy.example/login?url=%u" } }, () => expect(shell.saveProxy).toHaveBeenCalledWith({ name: "Mine", scheme: "https://login.proxy.example/login?url=%u" })],
    ["access.proxy.remove", { id: "p1" }, () => expect(shell.removeProxy).toHaveBeenCalledWith("p1")],
    ["access.proxy.network", { op: "choose", id: "n1", proxyId: "p1", access: "direct" }, () => expect(shell.proxyNetwork).toHaveBeenCalledWith({ op: "choose", id: "n1", proxyId: "p1", access: "direct" })],
  ];
  for (const [name, params, check] of steps) {
    expect(plugins.handlesAction(name)).toBe(true);
    const answer = await plugins.runAction(name, { workspaceId: "w1", ...params });
    expect(name === "access.proxy.import" ? (answer as { data: unknown }).data : answer).toEqual(snapshot);
    check();
  }
  // The manifest's closed parameters are checked before anything runs.
  await expect(plugins.runAction("access.proxy.prefs.set", { workspaceId: "w1", prefs: { mode: "sometimes" } })).rejects.toMatchObject({ failure: { code: "invalid_params" } });
  await expect(plugins.runAction("access.proxy.network", { workspaceId: "w1", op: "rename", id: "n1" })).rejects.toMatchObject({ failure: { code: "invalid_params" } });
  // The preload's raw proxies bridge is gone: Settings and the smokes use these actions.
  const { default: preload } = await import("../../../apps/key-office/apps/key/src/preload/index.ts?raw");
  expect(preload).not.toContain("key:proxies");

  await plugins.stateChanged({ id: ACCESS, state: "disabled" });
  for (const [name, params] of steps) await expect(plugins.runAction(name, { workspaceId: "w1", ...params })).rejects.toMatchObject({ failure: { code: "target_unavailable" } });
  shell.removeProxy.mockClear();

  await plugins.stateChanged({ id: ACCESS, state: "enabled" });
  expect(await plugins.runAction("access.proxy.remove", { workspaceId: "w1", id: "p1" })).toEqual(snapshot);
  expect(shell.removeProxy).toHaveBeenCalledTimes(1);
  await plugins.stop();
});
