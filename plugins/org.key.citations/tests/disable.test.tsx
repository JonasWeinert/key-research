// @vitest-environment jsdom
// Turning org.key.citations off and on (docs/architecture/plugin-packages.md, "Disabling"), in the
// renderer and main: Settings › Citations, the style and key sections of Workspace Settings ›
// Citations & export, the import and export sheets, the citation-link host, the item menu's Copy
// reference and Copy in-text citation and every seam the shell, the library, notes, documents,
// the search picker and web results cite through go at once; the shell's copy commands say it is
// off; main's prelude goes. BibTeX files' automatic exports stay on their page. Turning it on
// brings all of it back without a reload. The kernel's and host's half is
// crates/key-citations/tests/lifecycle.rs and tests/host.rs.
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { isPluginEnabled, kernelPlugins, resetPluginsForTest } from "../../../apps/key-office/apps/key/src/renderer/contributions/lifecycle";
import { seam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import { hosts } from "../../../apps/key-office/apps/key/src/renderer/contributions/hosts";
import { menus } from "../../../apps/key-office/apps/key/src/renderer/contributions/menus";
import { contributedSettingsSections, settingsSections } from "../../../apps/key-office/apps/key/src/renderer/settings-catalog";
import { CITATIONS_OFF, citationsCopy, citationsExport, citationsFinder, requireCitations } from "../../../apps/key-office/apps/key/src/renderer/contributions/citations";

vi.mock("electron", () => ({ app: { getPath: () => "/tmp", on: vi.fn(), off: vi.fn() } }));
const asked: string[] = [];
(globalThis as { key?: object }).key = { on: () => () => {}, action: async (name: string) => void asked.push(name) };
beforeAll(async () => {
  // As the shell does: every plugin's renderer half, the packages' with them.
  await import("../../../apps/key-office/apps/key/src/renderer/plugin-index");
});
afterEach(resetPluginsForTest);

const ID = "org.key.citations";
const surfaces = () => ({
  hosts: hosts.all().filter((c) => c.owner === ID).map((c) => c.data.id).sort(),
  settings: settingsSections("app").some((s) => s.id === "citations"),
  // The workspace's page has only this plugin's sections: it goes with them.
  workspacePage: settingsSections("workspace").some((s) => s.id === "citations"),
  sections: contributedSettingsSections("workspace", "citations").map((s) => s.id),
  menus: menus.all().filter((c) => c.owner === ID).map((c) => c.data.action).sort(),
  seams: ["copy", "export", "works", "finder", "keys"].filter((s) => !!seam(`org.key.citations.${s}`)),
  shell: [!!citationsCopy(), !!citationsExport(), !!citationsFinder()],
});
const ON = {
  hosts: ["biblio-sheets", "citation-links"],
  settings: true,
  workspacePage: true,
  sections: ["workspace.citations.style", "workspace.citations.keys"],
  menus: ["copy-citation", "copy-in-text"],
  seams: ["copy", "export", "works", "finder", "keys"],
  shell: [true, true, true],
};

it("loads from the plugin index with every surface", async () => {
  const { pluginModules } = await import("../../../apps/key-office/apps/key/src/renderer/plugin-index");
  expect(Object.keys(pluginModules).some((file) => file.endsWith("plugins/org.key.citations/ui/index.tsx"))).toBe(true);
  expect(surfaces()).toEqual(ON);
});

it("turned off, takes every surface and seam away and the shell's copy commands say so; on again, restores them", async () => {
  await kernelPlugins.setEnabled({ pluginId: ID, enabled: false });
  expect(isPluginEnabled(ID)).toBe(false);
  expect(surfaces()).toEqual({
    hosts: [],
    settings: false,
    workspacePage: false,
    sections: [],
    menus: [],
    seams: [],
    shell: [false, false, false],
  });
  const { copyCitation, copyInTextCitation, copyItemLink } = await import("../../../apps/key-office/apps/key/src/renderer/item-actions");
  // The copy commands answer that Citations is off (a toast) without asking any host.
  asked.length = 0;
  await copyCitation((async () => null) as never, "w", [{ kind: "source", id: "s" }]);
  await copyInTextCitation((async () => null) as never, "w", [{ kind: "source", id: "s" }]);
  expect(asked).toEqual([]);
  expect(() => requireCitations()).toThrow(CITATIONS_OFF);
  // A link still copies: Key's own address instead of a public citation link.
  const written: string[] = [];
  Object.assign(navigator, { clipboard: { writeText: async (text: string) => void written.push(text), write: async () => { throw new Error("plain"); } } });
  await copyItemLink([{ item: { kind: "source", id: "s1" }, title: "A source" }]);
  expect(written[0]).toBe("key://source/s1");

  await kernelPlugins.setEnabled({ pluginId: ID, enabled: true });
  expect(surfaces()).toEqual(ON);
});

it("leaves the workspace's Export page, where BibTeX files' automatic exports are", async () => {
  await kernelPlugins.setEnabled({ pluginId: ID, enabled: false });
  expect(settingsSections("workspace").some((s) => s.id === "export")).toBe(true);
  expect(contributedSettingsSections("workspace", "export").map((s) => s.id)).toContain("workspace.export.autoexport");
  await kernelPlugins.setEnabled({ pluginId: "org.key.bibtex", enabled: false });
  expect(contributedSettingsSections("workspace", "export").map((s) => s.id)).not.toContain("workspace.export.autoexport");
});

it("main's half starts each host's citations instance and stops with the plugin", async () => {
  const { default: plugin } = await import("../main/plugin");
  const preludes: (() => { command: string })[] = [];
  const broadcast = vi.fn(async () => {});
  const off = vi.fn();
  const handle = await plugin.activate({ hostPrelude: (request: () => { command: string }) => (preludes.push(request), off), broadcast } as never);
  expect(preludes.map((p) => p().command)).toEqual(["store_citation_key_pattern"]);
  expect(broadcast).toHaveBeenCalledWith("store_citation_key_pattern", {});
  await handle.stop();
  expect(off).toHaveBeenCalled();
});
