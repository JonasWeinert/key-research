// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import UserDatabasePage from "../ui/UserDatabasePage";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { withDatabaseActions } from "../../../apps/key-office/apps/key/src/renderer/database-specimen-actions";
vi.mock("@tanstack/react-virtual", () => ({ useVirtualizer: () => ({ getVirtualItems: () => [{ index: 0, key: 0, start: 0 }], getTotalSize: () => 34, scrollToIndex: () => {}, measure: () => {} }) }));
class Observer { observe() {} disconnect() {} } vi.stubGlobal("ResizeObserver", Observer);
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const host = document.createElement("div"); document.body.appendChild(host); const root = createRoot(host);
afterEach(async () => { await act(async () => root.render(null)); });
const record = { id: "db", kind: "database", title: "Table", body: "", revision: 1, properties: { table: true } };
const column = { id: "title", name: "Title", type: "title", config: {} };
const on = () => () => {};

it("opens an empty table with the caret ready and carries typed text into the first row", async () => {
  const calls: { command: string; args?: Record<string, unknown> }[] = [];
  let finish!: (value: unknown) => void;
  const pending = new Promise(resolve => { finish = resolve; });
  const invoke: Invoke = async <T,>(command: string, args?: Record<string, unknown>) => {
    calls.push({ command, args });
    if (command === "store_database_operators") return { title: ["is"] } as T;
    if (command === "store_database_open") return { revision: 1, rowCount: 0, schema: { columns: [column], titleColumn: "title", views: [] } } as T;
    if (command === "store_database_window") return { revision: 1, rows: [], total: 0, groups: [], resolvedRefs: [] } as T;
    if (command === "store_database_rank_between") return "A" as T;
    if (command === "store_database_apply") return pending as T;
    throw Error(command);
  };
  await act(async () => { root.render(<UserDatabasePage record={record} workspaceId="w" invoke={withDatabaseActions(invoke)} on={on} visible />); await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(host.querySelector('[role="columnheader"]')?.textContent).toContain("Title");
  const input = host.querySelector<HTMLInputElement>('input[aria-label="New row title"]')!;
  expect(document.activeElement).toBe(input);
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "R"); input.dispatchEvent(new Event("input", { bubbles: true })); await new Promise(resolve => setTimeout(resolve, 0)); });
  const editor = host.querySelector<HTMLInputElement>('input[aria-label="Edit Title"]')!;
  expect(editor.value).toBe("R");
  expect(document.activeElement).toBe(editor);
  expect(calls.find(call => call.command === "store_database_apply")?.args?.ops).toEqual([{ type: "addRow", rowId: expect.stringMatching(/^r_/), rank: "A", cells: { title: "R" } }]);
  await act(async () => { finish({ revision: 1, rows: [], deletedRowIds: [], entry: null }); await new Promise(resolve => setTimeout(resolve, 0)); });
});

it("offers Clear filter for an empty result and returns to the unfiltered view", async () => {
  let view: Record<string, unknown> = { id: "all", name: "All", layout: "table", columns: [], sorts: [], filter: { kind: "condition", column: "title", op: "is", value: "Missing" } };
  let revision = 1;
  const invoke: Invoke = async <T,>(command: string, args?: Record<string, unknown>) => {
    if (command === "store_database_operators") return { title: ["is"] } as T;
    if (command === "store_database_open") return { revision, rowCount: 1, schema: { columns: [column], titleColumn: "title", views: [view] } } as T;
    if (command === "store_database_window") {
      const filtered = !!(args?.view as { filter?: unknown })?.filter;
      return { revision, rows: filtered ? [] : [{ id: "r", rank: "A", subject: null, cells: { title: "Present" }, revision: 1, createdAt: 0, updatedAt: 0, parentId: null, depth: 0, childCount: 0, childDone: 0, context: false }], total: filtered ? 0 : 1, groups: [], resolvedRefs: [] } as T;
    }
    if (command === "store_database_apply") { view = (args!.ops as { view: Record<string, unknown> }[])[0].view; revision++; return { revision, rows: [], deletedRowIds: [], entry: null } as T; }
    throw Error(command);
  };
  await act(async () => { root.render(<UserDatabasePage record={record} workspaceId="w" invoke={withDatabaseActions(invoke)} on={on} visible />); await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(host.textContent).toContain("No matching rows");
  await act(async () => { [...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Clear filter")!.click(); await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(view.filter).toBeNull();
  expect(host.textContent).toContain("Present");
});
