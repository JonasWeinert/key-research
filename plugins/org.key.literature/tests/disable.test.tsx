// @vitest-environment jsdom
// Turning org.key.literature off and on (docs/architecture/plugin-packages.md, "Disabling"), in
// the renderer: every database search surface goes at once (the Database search tab and its
// palette row, the "Databases" pill and the search picker's button, the connectors' group in
// Settings › Accounts & API keys, the query builder a review's searches use), what is left keeps working
// (Settings › Accounts & API keys still lists the service keys; a review keeps its searches and says that
// database search is off), and turning it on brings all of it back without a reload. The
// kernel's and the host's halves are tested in crates/key-connectors/tests/lifecycle.rs.
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { isPluginEnabled, kernelPlugins, resetPluginsForTest } from "../../../apps/key-office/apps/key/src/renderer/contributions/lifecycle";
import { menus } from "../../../apps/key-office/apps/key/src/renderer/contributions/menus";
import { seam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import { views } from "../../../apps/key-office/apps/key/src/renderer/contributions/views";
import type { LiteratureEntry, LiteratureSearch, LiteratureSettings } from "../ui/api";

// Settings' window draws its frame in place (as contributions/settings-behaviour.test.tsx does).
vi.mock("../../../apps/key-office/apps/key/src/renderer/GlobalDrawer", async (original) => ({ ...(await original<object>()), GlobalDrawer: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("electron", () => ({ app: { getPath: () => "/tmp" }, net: { isOnline: () => true }, powerMonitor: { isOnBatteryPower: () => false, on: vi.fn(), off: vi.fn() } }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
Element.prototype.scrollIntoView ??= function () {};
const asked: string[] = [];
(globalThis as { key?: object }).key = {
  on: () => () => {},
  action: async (name: string) => {
    asked.push(name);
    if (name === "literature.connector.status") return { sequence: 0, origin: "baseline", updatesConfigured: false, connectors: 26 };
    return null;
  },
};
beforeAll(async () => {
  // As the shell does: every plugin's renderer half, the packages' with them.
  await import("../../../apps/key-office/apps/key/src/renderer/plugin-index");
});
afterEach(resetPluginsForTest);

const LITERATURE = "org.key.literature";
const owned = (point: { all(): readonly { owner: string; data: object }[] }) => point.all().filter((c) => c.owner === LITERATURE).map((c) => ("id" in c.data ? c.data.id : (c.data as { action: string }).action) as string);
const surfaces = () => ({
  views: owned(views),
  menus: owned(menus),
  entry: !!seam<LiteratureEntry>("org.key.literature.entry"),
  settings: !!seam<LiteratureSettings>("org.key.literature.settings"),
  search: !!seam<LiteratureSearch>("org.key.literature.search"),
});
const ON = { views: ["databases"], menus: ["databases"], entry: true, settings: true, search: true };

async function draw(element: React.ReactElement) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(element));
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
  // Settings draws into a portal; read the whole page.
  const text = document.body.textContent ?? "";
  await act(async () => root.unmount());
  host.remove();
  return text;
}

it("loads from the package through the shell's plugin index", async () => {
  const { pluginModules } = await import("../../../apps/key-office/apps/key/src/renderer/plugin-index");
  expect(Object.keys(pluginModules).some((file) => file.endsWith("plugins/org.key.literature/ui/index.tsx"))).toBe(true);
  expect(surfaces()).toEqual(ON);
});

it("hides every database search surface while it is off and brings them back", async () => {
  await kernelPlugins.setEnabled({ pluginId: LITERATURE, enabled: false });
  expect(isPluginEnabled(LITERATURE)).toBe(false);
  expect(surfaces()).toEqual({ views: [], menus: [], entry: false, settings: false, search: false });
  // Review's own seam (Send to review) is untouched.
  expect(seam("org.key.review.send")).toBeDefined();
  await kernelPlugins.setEnabled({ pluginId: LITERATURE, enabled: true });
  expect(surfaces()).toEqual(ON);
});

it("leaves Settings › Accounts & API keys working without the connectors' group, and asks nothing of it", async () => {
  const { default: Settings } = await import("../../../apps/key-office/apps/key/src/renderer/Settings");
  const settings = () =>
    draw(
      <>
      <Settings section="services" onSection={() => {}} invoke={(async (command: string) => (command === "services_list" ? { storage: { backend: "keychain", reason: "", locked: false }, services: [] } : null)) as never}
        workspaceId="w1" workspaces={[{ id: "w1", name: "Research", root: "/r" }] as never} settings={{} as never} info={{} as never}
        onSettings={() => {}} onClose={() => {}} onShowWelcome={() => {}} onOpenLibrary={() => {}} onWorkspacesChanged={() => {}} />
      </>,
    );
  await kernelPlugins.setEnabled({ pluginId: LITERATURE, enabled: false });
  asked.length = 0;
  const off = await settings();
  expect(off).toContain("Keychain");
  expect(off).not.toContain("Database connectors");
  expect(asked).not.toContain("literature.connector.status");

  await kernelPlugins.setEnabled({ pluginId: LITERATURE, enabled: true });
  asked.length = 0;
  const on = await settings();
  expect(on).toContain("Database connectors");
  expect(asked).toContain("literature.connector.status");
});

it("explains a review's Searches tab while database search is off, offers to turn it on, and draws the searches again after", async () => {
  const { Searches } = await import("../../org.key.review/ui/review-search");
  type Props = React.ComponentProps<typeof Searches>;
  const props = { invoke: async () => null, workspaceId: "w1", summary: { searches: [{ id: "s1", name: "Sleep", query: { expr: { type: "group", id: "g", op: "and", items: [] }, filters: {} }, connectors: ["pubmed"], overrides: {} }], protocol: { question: {} } } } as unknown as Props;
  await kernelPlugins.setEnabled({ pluginId: LITERATURE, enabled: false });
  const off = await draw(<Searches {...props} />);
  expect(off).toContain("Literature search, which is turned off");
  expect(off).toContain("Turn on literature search");
  expect(off).not.toContain("Sleep");
  await kernelPlugins.setEnabled({ pluginId: LITERATURE, enabled: true });
  const on = await draw(<Searches {...props} />);
  expect(on).toContain("Sleep");
  expect(on).toContain("New search");
});

const keys = vi.hoisted(() => ({ listeners: new Set<() => void>() }));
vi.mock("../../../apps/key-office/apps/key/src/main/services/setup", () => ({
  hostKeys: () => ({ keys: { ncbi: "k" }, mailto: "" }),
  onHostKeysChanged: (listener: () => void) => (keys.listeners.add(listener), () => void keys.listeners.delete(listener)),
}));

it("tells hosts database search's options itself: in their prelude, again when turned back on and when the keys change", async () => {
  const { MainPlugins } = await import("../../../apps/key-office/apps/key/src/main/app-plugins");
  const { default: literature } = await import("../main/plugin");
  const options = { keys: { ncbi: "k" }, mailto: "", connectorsDir: "/tmp/connectors" };
  const broadcast = vi.fn(async () => undefined);
  const plugins = new MainPlugins([literature]);
  await plugins.activate(() => ({ broadcast }) as never);
  expect(broadcast).toHaveBeenCalledWith("db_options", options);
  expect(plugins.preludeRequests()).toEqual([{ command: "db_options", args: options }]);
  broadcast.mockClear();
  for (const listener of keys.listeners) listener();
  expect(broadcast).toHaveBeenCalledWith("db_options", options);
  await plugins.stateChanged({ id: LITERATURE, state: "disabled" });
  expect(plugins.running).toBe(false);
  expect(plugins.preludeRequests()).toEqual([]);
  expect(keys.listeners.size).toBe(0);
  broadcast.mockClear();
  await plugins.stateChanged({ id: LITERATURE, state: "enabled" });
  expect(broadcast).toHaveBeenCalledTimes(1);
  await plugins.stop();
});
