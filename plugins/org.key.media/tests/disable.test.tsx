// @vitest-environment jsdom
// Turning org.key.media off and on (docs/architecture/plugin-packages.md, "Disabling"), in the
// renderer: the `org.key.media.sources` seam goes at once, so an image's or video's source page
// shows the source plainly with "Open with Media" (which turns Media back on), the library's
// add-by-address sheet speaks of web pages only (it still adds them), and a link to a time or
// region opens the plain source without asking Media; the rest keeps working (the library's own seams), and turning it on
// brings all of it back without a reload. The kernel's and the host's halves are tested in
// crates/key-media/tests/lifecycle.rs.
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { isPluginEnabled, kernelPlugins, resetPluginsForTest } from "../../../apps/key-office/apps/key/src/renderer/contributions/lifecycle";
import { seam, useSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import type { MediaSources } from "../ui/api";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const asked: string[] = [];
const tabs: [string, unknown][] = [];
(globalThis as { key?: object }).key = {
  on: () => () => {},
  actionWindowId: () => 1,
  action: vi.fn(async (name: string, params: unknown) => {
    asked.push(name);
    if (name === "ui.tab.open") tabs.push([name, params]);
    if (name === "library.media.parseAnchor") return { ok: true, result: { kind: "time", start: 12 } };
    return { ok: true, result: null };
  }),
};
beforeAll(async () => {
  // As the shell does: every plugin's renderer half, the packages' with them.
  await import("../../../apps/key-office/apps/key/src/renderer/plugin-index");
});
afterEach(resetPluginsForTest);

const MEDIA = "org.key.media";
const sources = () => seam<MediaSources>("org.key.media.sources");

it("loads from the package through the shell's plugin index", async () => {
  const { pluginModules } = await import("../../../apps/key-office/apps/key/src/renderer/plugin-index");
  expect(Object.keys(pluginModules).some((file) => file.endsWith("plugins/org.key.media/ui/index.tsx"))).toBe(true);
  expect(sources()).toMatchObject({ Reader: expect.any(Function), address: { label: "Add web or media…" } });
});

it("hides the seam while it is off, leaves the library's, and brings it back", async () => {
  const library = seam("org.key.library.items");
  await kernelPlugins.setEnabled({ pluginId: MEDIA, enabled: false });
  expect(isPluginEnabled(MEDIA)).toBe(false);
  expect(sources()).toBeUndefined();
  expect(seam("org.key.library.items")).toBe(library);
  await kernelPlugins.setEnabled({ pluginId: MEDIA, enabled: true });
  expect(sources()).toBeDefined();
});

it("draws a consumer's media parts only while Media is on", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  // As the source page and the library toolbar draw them.
  function Consumer() {
    const media = useSeam<MediaSources>("org.key.media.sources");
    return media ? <span data-media="on" /> : <span data-media="off">Open with Media</span>;
  }
  await act(async () => root.render(<Consumer />));
  expect(host.querySelector("[data-media]")?.getAttribute("data-media")).toBe("on");
  await act(async () => { await kernelPlugins.setEnabled({ pluginId: MEDIA, enabled: false }); });
  expect(host.textContent).toBe("Open with Media");
  await act(async () => { await kernelPlugins.setEnabled({ pluginId: MEDIA, enabled: true }); });
  expect(host.querySelector("[data-media]")?.getAttribute("data-media")).toBe("on");
  await act(async () => root.unmount());
  host.remove();
});

it("opens a media link as a plain source while off, and at its time when on", async () => {
  const { openItemAt } = await import("../../../apps/key-office/apps/key/src/renderer/item-actions");
  const open = (item: { kind: "source"; id: string; anchor: string }) => openItemAt(item as never, "tab", "Talk", "w1", (async () => null) as never);
  await kernelPlugins.setEnabled({ pluginId: MEDIA, enabled: false });
  asked.length = 0;
  tabs.length = 0;
  await open({ kind: "source", id: "v1", anchor: "t=12" });
  expect(asked).not.toContain("library.media.parseAnchor");
  expect(tabs).toEqual([["ui.tab.open", expect.objectContaining({ workspaceId: "w1" })]]);

  await kernelPlugins.setEnabled({ pluginId: MEDIA, enabled: true });
  tabs.length = 0;
  await open({ kind: "source", id: "v1", anchor: "t=12" });
  await vi.waitFor(() => expect(asked).toContain("library.media.parseAnchor"));
  await vi.waitFor(() => expect(tabs).toEqual([["ui.tab.open", expect.objectContaining({ workspaceId: "w1" })]]));
});
