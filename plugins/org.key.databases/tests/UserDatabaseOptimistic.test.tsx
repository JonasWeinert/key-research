// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import UserDatabasePage from "../ui/UserDatabasePage";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { withDatabaseActions } from "../../../apps/key-office/apps/key/src/renderer/database-specimen-actions";
const notice = vi.hoisted(() => vi.fn());
vi.mock("../../../apps/key-office/apps/key/src/renderer/item-actions", async (load) => ({ ...(await load<typeof import("../../../apps/key-office/apps/key/src/renderer/item-actions")>()), toast: notice }));
vi.mock("@tanstack/react-virtual", () => ({ useVirtualizer: () => ({ getVirtualItems: () => [{ index: 0, key: 0, start: 0 }, { index: 1, key: 1, start: 34 }, { index: 2, key: 2, start: 68 }], getTotalSize: () => 102, scrollToIndex: () => {}, measure: () => {} }) }));
class Observer { observe() {} disconnect() {} }
vi.stubGlobal("ResizeObserver", Observer);
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const host = document.createElement("div"); document.body.appendChild(host); const root = createRoot(host);
afterEach(async () => { await act(async () => root.render(null)); });

it("shows a deletion and a second addition immediately, then rolls back the failed deletion", async () => {
  const rows = ["r0", "r1"].map((id, index) => ({ id, rank: index ? "C" : "A", subject: null, cells: { title: `Row ${index}` }, revision: 1, createdAt: 0, updatedAt: 0, parentId: null, depth: 0, childCount: 0, childDone: 0, context: false }));
  let rejectDelete!: (error: Error) => void;
  let resolveAdd!: (value: unknown) => void;
  const deletion = new Promise((_, reject) => { rejectDelete = reject; });
  const addition = new Promise(resolve => { resolveAdd = resolve; });
  const calls: { command: string; args?: Record<string, unknown> }[] = [];
  const invoke: Invoke = async <T,>(command: string, args?: Record<string, unknown>) => {
    calls.push({ command, args });
    if (command === "store_database_operators") return { title: ["is"] } as T;
    if (command === "store_database_open") return { revision: 1, rowCount: rows.length, schema: { columns: [{ id: "title", name: "Title", type: "title", config: {} }], titleColumn: "title", views: [] } } as T;
    if (command === "store_database_window") return { revision: 1, rows: rows.slice(args?.offset as number, (args?.offset as number) + (args?.limit as number)), total: rows.length, groups: [], resolvedRefs: [] } as T;
    if (command === "store_database_rank_between") return "U" as T;
    if (command === "store_database_apply") return (calls.filter(call => call.command === "store_database_apply").length === 1 ? deletion : addition) as T;
    throw Error(command);
  };
  const on = () => () => {};
  await act(async () => { root.render(<UserDatabasePage record={{ id: "db", kind: "database", title: "Table", body: "", revision: 1, properties: { table: true } }} workspaceId="w" invoke={withDatabaseActions(invoke)} on={on} visible />); await new Promise(resolve => setTimeout(resolve, 0)); });
  const first = host.querySelector<HTMLElement>('[data-db-row="0"]')!;
  await act(async () => { first.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); });
  await act(async () => { first.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true })); });
  expect(host.textContent).not.toContain("Row 0");
  expect(host.textContent).toContain("Row 1");
  await act(async () => { [...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent?.trim() === "New")!.click(); });
  expect(host.querySelector('input[aria-label="Edit Title"]')).not.toBeNull();
  await act(async () => { rejectDelete(new Error("rejected")); await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(host.textContent).toContain("Row 0");
  expect(host.textContent).toContain("Row 1");
  expect(notice).toHaveBeenCalledWith("Could not delete the rows. Try again.");
  await act(async () => { resolveAdd({ revision: 1, rows: [], deletedRowIds: [], entry: null }); await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(calls.filter(call => call.command === "store_database_apply")).toHaveLength(2);
});

it("requires a fresh selection after an external reorder instead of deleting the wrong row", async () => {
  let rows = ["r0", "r1"].map((id, index) => ({ id, rank: String(index), subject: null, cells: { title: `Row ${index}` }, revision: 1, createdAt: 0, updatedAt: 0, parentId: null, depth: 0, childCount: 0, childDone: 0, context: false }));
  const listeners = new Map<string, (value: unknown) => void>();
  const writes: unknown[] = [];
  const invoke: Invoke = async <T,>(command: string, args?: Record<string, unknown>) => {
    if (command === "store_database_operators") return { title: ["is"] } as T;
    if (command === "store_database_open") return { revision: 1, rowCount: rows.length, schema: { columns: [{ id: "title", name: "Title", type: "title", config: {} }], titleColumn: "title", views: [] } } as T;
    if (command === "store_database_window") return { revision: 1, rows, total: rows.length, groups: [], resolvedRefs: [] } as T;
    if (command === "store_database_apply") { writes.push(args?.ops); return { revision: 1, rows: [], deletedRowIds: [], entry: null } as T; }
    throw Error(command);
  };
  const on = (event: string, callback: (value: unknown) => void) => { listeners.set(event, callback); return () => listeners.delete(event); };
  await act(async () => { root.render(<UserDatabasePage record={{ id: "db", kind: "database", title: "Table", body: "", revision: 1, properties: { table: true } }} workspaceId="w" invoke={withDatabaseActions(invoke)} on={on} visible />); await new Promise(resolve => setTimeout(resolve, 0)); });
  await act(async () => { host.querySelector('[data-db-row="0"]')!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); });
  rows = [rows[1], rows[0]];
  await act(async () => { listeners.get("library-changed")!(undefined); await new Promise(resolve => setTimeout(resolve, 0)); });
  await act(async () => { host.querySelector('[data-db-row="0"]')!.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true })); });
  expect(writes).toEqual([]);
  expect(notice).toHaveBeenCalledWith("The view changed. Select the rows again.");
  await act(async () => { host.querySelector('[data-db-row="1"]')!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); });
  await act(async () => { host.querySelector('[data-db-row="1"]')!.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true })); await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(writes).toEqual([[{ type: "deleteRow", rowId: "r0" }]]);
});
