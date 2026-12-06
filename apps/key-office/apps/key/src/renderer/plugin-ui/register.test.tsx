// @vitest-environment jsdom
// A sandboxed plugin's declared UI in the shell: panels at all four locations, a view with its
// openers, a database column type whose editor commits a value, ItemRow and item thumbnails
// for any kind (only for a plugin that reads items), and Key's confirmation sheet.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { columnTypes } from "../contributions/column-types";
import { menus } from "../contributions/menus";
import { panelLocation, panels, StackedPanels, usePanels } from "../contributions/panels";
import { sidebar } from "../contributions/sidebar";
import { views } from "../contributions/views";
import { ConfirmSheetBody, type ConfirmRequest } from "./ConfirmSheet";
import { pluginItem, pluginItemReader, pluginItemThumbnail, readsItems } from "./items";
import { contributePlugin, type PluginSummary } from "./register";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
let sent: { op: string; args: unknown[] }[] = [];
let listener: ((message: unknown) => void) | undefined;
beforeEach(() => {
  sent = [];
  (window as unknown as { key: unknown }).key = {
    pluginUi: {
      plugins: async () => [],
      mount: (...args: unknown[]) => sent.push({ op: "mount", args }),
      update: () => {}, unmount: (...args: unknown[]) => sent.push({ op: "unmount", args }), event: () => {},
      action: async () => ({ ok: true }), menu: async () => ({ ok: true }), restart: () => {},
      settings: async () => ({}), asset: async () => null, webview: () => {},
      onMessage: (callback: (message: unknown) => void) => { listener = callback; return () => {}; },
    },
  };
});
const removers: (() => void)[] = [];
afterEach(() => {
  removers.splice(0).forEach((remove) => remove());
  document.body.innerHTML = "";
  try { localStorage.clear(); } catch { /* none */ }
});
const render = async (node: React.ReactNode) => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(node));
  return host;
};
const tree = (render: string) => ({ kind: "tree" as const, render });
const plugin: PluginSummary = {
  id: "org.example.reading",
  name: "Reading Time",
  version: "1.0.0",
  permissions: [{ permission: { kind: "itemsRead" }, reason: "Reads sources." } as never],
  contributes: {
    panels: [
      { id: "org.example.reading.side", title: "Pace", icon: "timer", location: "sidebar", ui: tree("Side") },
      { id: "org.example.reading.inspect", title: "Pace details", icon: "timer", location: "inspector", ui: tree("Inspect") },
      { id: "org.example.reading.drawer", title: "Reading log", icon: "timer", location: "drawer", ui: tree("Drawer") },
      { id: "org.example.reading.agent", title: "Coach", icon: "sparkle", location: "agentSidebar", ui: tree("Coach") },
    ],
    views: [{ id: "org.example.reading.dashboard", title: "Reading dashboard", icon: "activity", ui: tree("Dashboard") }],
    columnTypes: [{ id: "minutes", title: "Reading time", icon: "timer", value: { type: "object" }, cell: tree("Cell"), editor: tree("Editor"), sortKey: "$.minutes" }],
  } as never,
};

it("places panels at the sidebar, inspector, drawer and agent-sidebar edge, each with an opener", () => {
  removers.push(contributePlugin(plugin));
  expect(sidebar.all().find((e) => e.data.id === "org.example.reading.side")?.native.kind).toBe("section");
  expect(panelLocation("org.example.reading.inspect")).toBe("inspector");
  expect(panelLocation("org.example.reading.drawer")).toBe("drawer");
  expect(panelLocation("org.example.reading.agent")).toBe("agentSidebar");
  expect(panels.all().some((p) => p.data.id === "org.example.reading.side")).toBe(false);
  const palette = menus.all().filter((m) => m.owner === plugin.id && m.data.menu === "palette").map((m) => m.data.title);
  expect(palette).toEqual(expect.arrayContaining(["Show Pace details", "Show Reading log", "Show Coach", "Open Reading dashboard"]));
});

it("gives a view a sidebar row and a palette entry that open it", () => {
  removers.push(contributePlugin(plugin));
  expect(views.all().some((v) => v.data.id === "org.example.reading.dashboard")).toBe(true);
  const row = sidebar.all().find((e) => e.data.id === "view.org.example.reading.dashboard");
  expect(row?.native.kind).toBe("item");
  expect(row?.data.title).toBe("Reading dashboard");
});

it("binds a column type's cell and an editor that commits the plugin's value", async () => {
  removers.push(contributePlugin(plugin));
  const entry = columnTypes.all().find((t) => t.data.plugin === plugin.id && t.data.id === "minutes")!;
  expect(entry.data.sortPath).toBe("$.minutes");
  const commit = vi.fn();
  await render(entry.native.editor!({ workspaceId: "w1", databaseId: "d", rowId: "r", columnId: "c", value: { minutes: 3 }, commit, cancel: () => {} }));
  const mounted = sent.find((s) => s.op === "mount")!;
  expect(mounted.args.slice(1, 4)).toEqual([plugin.id, "Editor", { workspaceId: "w1", databaseId: "d", rowId: "r", columnId: "c", value: { minutes: 3 } }]);
  await act(async () => listener?.({ t: "value", surface: mounted.args[0], value: { minutes: 9 }, done: true }));
  expect(commit).toHaveBeenCalledWith({ minutes: 9 });
});

it("one open state per window: an inspector panel opened from the palette shows in the inspector", async () => {
  removers.push(contributePlugin(plugin));
  let toggle!: (id: string) => void;
  function Palette() { toggle = usePanels("agentSidebar", {}).toggle; return null; }
  function InspectorDock() { return <StackedPanels state={usePanels("inspector", {})} cx={{ workspaceId: "w1", content: undefined, selection: [] }} />; }
  const host = await render(<><Palette /><InspectorDock /></>);
  expect(host.querySelector(".kx-stacked-panel")).toBeNull();
  await act(async () => toggle("org.example.reading.inspect"));
  expect(host.querySelector(".kx-stacked-panel")?.getAttribute("aria-label")).toBe("Pace details");
});

it("reads any kind of item for ItemRow and Image, only for a plugin that reads items", async () => {
  expect(pluginItem("key://note/n1")).toEqual({ kind: "note", id: "n1" });
  expect(pluginItem("item:key://file/f1")).toEqual({ kind: "file", id: "f1" });
  expect(pluginItem("s1")).toEqual({ kind: "source", id: "s1" });
  expect(pluginItem("<script>")).toBeNull();
  expect(readsItems([{ permission: { kind: "itemsRead" }, reason: "" } as never])).toBe(true);
  expect(readsItems([{ permission: { kind: "itemsRead" }, reason: "", optional: true } as never])).toBe(false);
  expect(readsItems([{ permission: { kind: "itemsWrite" }, reason: "" } as never])).toBe(false);
  const describe = vi.fn(async (_w: string, item: { kind: string }) => ({ item, title: item.kind === "note" ? "My note" : "A file", kindLabel: "Note", icon: "note", exists: true, file: item.kind === "file" ? { path: "/x/a.pdf", kind: "pdf", folder: "x", missing: false } : undefined }) as never);
  expect(await pluginItemReader("w1", true, describe)("key://note/n1")).toEqual({ title: "My note", subtitle: "Note", icon: "note" });
  expect(await pluginItemReader("w1", false, describe)("key://note/n1")).toMatchObject({ title: "Item" });
  const draw = vi.fn(async (path: string) => `data:image/png;base64,${path.length}`);
  expect(await pluginItemThumbnail("w1", true, describe, draw)("item:key://file/f1")).toBe("data:image/png;base64,8");
  expect(await pluginItemThumbnail("w1", false, describe, draw)("item:key://file/f1")).toBeNull();
  expect(describe).toHaveBeenCalledTimes(2);
});

it("draws Key's confirmation sheet with the main process's words and answers it", async () => {
  const request: ConfirmRequest = { id: 4, pluginId: plugin.id, pluginName: "Reading Time", action: "library.source.delete", title: "Allow “Reading Time” to delete source?", message: "It removes data.", workspace: "Thesis", confirm: "Allow", destructive: true };
  const onAnswer = vi.fn();
  const host = await render(<ConfirmSheetBody request={request} onAnswer={onAnswer} />);
  expect(host.querySelector("h2")?.textContent).toBe("Allow “Reading Time” to delete source?");
  expect(host.querySelector(".kx-confirm-sheet")?.hasAttribute("data-destructive")).toBe(true);
  expect(host.textContent).toContain("Thesis");
  const [deny, allow] = [...host.querySelectorAll("button")];
  expect(deny.textContent).toBe("Don’t Allow");
  expect(allow.getAttribute("data-variant")).toBe("danger");
  await act(async () => allow.click());
  expect(onAnswer).toHaveBeenCalledWith(true);
});
