// @vitest-environment jsdom
// The Workspace sidebar's create menu (the library's, WorkspaceSection.tsx) offers New page and
// New database only while org.key.databases is on (plugin-packages.md §30): its seam
// `org.key.databases.page` says so. Turning it back on brings them back without a reload.
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { kernelPlugins, resetPluginsForTest } from "../../../apps/key-office/apps/key/src/renderer/contributions/lifecycle";
import type { SidebarContext } from "../../../apps/key-office/apps/key/src/renderer/contributions/sidebar";

vi.mock("../../../apps/key-office/apps/key/src/renderer/GlobalDrawer", () => ({ GlobalDrawer: ({ children }: { children: React.ReactNode }) => children, GlobalDialog: ({ children }: { children: React.ReactNode }) => children }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// Every list the sidebar asks for is empty here.
(globalThis as { key?: object }).key = {
  on: () => () => {},
  actionWindowId: () => 1,
  action: vi.fn(async () => []),
  invoke: vi.fn(async () => []),
};
beforeAll(async () => {
  // As the shell does: every plugin's renderer half, the packages' with them.
  await import("../../../apps/key-office/apps/key/src/renderer/plugin-index");
}, 120_000);
afterEach(resetPluginsForTest);

it("offers New page and New database only while Databases is on", async () => {
  const { WorkspaceSidebar } = await import("../../../apps/key-office/apps/key/src/renderer/WorkspaceSection");
  const cx: SidebarContext = { invoke: (async () => []) as never, workspaceId: "w1", workspaceName: "Research", refreshKey: 0, height: 600, openContent: () => {}, fail: () => {} };
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<WorkspaceSidebar cx={cx} />));
  const offered = async () => {
    const toggle = host.querySelector<HTMLButtonElement>('button[aria-label="Create item"]')!;
    if (toggle.getAttribute("aria-expanded") !== "true") await act(async () => toggle.click());
    const items = [...host.querySelectorAll(".key-create-menu button")].map((b) => b.textContent?.trim());
    await act(async () => toggle.click());
    return items;
  };
  expect(await offered()).toEqual(expect.arrayContaining(["New page", "New database"]));

  await act(async () => void (await kernelPlugins.setEnabled({ pluginId: "org.key.databases", enabled: false })));
  const off = await offered();
  expect(off).not.toContain("New page");
  expect(off).not.toContain("New database");
  // Notes and canvases are not databases': they stay.
  expect(off).toEqual(expect.arrayContaining(["New note", "New canvas"]));

  await act(async () => void (await kernelPlugins.setEnabled({ pluginId: "org.key.databases", enabled: true })));
  expect(await offered()).toEqual(expect.arrayContaining(["New page", "New database"]));
  await act(async () => root.unmount());
  host.remove();
});
