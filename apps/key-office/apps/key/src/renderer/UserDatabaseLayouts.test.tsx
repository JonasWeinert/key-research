// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import UserDatabasePage from "./UserDatabasePage";
import type { Invoke } from "./library-api";
vi.mock("@tanstack/react-virtual", () => ({ useVirtualizer: () => ({ getVirtualItems: () => [{ index: 0, key: 0, start: 0 }], getTotalSize: () => 34, scrollToIndex: () => {}, measure: () => {} }) }));
class Observer { observe() {} disconnect() {} }
vi.stubGlobal("ResizeObserver", Observer);
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
it("renders legacy list and gallery views as tables without offering blank layouts", async () => {
  const host = document.createElement("div"); document.body.appendChild(host); const root = createRoot(host);
  const invoke: Invoke = async <T,>(command: string) => {
    if (command === "store_database_operators") return {} as T;
    if (command === "store_database_open") return { revision: 1, rowCount: 1, schema: { columns: [{ id: "title", name: "Title", type: "title", config: {} }], titleColumn: "title", views: [{ id: "list", name: "List view", layout: "list" }, { id: "grid", name: "Gallery view", layout: "grid" }] } } as T;
    if (command === "store_database_window") return { revision: 1, rows: [{ id: "r", rank: "A", cells: { title: "Visible row" } }], groups: [], total: 1, resolvedRefs: [] } as T;
    throw Error(command);
  };
  const on = () => () => {};
  await act(async () => { root.render(<UserDatabasePage record={{ id: "db", kind: "database", title: "Table", body: "", revision: 1, properties: { table: true } }} workspaceId="w" invoke={invoke} on={on} visible />); await new Promise(resolve => setTimeout(resolve, 10)); });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
  expect(host.querySelector('[aria-label="Database rows"]')?.getAttribute("data-layout")).toBe("table");
  expect(host.textContent).toContain("Visible row");
  await act(async () => { [...host.querySelectorAll("button")].find(button => button.textContent === "Gallery view")!.click(); });
  expect(host.querySelector('[aria-label="Database rows"]')?.getAttribute("data-layout")).toBe("table");
  expect(host.textContent).toContain("Visible row");
  expect(host.querySelector('[aria-label="Layout"]')).toBeNull();
  await act(async () => root.unmount()); host.remove();
});
