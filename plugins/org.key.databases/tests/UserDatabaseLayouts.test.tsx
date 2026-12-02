// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import UserDatabasePage from "../ui/UserDatabasePage";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { withDatabaseActions } from "../../../apps/key-office/apps/key/src/renderer/database-specimen-actions";
vi.mock("@tanstack/react-virtual", () => ({ useVirtualizer: () => ({ getVirtualItems: () => [{ index: 0, key: 0, start: 0 }], getTotalSize: () => 34, scrollToIndex: () => {}, measure: () => {} }) }));
class Observer { observe() {} disconnect() {} }
vi.stubGlobal("ResizeObserver", Observer);
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
it("renders a nested list and a gallery with their chosen properties", async () => {
  const host = document.createElement("div"); document.body.appendChild(host); const root = createRoot(host);
  const invoke: Invoke = async <T,>(command: string) => {
    if (command === "store_database_operators") return {} as T;
    if (command === "store_database_open") return { revision: 1, rowCount: 1, schema: { columns: [{ id: "title", name: "Title", type: "title", config: {} }, { id: "status", name: "Status", type: "text", config: {} }], titleColumn: "title", doneColumn: "done", views: [{ id: "list", name: "List view", layout: "list", nested: true, options: { list: { properties: ["status"] } } }, ...(["small", "medium", "large"] as const).map(size => ({ id: size, name: `${size} gallery`, layout: "gallery", options: { gallery: { properties: ["status"], size } } }))] } } as T;
    if (command === "store_database_window") return { revision: 1, rows: [{ id: "r", rank: "A", subject: null, cells: { title: "Visible row", status: "Ready" }, revision: 1, createdAt: 0, updatedAt: 0, parentId: null, depth: 0, childCount: 1, childDone: 1, context: false }], groups: [], total: 1, resolvedRefs: [] } as T;
    throw Error(command);
  };
  const on = () => () => {};
  await act(async () => { root.render(<UserDatabasePage record={{ id: "db", kind: "database", title: "Table", body: "", revision: 1, properties: { table: true } }} workspaceId="w" invoke={withDatabaseActions(invoke)} on={on} visible />); await new Promise(resolve => setTimeout(resolve, 10)); });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
  expect(host.querySelector('[aria-label="Database rows"]')?.getAttribute("data-layout")).toBe("list");
  expect(host.textContent).toContain("Visible row");
  expect(host.textContent).toContain("Ready");
  expect(host.querySelector('[aria-label="Collapse sub-items"]')).not.toBeNull();
  expect(host.querySelector('[aria-label="1 of 1 sub-items done"]')?.textContent).toBe("1 / 1");
  expect(host.querySelector('[role="progressbar"][aria-label="1 of 1 sub-items done"]')?.getAttribute("aria-valuenow")).toBe("100");
  expect(host.querySelector('.key-db-list-row[role="option"]')).not.toBeNull();
  expect(host.textContent).toContain("New");
  for (const [size, height] of [["small", "130px"], ["medium", "180px"], ["large", "230px"]]) {
    await act(async () => { [...host.querySelectorAll("button")].find(button => button.textContent === `${size} gallery`)!.click(); });
    expect(host.querySelector('[aria-label="Database rows"]')?.getAttribute("data-layout")).toBe("grid");
    expect(host.textContent).toContain("Visible row");
    expect(host.querySelector('.key-db-gallery-property')?.textContent).toContain("Ready");
    expect((host.querySelector('.kx-db-grid-row') as HTMLElement).style.height).toBe(height);
  }
  expect(host.querySelector('[aria-label="Layout"]')).toBeNull();
  await act(async () => root.unmount()); host.remove();
});
