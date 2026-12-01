// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ menu: vi.fn(), tabAction: vi.fn(async () => undefined) }));
vi.mock("../../../apps/key-office/apps/key/src/renderer/item-ui", () => ({ showMenu: mocks.menu, itemAttrs: () => ({}), itemMenuEntries: () => [] }));
vi.mock("../../../apps/key-office/apps/key/src/renderer/library-api", () => ({ bridge: () => (window as unknown as { key: unknown }).key }));
import { actionHost, FOLDER_ROUTES } from "../../../apps/key-office/apps/key/src/renderer/test-action-host";
import LinkedFolders from "../ui/LinkedFolders";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
it("opens a terminal tab at a connected root or nested directory from the actual folder menus", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); localStorage.clear();
  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
  const invoke = vi.fn(async (command: string) => command === "store_linked_folders" ? [{ id: "folder", name: "Research", path: "/research", tracked: true, indexed: false, missing: false, files: 0, indexedFiles: 0, pendingFiles: 0 }] : { dirs: [{ path: "data & scripts", name: "data & scripts" }], files: [], truncated: false });
  const fake = actionHost(invoke as unknown as Invoke, FOLDER_ROUTES); fake.install({ tabAction: mocks.tabAction });
  try {
    await act(async () => root.render(<LinkedFolders invoke={fake.invoke} workspaceId="workspace" />));
    await act(async () => host.querySelector<HTMLElement>(".kx-tree-row")!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 20, clientY: 30 })));
    await act(async () => mocks.menu.mock.calls.at(-1)![0].entries.find((entry: any) => entry.label === "Open terminal here").run());
    expect(mocks.tabAction).toHaveBeenLastCalledWith("open-content", { section: "terminal", workspaceId: "workspace", folderId: "folder", dir: "", title: "Terminal · Research" });
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Expand Research"]')!.click());
    const rows = host.querySelectorAll<HTMLElement>(".kx-tree-row"); expect(rows.length).toBe(2);
    await act(async () => rows[1].dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 30, clientY: 40 })));
    await act(async () => mocks.menu.mock.calls.at(-1)![0].entries.find((entry: any) => entry.label === "Open terminal here").run());
    expect(mocks.tabAction).toHaveBeenLastCalledWith("open-content", { section: "terminal", workspaceId: "workspace", folderId: "folder", dir: "data & scripts", title: "Terminal · data & scripts" });
  } finally { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});
