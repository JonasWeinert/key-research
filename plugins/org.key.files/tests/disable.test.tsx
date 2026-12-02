// @vitest-environment jsdom
// Turning org.key.files off and on (docs/architecture/plugin-packages.md, "Disabling"), in the
// renderer: it has a switch (a core package); its seam, file and terminal views leave at once and
// an open file or terminal tab draws "Files and terminal is turned off" with a way back; the
// sidebar's linked folders hide; what other plugins keep works (the library's file drops, source
// move, Markdown export and file names; a `[[` link to a filed document still opens it in its
// editor); and turning it on brings all of it back without a reload. The kernel's and the host's
// halves are tested in crates/key-linked-files/tests/lifecycle.rs, main's in watcher.test.ts.
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { isPluginEnabled, isSwitchable, kernelPlugins, resetPluginsForTest } from "../../../apps/key-office/apps/key/src/renderer/contributions/lifecycle";
import { pluginManifests } from "../../../apps/key-office/apps/key/src/renderer/contributions/plugin-manifests";
import { seam, useSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import { ContributedView } from "../../../apps/key-office/apps/key/src/renderer/contributions/views";
import { hosts } from "../../../apps/key-office/apps/key/src/renderer/contributions/hosts";
import { statusItems } from "../../../apps/key-office/apps/key/src/renderer/contributions/status";
import type { FilesItems } from "../ui/api";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const FILES = "org.key.files";
const document_ = { id: "f9", folderId: "docs", path: "Report.docx", name: "Report.docx", absPath: "/w/Documents/Report.docx", kind: "document", size: 10, mtime: 1, missing: false, indexed: true };
const asked: [string, Record<string, unknown>][] = [];
(globalThis as { key?: object }).key = {
  on: () => () => {},
  actionWindowId: () => 1,
  action: vi.fn(async (name: string, params: Record<string, unknown>) => {
    asked.push([name, params]);
    if (name.startsWith("library.file.") || name.startsWith("library.folder.") || name.startsWith("library.terminal.")) {
      // The kernel refuses them while the plugin is off (crates/key-linked-files/tests/lifecycle.rs).
      if (!isPluginEnabled(FILES)) throw Error("Files and terminal is turned off in Settings › Plugins");
    }
    if (name === "library.document.get") return structuredClone(document_);
    return null;
  }),
};
beforeAll(async () => {
  await import("../../../apps/key-office/apps/key/src/renderer/plugin-index");
});
afterEach(resetPluginsForTest);

const items = () => seam<FilesItems>("org.key.files.items");
const cx = (spec: Record<string, unknown>) => ({ invoke: (async () => null) as never, workspaceId: "w1", viewId: "v1", spec, visible: true, active: true, suspended: false, workspaces: [], refreshKey: 0, task: () => {}, onSave: () => {} });

it("loads from the package and has a switch in Settings › Plugins", async () => {
  const { pluginModules } = await import("../../../apps/key-office/apps/key/src/renderer/plugin-index");
  expect(Object.keys(pluginModules).some((file) => file.endsWith("plugins/org.key.files/ui/index.tsx"))).toBe(true);
  expect(isSwitchable(pluginManifests.find((m) => m.id === FILES))).toBe(true);
  expect(items()).toMatchObject({ LinkedFolders: expect.any(Function), folders: expect.any(Function), file: expect.any(Function), describe: expect.any(Function), open: expect.any(Function) });
});

it("hides its seam and views while off, keeps the library's file parts, and brings them back", async () => {
  const library = ["org.key.library.files", "org.key.library.sourceMove", "org.key.library.items"].map((name) => seam(name));
  const libraryHosts = hosts.all().filter((h) => h.owner === "org.key.library").map((h) => h.data.id);
  expect(libraryHosts).toEqual(expect.arrayContaining(["tracked-file", "md-export", "file-rename"]));
  expect(statusItems.all().some((s) => s.owner === "org.key.library" && s.data.id === "md-export")).toBe(true);

  await kernelPlugins.setEnabled({ pluginId: FILES, enabled: false });
  expect(isPluginEnabled(FILES)).toBe(false);
  expect(items()).toBeUndefined();
  expect(["org.key.library.files", "org.key.library.sourceMove", "org.key.library.items"].map((name) => seam(name))).toEqual(library);
  expect(hosts.all().filter((h) => h.owner === "org.key.library").map((h) => h.data.id)).toEqual(libraryHosts);
  expect(statusItems.all().some((s) => s.owner === "org.key.library" && s.data.id === "md-export")).toBe(true);

  await kernelPlugins.setEnabled({ pluginId: FILES, enabled: true });
  expect(items()).toBeDefined();
});

it("draws an open file or terminal tab as turned off, and its content again when on", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => { await kernelPlugins.setEnabled({ pluginId: FILES, enabled: false }); });
  await act(async () => root.render(<><ContributedView section="file" cx={cx({ fileId: "f1" })} /><ContributedView section="terminal" cx={cx({ folderId: "d1" })} /></>));
  expect([...host.querySelectorAll("[data-plugin-off]")].map((e) => e.getAttribute("data-plugin-off"))).toEqual([FILES, FILES]);
  expect(host.textContent).toContain("Files and terminal is turned off");
  expect(host.textContent).toContain("Turn on Files and terminal");
  await act(async () => { await kernelPlugins.setEnabled({ pluginId: FILES, enabled: true }); });
  expect(host.querySelector("[data-plugin-off]")).toBeNull();
  await act(async () => root.unmount());
  host.remove();
});

it("lists its Help topics, with their explanations, only while it is on", async () => {
  const { helpTopics } = await import("../../../apps/key-office/apps/key/src/renderer/contributions/help");
  const { helpEntry } = await import("../../../apps/key-office/apps/key/src/renderer/help-content");
  const ours = () => helpTopics.all().filter((t) => t.owner === FILES).map((t) => t.data.id);
  expect(ours()).toEqual(["linked-folders", "terminal"]);
  expect(helpEntry("files.linked")).toMatchObject({ title: "Linked folders" });
  expect(helpEntry("files.terminal")).toMatchObject({ title: "The terminal" });
  await kernelPlugins.setEnabled({ pluginId: FILES, enabled: false });
  expect(ours()).toEqual([]);
  await kernelPlugins.setEnabled({ pluginId: FILES, enabled: true });
  expect(ours()).toEqual(["linked-folders", "terminal"]);
});

it("draws the sidebar's linked folders only while Files is on", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  function Sidebar() {
    const files = useSeam<FilesItems>("org.key.files.items");
    return files ? <span data-linked="on" /> : <span data-linked="off" />;
  }
  await act(async () => root.render(<Sidebar />));
  expect(host.querySelector("[data-linked]")?.getAttribute("data-linked")).toBe("on");
  await act(async () => { await kernelPlugins.setEnabled({ pluginId: FILES, enabled: false }); });
  expect(host.querySelector("[data-linked]")?.getAttribute("data-linked")).toBe("off");
  await act(async () => { await kernelPlugins.setEnabled({ pluginId: FILES, enabled: true }); });
  expect(host.querySelector("[data-linked]")?.getAttribute("data-linked")).toBe("on");
  await act(async () => root.unmount());
  host.remove();
});

it("still describes and opens a filed document while off, through the library", async () => {
  const { describeItem, forgetItems } = await import("../../../apps/key-office/apps/key/src/renderer/item-actions");
  await kernelPlugins.setEnabled({ pluginId: FILES, enabled: false });
  forgetItems();
  asked.length = 0;
  const info = await describeItem((async () => null) as never, "w1", { kind: "file", id: "f9" } as never);
  expect(info).toMatchObject({ title: "Report.docx", kindLabel: "Document", exists: true });
  expect(asked.map(([name]) => name)).toEqual(["library.document.get"]);
});
