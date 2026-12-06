// @vitest-environment jsdom
// Turning org.key.databases off and on (docs/architecture/plugin-packages.md §31), in the
// renderer: its record and All items views, the palette's New database, the activity bar's
// Databases and the `org.key.databases.page` seam go at once, a page or database tab shows
// "Databases is turned off" with "Turn on Databases", the systematic review (which keeps its
// records in databases) goes off with it, and the library's properties and formula columns keep
// working (the library's own seams). Turning it on brings all of it back without a reload. The
// kernel's and the host's halves are tested in crates/key-databases/tests/lifecycle.rs and
// tests/host.rs.
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { isPluginEnabled, kernelPlugins, resetPluginsForTest } from "../../../apps/key-office/apps/key/src/renderer/contributions/lifecycle";
import { seam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import { ContributedView, offViewFor, views, type ViewContext } from "../../../apps/key-office/apps/key/src/renderer/contributions/views";
import { activityItems } from "../../../apps/key-office/apps/key/src/renderer/contributions/activity";
import { menus } from "../../../apps/key-office/apps/key/src/renderer/contributions/menus";
import type { DatabasePages } from "../ui/api";

// The pages themselves need a host; here they are stand-ins that say they were drawn.
vi.mock("../ui/RecordPage", () => ({ RecordPage: () => <div data-record="on" />, RecordsPage: () => <div data-records="on" /> }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
(globalThis as { key?: object }).key = {
  on: () => () => {},
  actionWindowId: () => 1,
  action: vi.fn(async () => ({ ok: true, result: null })),
};
beforeAll(async () => {
  // As the shell does: every plugin's renderer half, the packages' with them.
  await import("../../../apps/key-office/apps/key/src/renderer/plugin-index");
}, 120_000);
afterEach(resetPluginsForTest);

const DATABASES = "org.key.databases";
const pages = () => seam<DatabasePages>("org.key.databases.page");
const own = (point: { all(): readonly { owner: string }[] }) => point.all().filter((c) => c.owner === DATABASES).length;
const page = { section: "record", record: { id: "p1", kind: "page", title: "Plan", properties: {} } };
const cx = (spec: Record<string, unknown>): ViewContext => ({
  invoke: (async () => null) as never, workspaceId: "w1", viewId: "v1", spec, visible: true, active: true, suspended: false, workspaces: [], refreshKey: 0, task: () => {}, onSave: () => {},
});

async function draw(node: React.ReactElement) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(node));
  return { host, done: async () => (await act(async () => root.unmount()), host.remove()) };
}

it("loads from the package through the shell's plugin index", async () => {
  const { pluginModules } = await import("../../../apps/key-office/apps/key/src/renderer/plugin-index");
  expect(Object.keys(pluginModules).some((file) => file.endsWith("plugins/org.key.databases/ui/index.tsx"))).toBe(true);
  expect(Object.keys(pluginModules).some((file) => file.endsWith("renderer/plugins/databases.tsx"))).toBe(false);
  expect(pages()).toMatchObject({ UserDatabasePage: expect.any(Function) });
  expect(views.all().filter((v) => v.owner === DATABASES).map((v) => v.data.id).sort()).toEqual(["record", "records", "tasks"]);
  expect(activityItems.all().some((c) => c.owner === DATABASES && c.data.id === "databases")).toBe(true);
  expect(menus.all().some((c) => c.owner === DATABASES && c.data.action === "database.new")).toBe(true);
});

it("takes its views, menu, activity item and seam away while off, the review with them, and brings them back", async () => {
  const properties = seam("org.key.library.properties");
  const formula = seam("org.key.library.formula");
  expect(properties).toBeDefined();
  expect(formula).toBeDefined();
  const before = { views: own(views), activity: own(activityItems), menus: own(menus) };

  const result = await kernelPlugins.setEnabled({ pluginId: DATABASES, enabled: false });
  expect(result).toEqual({ pluginId: DATABASES, enabled: false, alsoChanged: ["org.key.review"] });
  expect(isPluginEnabled(DATABASES)).toBe(false);
  expect(isPluginEnabled("org.key.review")).toBe(false);
  expect(pages()).toBeUndefined();
  expect(own(views)).toBe(0);
  expect(own(activityItems)).toBe(0);
  expect(own(menus)).toBe(0);
  // The library's properties and formula values are not databases': they stay.
  expect(seam("org.key.library.properties")).toBe(properties);
  expect(seam("org.key.library.formula")).toBe(formula);
  // Settings › Plugins still lists what it would add.
  expect(views.registered().some((c) => c.owner === DATABASES)).toBe(true);

  // Turning the review on turns on what it needs.
  expect(await kernelPlugins.setEnabled({ pluginId: "org.key.review", enabled: true })).toEqual({ pluginId: "org.key.review", enabled: true, alsoChanged: [DATABASES] });
  expect(pages()).toBeDefined();
  expect({ views: own(views), activity: own(activityItems), menus: own(menus) }).toEqual(before);
});

for (const [section, spec, drawn] of [
  ["record", page, "[data-record]"],
  ["records", { section: "records" }, "[data-records]"],
] as const) {
  it(`draws a ${section} tab as turned off while Databases is off, and turning it on brings the page back`, async () => {
    const { host, done } = await draw(<ContributedView section={section} cx={cx(spec)} />);
    expect(host.querySelector(drawn)).not.toBeNull();

    await act(async () => void (await kernelPlugins.setEnabled({ pluginId: DATABASES, enabled: false })));
    expect(offViewFor(section, spec)?.owner).toBe(DATABASES);
    expect(host.querySelector(drawn)).toBeNull();
    expect(host.querySelector(`[data-plugin-off="${DATABASES}"] h2`)?.textContent).toBe("Databases is turned off");
    const button = [...host.querySelectorAll("button")].find((b) => b.textContent === "Turn on Databases");
    expect(button).toBeDefined();

    await act(async () => button!.click());
    await vi.waitFor(() => expect(isPluginEnabled(DATABASES)).toBe(true));
    await act(async () => {});
    expect(host.querySelector("[data-plugin-off]")).toBeNull();
    expect(host.querySelector(drawn)).not.toBeNull();
    await done();
  });
}

it("leaves a source's page to the library while off (a source record is not databases')", async () => {
  const source = { section: "record", record: { id: "s1", kind: "source", title: "Paper", properties: { sourceType: "article" } } };
  await kernelPlugins.setEnabled({ pluginId: DATABASES, enabled: false });
  expect(offViewFor("record", source)).toBeUndefined();
});
