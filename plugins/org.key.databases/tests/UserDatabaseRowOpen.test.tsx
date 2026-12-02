// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import UserDatabasePage from "../ui/UserDatabasePage";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { withDatabaseActions } from "../../../apps/key-office/apps/key/src/renderer/database-specimen-actions";
vi.mock("../ui/DatabaseRowPeek", () => ({ DatabaseRowPeek: ({ rowId, onNavigate }: { rowId: string; onNavigate: (direction: -1 | 1) => Promise<void> }) => <div>Peek {rowId}<button onClick={() => void onNavigate(1)}>Next in view</button></div> }));
vi.mock("@tanstack/react-virtual", () => ({ useVirtualizer: () => ({ getVirtualItems: () => [{ index: 0, key: 0, start: 0 }], getTotalSize: () => 34, scrollToIndex: () => {}, measure: () => {} }) }));
class Observer { observe() {} disconnect() {} } vi.stubGlobal("ResizeObserver", Observer);
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const host = document.createElement("div"); document.body.appendChild(host); const root = createRoot(host);
afterEach(async () => { await act(async () => root.render(null)); });
it("opens a selected database row in its peek", async () => {
  const invoke: Invoke = async <T,>(command: string) => {
    if (command === "store_database_operators") return { title: ["is"] } as T;
    if (command === "store_database_open") return { revision: 1, rowCount: 1, schema: { titleColumn: "title", columns: [{ id: "title", name: "Title", type: "title", config: {} }], views: [{ id: "all", name: "All", columns: [] }] } } as T;
    if (command === "store_database_window") return { revision: 1, rows: [{ id: "r", rank: "A", subject: null, cells: { title: "Row" }, revision: 1, createdAt: 0, updatedAt: 0, parentId: null, depth: 0, childCount: 0, childDone: 0, context: false }], total: 1, groups: [], resolvedRefs: [] } as T;
    throw Error(command);
  };
  const on = () => () => {};
  await act(async () => { root.render(<UserDatabasePage record={{ id: "db", kind: "database", title: "Table", body: "", revision: 1, properties: { table: true } }} invoke={withDatabaseActions(invoke)} workspaceId="w" on={on} visible />); await new Promise(resolve => setTimeout(resolve, 0)); });
  await act(async () => { host.querySelector('[data-db-row="0"]')!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); });
  await act(async () => { host.querySelector<HTMLButtonElement>('button[aria-label="Open row"]')!.click(); });
  expect(host.textContent).toContain("Peek r");
});

it("navigates using current host view positions beyond the loaded window", async () => {
  const windows: Record<string, unknown>[] = [];
  const filter = { kind: "condition", column: "title", op: "contains", value: "match" };
  const invoke: Invoke = async <T,>(command: string, args?: Record<string, unknown>) => {
    if (command === "store_database_operators") return { title: ["contains"] } as T;
    if (command === "store_database_open") return { revision: 1, rowCount: 500, schema: { titleColumn: "title", columns: [{ id: "title", name: "Title", type: "title", config: {} }], views: [{ id: "v", name: "Filtered", filter, sorts: [{ column: "title" }], columns: [] }] } } as T;
    if (command === "store_database_row_position") { expect((args!.view as { filter: unknown }).filter).toEqual(filter); return 199 as T; }
    if (command === "store_database_window") {
      windows.push(args!);
      const offset = args!.offset as number;
      const rows = offset === 200 && args!.limit === 1 ? [{ id: "next", rank: "B", cells: { title: "Next" } }] : Array.from({ length: 200 }, (_, i) => ({ id: offset + i === 0 ? "first" : `r${offset + i}`, rank: "A", cells: { title: "Row" } }));
      return { revision: 1, rows: rows.map(row => ({ subject: null, revision: 1, createdAt: 0, updatedAt: 0, parentId: null, depth: 0, childCount: 0, childDone: 0, context: false, ...row })), total: 500, groups: [], resolvedRefs: [] } as T;
    }
    throw Error(command);
  };
  const on = () => () => {};
  await act(async () => { root.render(<UserDatabasePage record={{ id: "db", kind: "database", title: "Table", body: "", revision: 1, properties: { table: true } }} invoke={withDatabaseActions(invoke)} workspaceId="w" on={on} visible />); await new Promise(resolve => setTimeout(resolve, 10)); });
  await act(async () => { host.querySelector<HTMLButtonElement>('button[aria-label="Open row"]')!.click(); });
  await act(async () => { [...host.querySelectorAll("button")].find(button => button.textContent === "Next in view")!.click(); await new Promise(resolve => setTimeout(resolve, 10)); });
  expect(host.textContent).toContain("Peek next");
  expect(windows.some(args => args.offset === 200 && args.limit === 1 && JSON.stringify((args.view as { filter: unknown }).filter) === JSON.stringify(filter))).toBe(true);
});
