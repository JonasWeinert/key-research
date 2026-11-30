// @vitest-environment jsdom
// Turning org.key.canvas off and on (docs/architecture/plugin-packages.md, "Disabling"), in the
// renderer: every canvas surface goes at once (the canvas tab, the palette's New canvas and the
// `org.key.canvas.items` seam, so Home offers no New canvas, the sidebar lists no canvases,
// Send to offers notes only and a linked canvas reads as turned off), what is left keeps
// working (the library's and the notes' seams), and turning it on brings all of it back without
// a reload. The kernel's and the host's halves are tested in crates/key-canvas/tests/lifecycle.rs.
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { isPluginEnabled, kernelPlugins, resetPluginsForTest } from "../../../apps/key-office/apps/key/src/renderer/contributions/lifecycle";
import { views } from "../../../apps/key-office/apps/key/src/renderer/contributions/views";
import { menus } from "../../../apps/key-office/apps/key/src/renderer/contributions/menus";
import { seam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import type { CanvasItems } from "../ui/api";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// The preload bridge, as far as Home and previews use it: typed actions on a fake library.
const asked: string[] = [];
(globalThis as { key?: object }).key = {
  on: () => () => {},
  actionWindowId: () => 1,
  action: vi.fn(async (name: string, params: Record<string, unknown>) => {
    asked.push(name);
    if (name === "library.source.list") return { ok: true, result: { items: [], total: 0, counts: { all: 0, ready: 0, indexing: 0, attention: 0 }, nextOffset: null } };
    if (name === "library.canvas.get") return { ok: true, result: { id: params.id, title: "Research map", doc: { version: 1, nodes: [], edges: [] }, createdAt: 1, updatedAt: 1 } };
    return { ok: true, result: null };
  }),
};
beforeAll(async () => {
  // As the shell does: every plugin's renderer half, the packages' with them.
  await import("../../../apps/key-office/apps/key/src/renderer/plugin-index");
});
afterEach(resetPluginsForTest);

const CANVAS = "org.key.canvas";
const owned = (point: { all(): readonly { owner: string; data: object }[] }) => point.all().filter((c) => c.owner === CANVAS).map((c) => JSON.stringify(c.data));
const surfaces = () => ({
  views: owned(views).length,
  palette: menus.all().some((c) => c.owner === CANVAS && c.data.action === "new-canvas"),
  items: !!seam<CanvasItems>("org.key.canvas.items"),
});

it("loads from the package through the shell's plugin index", async () => {
  const { pluginModules } = await import("../../../apps/key-office/apps/key/src/renderer/plugin-index");
  expect(Object.keys(pluginModules).some((file) => file.endsWith("plugins/org.key.canvas/ui/index.tsx"))).toBe(true);
  expect(surfaces()).toEqual({ views: 1, palette: true, items: true });
});

it("hides every canvas surface while it is off and brings them back", async () => {
  await kernelPlugins.setEnabled({ pluginId: CANVAS, enabled: false });
  expect(isPluginEnabled(CANVAS)).toBe(false);
  expect(surfaces()).toEqual({ views: 0, palette: false, items: false });
  // The seams the canvas draws on are the library's and the notes', untouched.
  expect(seam("org.key.library.items")).toBeDefined();
  expect(seam("org.key.notes.editing")).toBeDefined();
  await kernelPlugins.setEnabled({ pluginId: CANVAS, enabled: true });
  expect(surfaces()).toEqual({ views: 1, palette: true, items: true });
});

it("leaves Home and previews working without canvases and restores them", async () => {
  const { default: HomeView } = await import("../../../apps/key-office/apps/key/src/renderer/HomeView");
  const { describeItem, forgetItems } = await import("../../../apps/key-office/apps/key/src/renderer/item-actions");
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const draw = () => act(async () => root.render(<HomeView workspaces={[{ id: "w1", name: "Research" } as never]} active invoke={(async () => null) as never} openContent={() => {}} openSource={() => {}} importSources={() => {}} />));
  const tiles = () => [...host.querySelectorAll("button")].map((b) => b.textContent ?? "").filter((t) => /^(Import PDFs|New canvas|New note|Sources)/.test(t)).map((t) => t.replace(/(Import PDFs|New canvas|New note|Sources).*/, "$1"));

  await kernelPlugins.setEnabled({ pluginId: CANVAS, enabled: false });
  await draw();
  expect(tiles()).toEqual(["Import PDFs", "New note", "Sources"]);
  forgetItems();
  asked.length = 0;
  expect(await describeItem((async () => null) as never, "w1", { kind: "canvas", id: "c1" })).toMatchObject({ kindLabel: "Canvas", exists: false, subtitle: "Canvas is turned off in Settings › Plugins" });
  expect(asked).not.toContain("library.canvas.get");

  await kernelPlugins.setEnabled({ pluginId: CANVAS, enabled: true });
  await draw();
  expect(tiles()).toEqual(["Import PDFs", "New canvas", "New note", "Sources"]);
  forgetItems();
  expect(await describeItem((async () => null) as never, "w1", { kind: "canvas", id: "c1" })).toMatchObject({ kindLabel: "Canvas", icon: "canvas", exists: true });
  await act(async () => root.unmount());
  host.remove();
});
