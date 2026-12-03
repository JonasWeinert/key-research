// @vitest-environment jsdom
// Turning org.key.web off and on (docs/architecture/plugin-packages.md, "Disabling"), in the
// renderer and main: the web reader's tab and panel, a browser tab's bar, Key Settings › Web &
// browser and the seams the search page, the search picker, a source's page and the PDF reader
// draw web search and saved pages through all go at once; the search page keeps searching the
// workspace without its Web pill; main's web.* handlers go and the kernel's routing answers that
// the plugin is not running. Turning it on brings all of it back without a reload. The kernel's
// half is crates/key-kernel/tests/web_package.rs.
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { isPluginEnabled, kernelPlugins, resetPluginsForTest } from "../../../apps/key-office/apps/key/src/renderer/contributions/lifecycle";
import { seam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import { views } from "../../../apps/key-office/apps/key/src/renderer/contributions/views";
import { hosts } from "../../../apps/key-office/apps/key/src/renderer/contributions/hosts";
import { settingsSections } from "../../../apps/key-office/apps/key/src/renderer/settings-catalog";

vi.mock("electron", () => ({ app: { getPath: () => "/tmp" }, net: { isOnline: () => true }, powerMonitor: { isOnBatteryPower: () => false, on: vi.fn(), off: vi.fn() } }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
Element.prototype.scrollIntoView ??= function () {};
const asked: string[] = [];
(globalThis as { key?: object }).key = {
  on: () => () => {},
  action: async (name: string) => {
    asked.push(name);
    if (name === "library.find") return { titles: [], text: [], meaning: [], pending: false, semantic: false, counts: {}, all: 0 };
    if (name === "web.providers") return [];
    return null;
  },
};
beforeAll(async () => {
  // As the shell does: every plugin's renderer half, the packages' with them.
  await import("../../../apps/key-office/apps/key/src/renderer/plugin-index");
});
afterEach(resetPluginsForTest);

const WEB = "org.key.web";
const surfaces = () => ({
  views: views.all().filter((c) => c.owner === WEB).map((c) => c.data.id),
  hosts: hosts.all().filter((c) => c.owner === WEB).map((c) => c.data.id).sort(),
  settings: settingsSections("app").some((s) => s.id === "web"),
  search: !!seam("org.key.web.search"),
  reader: !!seam("org.key.web.reader"),
  browserBar: !!seam("org.key.web.browserBar"),
});
const ON = { views: ["webpage"], hosts: ["browser-bar", "web-reader-panel"], settings: true, search: true, reader: true, browserBar: true };

async function draw(element: React.ReactElement) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(element));
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
  const pill = !!host.querySelector('[data-kind="web"]');
  const text = host.textContent ?? "";
  await act(async () => root.unmount());
  host.remove();
  return { pill, text };
}

it("loads from the package through the shell's plugin index", async () => {
  const { pluginModules } = await import("../../../apps/key-office/apps/key/src/renderer/plugin-index");
  expect(Object.keys(pluginModules).some((file) => file.endsWith("plugins/org.key.web/ui/index.tsx"))).toBe(true);
  expect(surfaces()).toEqual(ON);
});

it("hides every web surface while it is off and brings them back, in place", async () => {
  const order = () => settingsSections("app").map((s) => s.id);
  const before = order();
  // Right after Privacy & network, where it was before the package.
  expect(before.slice(before.indexOf("privacy"), before.indexOf("privacy") + 3)).toEqual(["privacy", "web", "access"]);
  await kernelPlugins.setEnabled({ pluginId: WEB, enabled: false });
  expect(isPluginEnabled(WEB)).toBe(false);
  expect(surfaces()).toEqual({ views: [], hosts: [], settings: false, search: false, reader: false, browserBar: false });
  // The PDF reader's, the library's and the search's own seams are untouched.
  expect(seam("org.key.pdf.reading")).toBeDefined();
  expect(seam("org.key.library.works")).toBeDefined();
  expect(seam("org.key.search.text")).toBeDefined();
  await kernelPlugins.setEnabled({ pluginId: WEB, enabled: true });
  expect(surfaces()).toEqual(ON);
  expect(order()).toEqual(before);
});

it("keeps the search page searching the workspace without its Web pill, and asks nothing of web while off", async () => {
  const { default: SearchPage } = await import("../../org.key.search/ui/SearchPage");
  const page = () => draw(<SearchPage invoke={(async () => null) as never} workspaceId="w1" active />);
  await kernelPlugins.setEnabled({ pluginId: WEB, enabled: false });
  asked.length = 0;
  const off = await page();
  expect(off.pill).toBe(false);
  expect(off.text).toContain("Search");
  expect(asked.filter((name) => name.startsWith("web."))).toEqual([]);
  await kernelPlugins.setEnabled({ pluginId: WEB, enabled: true });
  const on = await page();
  expect(on.pill).toBe(true);
});

it("keeps the search picker's \"Search literature databases\" (literature's) while web is off", async () => {
  const { SearchPicker } = await import("../../org.key.search/ui/search-picker/SearchPicker");
  const picker = () => draw(<SearchPicker mode="search" invoke={(async () => []) as never} workspaceId="w1" placeholder="Search" start={{ kinds: [], filters: [] }} onClose={() => {}} />);
  // On: it is on the picker's Online side, which the Library side does not show.
  expect((await picker()).text).not.toContain("Search literature databases");
  await kernelPlugins.setEnabled({ pluginId: WEB, enabled: false });
  const off = await picker();
  expect(off.text).not.toContain("Online");
  expect(off.text).toContain("Search literature databases");
  // Literature off as well: nothing of database search is drawn.
  await kernelPlugins.setEnabled({ pluginId: "org.key.literature", enabled: false });
  expect((await picker()).text).not.toContain("Search literature databases");
  await kernelPlugins.setEnabled({ pluginId: "org.key.literature", enabled: true });
  await kernelPlugins.setEnabled({ pluginId: WEB, enabled: true });
});

it("withdraws main's web actions while it is off and runs them again after", async () => {
  const { MainPlugins } = await import("../../../apps/key-office/apps/key/src/main/app-plugins");
  const { default: web } = await import("../main/plugin");
  const invoke = vi.fn(async (_workspaceId: string, command: string) => (command === "web_providers" ? [{ id: "openalex" }] : null));
  const plugins = new MainPlugins([web]);
  await plugins.activate(() => ({ invoke }) as never);
  expect(await plugins.runAction("web.providers", { workspaceId: "w1" })).toEqual([{ id: "openalex" }]);
  await plugins.runAction("web.merge", { workspaceId: "w1", lists: [] });
  expect(invoke).toHaveBeenLastCalledWith("w1", "web_merge", {}, { binary: new TextEncoder().encode(JSON.stringify({ lists: [] })) });
  await plugins.stateChanged({ id: WEB, state: "disabled" });
  await expect(plugins.runAction("web.providers", { workspaceId: "w1" })).rejects.toMatchObject({ failure: { code: "target_unavailable" } });
  await plugins.stateChanged({ id: WEB, state: "enabled" });
  expect(await plugins.runAction("web.providers", { workspaceId: "w1" })).toEqual([{ id: "openalex" }]);
  await plugins.stop();
});

it("provides saved web pages over the app's browser, runs the reader's page actions with them and withdraws them while off", async () => {
  const { MainPlugins } = await import("../../../apps/key-office/apps/key/src/main/app-plugins");
  const { default: web } = await import("../main/plugin");
  const { WEB_APP_SEAM, WEB_PAGES_SEAM } = await import("../main/api");
  const invoke = vi.fn(async () => null);
  const app = { invoke: vi.fn(async () => null), page: () => undefined, changed: vi.fn(), load: vi.fn() };
  const plugins = new MainPlugins([web]);
  plugins.provideHost(WEB_APP_SEAM, app);
  await plugins.activate(() => ({ invoke }) as never);
  const pages = plugins.service<{ handles(command: string): boolean }>(WEB_PAGES_SEAM);
  expect(["saved_page_save", "saved_page_find", "saved_page_html", "saved_page_fetch"].every((c) => pages?.handles(c))).toBe(true);
  // The reader's HTML is read by main's saved pages, not asked of the host.
  await expect(plugins.runAction("web.page.html", { workspaceId: "w1", id: "s1" })).rejects.toThrow("This source has no saved page");
  expect(app.invoke).toHaveBeenCalledWith("store_source", { id: "s1" }, "w1");
  expect(invoke).not.toHaveBeenCalled();
  await plugins.stateChanged({ id: WEB, state: "disabled" });
  expect(plugins.service(WEB_PAGES_SEAM)).toBeUndefined();
  await plugins.stateChanged({ id: WEB, state: "enabled" });
  expect(plugins.service(WEB_PAGES_SEAM)).toBeDefined();
  await plugins.stop();
});
