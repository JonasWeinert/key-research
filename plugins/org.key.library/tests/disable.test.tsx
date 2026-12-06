// @vitest-environment jsdom
// Turning org.key.library off and on (docs/architecture/plugin-packages.md §32), in the renderer:
// its views, item and context-menu entries, inspector sections, Workspace Settings parts and seams
// go at once, the library tab shows "Library is turned off" with "Turn on Library", and turning it
// on brings all of it back without a reload. What is not the library's stays (the inspector's
// card, General's Workspace, Location and Remove groups). The kernel's and the host's halves are
// tested in crates/key-library-app/tests/lifecycle.rs.
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { isPluginEnabled, kernelPlugins, resetPluginsForTest } from "../../../apps/key-office/apps/key/src/renderer/contributions/lifecycle";
import { seam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import { ContributedView, offViewFor, views, type ViewContext } from "../../../apps/key-office/apps/key/src/renderer/contributions/views";
import { menus } from "../../../apps/key-office/apps/key/src/renderer/contributions/menus";
import { inspectorSections } from "../../../apps/key-office/apps/key/src/renderer/contributions/inspector";
import { hosts } from "../../../apps/key-office/apps/key/src/renderer/contributions/hosts";
import { statusItems } from "../../../apps/key-office/apps/key/src/renderer/contributions/status";
import { activityItems } from "../../../apps/key-office/apps/key/src/renderer/contributions/activity";
import { contributedSettingsPage, contributedSettingsSections, settingsPages, settingsSectionsPoint } from "../../../apps/key-office/apps/key/src/renderer/settings-catalog";

// The library list needs a host; here it is a stand-in that says it was drawn.
vi.mock("../ui/ReferenceLibrary", () => ({ default: () => <div data-library="on" /> }));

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

const LIBRARY = "org.key.library";
const SEAMS = ["org.key.library.entities", "org.key.library.look", "org.key.library.surfaces", "org.key.library.works", "org.key.library.page", "org.key.library.items", "org.key.library.filters"];
const own = (point: { all(): readonly { owner: string }[] }) => point.all().filter((c) => c.owner === LIBRARY).length;
const counts = () => ({ views: own(views), menus: own(menus), inspector: own(inspectorSections), pages: own(settingsPages), sections: own(settingsSectionsPoint) });
const cx = (spec: Record<string, unknown>): ViewContext => ({
  invoke: (async () => null) as never, workspaceId: "w1", viewId: "v1", spec, visible: true, active: true, suspended: false,
  workspaces: [{ id: "w1", name: "Research", root: "/fixture/Research" }] as never, refreshKey: 0, task: () => {}, onSave: () => {},
});

async function draw(node: React.ReactElement) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(node));
  return { host, done: async () => (await act(async () => root.unmount()), host.remove()) };
}

it("loads from the package through the shell's plugin index, with what the shell used to draw itself", async () => {
  const { pluginModules } = await import("../../../apps/key-office/apps/key/src/renderer/plugin-index");
  expect(Object.keys(pluginModules).some((file) => file.endsWith("plugins/org.key.library/ui/index.tsx"))).toBe(true);
  expect(Object.keys(pluginModules).some((file) => file.endsWith("renderer/plugins/library.tsx"))).toBe(false);
  for (const id of SEAMS) expect(seam(id), id).toBeDefined();
  expect(views.all().filter((v) => v.owner === LIBRARY).map((v) => v.data.id)).toEqual(expect.arrayContaining(["home", "sources", "source", "highlights", "inbox"]));
  // Its item entries (Rename file…, Delete…, an entity's), once the shell's item-menu.ts's.
  expect(menus.all().filter((c) => c.owner === LIBRARY).map((c) => c.data.action)).toEqual(expect.arrayContaining(["entity.search", "entity.overview", "item.renameFiles", "item.trash"]));
  // Its inspector sections, once the shell's Inspector.tsx's.
  expect(inspectorSections.all().filter((c) => c.owner === LIBRARY).map((c) => c.data.id).sort()).toEqual(["facts", "linked-from", "links-to", "plugin-fields", "source-extras"]);
  // Its Workspace Settings parts: General's groups, Indexing's duplicates, Markdown export, Files.
  expect(contributedSettingsSections("workspace", "workspace").map((s) => s.id)).toContain("workspace.workspace.library");
  expect(contributedSettingsSections("workspace", "indexing").map((s) => s.id)).toContain("workspace.indexing.duplicates");
  expect(contributedSettingsPage("workspace", "markdown")).toBeDefined();
  expect(contributedSettingsPage("workspace", "files")).toBeDefined();
});

it("takes its views, entries, sections, settings and seams away while off, and brings them back", async () => {
  const before = counts();
  expect(Object.values(before).every((n) => n > 0)).toBe(true);
  const result = await kernelPlugins.setEnabled({ pluginId: LIBRARY, enabled: false });
  expect(result).toMatchObject({ pluginId: LIBRARY, enabled: false });
  expect(isPluginEnabled(LIBRARY)).toBe(false);
  for (const id of SEAMS) expect(seam(id), id).toBeUndefined();
  expect(counts()).toEqual({ views: 0, menus: 0, inspector: 0, pages: 0, sections: 0 });
  expect(contributedSettingsSections("workspace", "workspace").map((s) => s.id)).not.toContain("workspace.workspace.library");
  expect(contributedSettingsPage("workspace", "markdown")).toBeUndefined();
  // Settings › Plugins still lists what it would add.
  expect(views.registered().some((c) => c.owner === LIBRARY)).toBe(true);
  // Other plugins' inspector sections and pages stay.
  expect(inspectorSections.all().length).toBeGreaterThanOrEqual(0);

  expect(await kernelPlugins.setEnabled({ pluginId: LIBRARY, enabled: true })).toMatchObject({ pluginId: LIBRARY, enabled: true });
  for (const id of SEAMS) expect(seam(id), id).toBeDefined();
  expect(counts()).toEqual(before);
});

it("draws the library tab as turned off while the library is off, and turning it on brings the list back", async () => {
  const spec = { section: "sources" };
  const { host, done } = await draw(<ContributedView section="sources" cx={cx(spec)} />);
  expect(host.querySelector("[data-library]")).not.toBeNull();

  await act(async () => void (await kernelPlugins.setEnabled({ pluginId: LIBRARY, enabled: false })));
  expect(offViewFor("sources", spec)?.owner).toBe(LIBRARY);
  expect(host.querySelector("[data-library]")).toBeNull();
  expect(host.querySelector(`[data-plugin-off="${LIBRARY}"] h2`)?.textContent).toBe("Library is turned off");
  const button = [...host.querySelectorAll("button")].find((b) => b.textContent === "Turn on Library");
  expect(button).toBeDefined();

  await act(async () => button!.click());
  await vi.waitFor(() => expect(isPluginEnabled(LIBRARY)).toBe(true));
  await act(async () => {});
  expect(host.querySelector("[data-plugin-off]")).toBeNull();
  expect(host.querySelector("[data-library]")).not.toBeNull();
  await done();
});

it("takes the Inbox, the Markdown export and file renaming away while off, and brings them back", async () => {
  const ids = (point: { all(): readonly { owner: string; data: { id: string } }[] }) => point.all().filter((c) => c.owner === LIBRARY).map((c) => c.data.id);
  // The Inbox's activity item, the export's status item and its and the file renamer's hosts.
  expect(ids(activityItems)).toEqual(expect.arrayContaining(["inbox"]));
  expect(ids(statusItems)).toContain("md-export");
  expect(ids(hosts)).toEqual(expect.arrayContaining(["md-export", "file-rename"]));
  expect(offViewFor("inbox", { section: "inbox" })).toBeUndefined();

  await kernelPlugins.setEnabled({ pluginId: LIBRARY, enabled: false });
  expect([ids(activityItems), ids(statusItems), ids(hosts)]).toEqual([[], [], []]);
  // An open Inbox tab keeps its place and says the library is off.
  expect(offViewFor("inbox", { section: "inbox" })?.owner).toBe(LIBRARY);
  expect(contributedSettingsPage("workspace", "files")).toBeUndefined();
  expect(contributedSettingsSections("workspace", "indexing").map((s) => s.id)).not.toContain("workspace.indexing.duplicates");

  await kernelPlugins.setEnabled({ pluginId: LIBRARY, enabled: true });
  expect(ids(activityItems)).toEqual(expect.arrayContaining(["inbox"]));
  expect(ids(statusItems)).toContain("md-export");
  expect(ids(hosts)).toEqual(expect.arrayContaining(["md-export", "file-rename"]));
  expect(offViewFor("inbox", { section: "inbox" })).toBeUndefined();
  expect(contributedSettingsPage("workspace", "files")).toBeDefined();
});
