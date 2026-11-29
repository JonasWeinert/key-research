// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import UserDatabasePage from "./UserDatabasePage";
import type { Invoke } from "./library-api";
vi.mock("./DatabaseRowPeek", () => ({ DatabaseRowPeek: ({ rowId }: { rowId: string }) => <div>Peek {rowId}</div> }));
vi.mock("@tanstack/react-virtual", () => ({ useVirtualizer: () => ({ getVirtualItems: () => [{ index: 0, key: 0, start: 0 }], getTotalSize: () => 34, scrollToIndex: () => {}, measure: () => {} }) }));
class Observer { observe() {} disconnect() {} } vi.stubGlobal("ResizeObserver", Observer);
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const host = document.createElement("div"); document.body.appendChild(host); const root = createRoot(host);
afterEach(async () => { await act(async () => root.render(null)); });
it("opens a selected database row in its peek", async () => {
  const invoke: Invoke = async <T,>(command: string) => {
    if (command === "store_database_operators") return { title: ["is"] } as T;
    if (command === "store_database_open") return { revision: 1, rowCount: 1, schema: { titleColumn: "title", columns: [{ id: "title", name: "Title", type: "title", config: {} }], views: [{ id: "all", name: "All", columns: [] }] } } as T;
    if (command === "store_database_window") return { revision: 1, rows: [{ id: "r", rank: "A", subject: null, cells: { title: "Row" }, revision: 1, createdAt: 0, updatedAt: 0 }], total: 1, groups: [], resolvedRefs: [] } as T;
    throw Error(command);
  };
  const on = () => () => {};
  await act(async () => { root.render(<UserDatabasePage record={{ id: "db", kind: "database", title: "Table", body: "", revision: 1, properties: { table: true } }} invoke={invoke} workspaceId="w" on={on} visible />); await new Promise(resolve => setTimeout(resolve, 0)); });
  await act(async () => { host.querySelector('[data-db-row="0"]')!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); });
  await act(async () => { [...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Open row")!.click(); });
  expect(host.textContent).toContain("Peek r");
});
