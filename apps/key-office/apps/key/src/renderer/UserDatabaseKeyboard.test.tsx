// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import UserDatabasePage from "./UserDatabasePage";
import type { Invoke } from "./library-api";

vi.mock("@tanstack/react-virtual", () => ({ useVirtualizer: () => ({
  getVirtualItems: () => [{ index: 0, key: 0, start: 0 }, { index: 1, key: 1, start: 34 }],
  getTotalSize: () => 68, scrollToIndex: () => {}, measure: () => {},
}) }));
class Observer { observe() {} disconnect() {} }
vi.stubGlobal("ResizeObserver", Observer);
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const host = document.createElement("div"); document.body.appendChild(host);
const root = createRoot(host);
afterEach(async () => { await act(async () => root.render(null)); });

it("moves focus between cells and applies typed edits", async () => {
  const calls: { command: string; args?: Record<string, unknown> }[] = [];
  const invoke: Invoke = async <T,>(command: string, args?: Record<string, unknown>) => {
    calls.push({ command, args });
    if (command === "store_database_open") return { revision: 1, rowCount: 2, schema: { columns: [{ id: "title", name: "Title", type: "title", config: {} }, { id: "text", name: "Text", type: "text", config: {} }], titleColumn: "title", views: [] } } as T;
    if (command === "store_database_window") return { revision: 1, rows: [0, 1].map(i => ({ id: `r${i}`, rank: `${i}`, subject: null, cells: { title: `Row ${i}`, text: "old" }, revision: 1, createdAt: 0, updatedAt: 0 })), groups: [], total: 2, resolvedRefs: [] } as T;
    if (command === "store_database_apply") return { revision: 1, rows: [], deletedRowIds: [], entry: null } as T;
    throw Error(command);
  };
  const on = () => () => {};
  await act(async () => {
    root.render(<UserDatabasePage record={{ id: "db", kind: "database", title: "Table", body: "", revision: 1, properties: { table: true } }} workspaceId="w" invoke={invoke} on={on} visible />);
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  const first = host.querySelector<HTMLButtonElement>('[data-db-row="0"][data-db-column="0"]')!;
  await act(async () => { first.focus(); first.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })); });
  const second = host.querySelector<HTMLButtonElement>('[data-db-row="0"][data-db-column="1"]')!;
  expect(document.activeElement).toBe(second);
  await act(async () => { second.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true })); });
  const nextRow = host.querySelector<HTMLButtonElement>('[data-db-row="1"][data-db-column="0"]')!;
  expect(document.activeElement).toBe(nextRow);
  await act(async () => { nextRow.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true })); });
  expect(document.activeElement).toBe(second);
  await act(async () => { second.dispatchEvent(new KeyboardEvent("keydown", { key: "x", bubbles: true })); });
  const input = host.querySelector<HTMLInputElement>('input[aria-label="Edit Text"]')!;
  expect(input.value).toBe("x");
  await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
  expect(calls.find(call => call.command === "store_database_apply")?.args?.ops).toEqual([{ type: "setCell", rowId: "r0", columnId: "text", value: "x" }]);
});

it("selects several rows, deletes them together, and invokes library undo", async () => {
  let rows = ["A", "C"].map((rank, i) => ({ id: `r${i}`, rank, subject: null, cells: { title: `Row ${i}` }, revision: 1, createdAt: 0, updatedAt: 0 }));
  const original = [...rows];
  let revision = 1;
  const calls: { command: string; args?: Record<string, unknown> }[] = [];
  const invoke: Invoke = async <T,>(command: string, args?: Record<string, unknown>) => {
    calls.push({ command, args });
    if (command === "store_database_open") return { revision, rowCount: rows.length, schema: { columns: [{ id: "title", name: "Title", type: "title", config: {} }], titleColumn: "title", views: [] } } as T;
    if (command === "store_database_window") return { revision, rows: rows.slice(args?.offset as number, (args?.offset as number) + (args?.limit as number)), groups: [], total: rows.length, resolvedRefs: [] } as T;
    if (command === "store_database_apply") {
      const ops = args!.ops as { type: string; rowId: string }[];
      rows = rows.filter(row => !ops.some(op => op.type === "deleteRow" && op.rowId === row.id));
      revision++;
      return { revision, rows: [], deletedRowIds: ops.map(op => op.rowId), entry: { seq: 1 } } as T;
    }
    if (command === "store_undo") { rows = [...original]; revision++; return { entry: { label: "Delete rows" } } as T; }
    throw Error(command);
  };
  const on = () => () => {};
  await act(async () => {
    root.render(<UserDatabasePage record={{ id: "db", kind: "database", title: "Table", body: "", revision: 1, properties: { table: true } }} workspaceId="w" invoke={invoke} on={on} visible />);
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  const cell = (index: number) => host.querySelector<HTMLButtonElement>(`[data-db-row="${index}"][data-db-column="0"]`)!;
  await act(async () => { cell(0).dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); });
  await act(async () => { cell(1).dispatchEvent(new MouseEvent("mousedown", { bubbles: true, metaKey: true })); });
  const button = (text: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find(element => element.textContent === text)!;
  await act(async () => { button("Delete (2)").click(); await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(calls.find(call => call.command === "store_database_apply")?.args?.ops).toEqual([{ type: "deleteRow", rowId: "r0" }, { type: "deleteRow", rowId: "r1" }]);
  await act(async () => { button("Undo last action").click(); await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(calls.some(call => call.command === "store_undo")).toBe(true);
  expect(host.textContent).toContain("Row 0");
  expect(host.textContent).toContain("Row 1");
});

it("adds rows at the end and below a selection and drags before a row", async () => {
  const rows = ["A", "C"].map((rank, i) => ({ id: `r${i}`, rank, subject: null, cells: { title: `Row ${i}` }, revision: 1, createdAt: 0, updatedAt: 0 }));
  const calls: { command: string; args?: Record<string, unknown> }[] = [];
  const invoke: Invoke = async <T,>(command: string, args?: Record<string, unknown>) => {
    calls.push({ command, args });
    if (command === "store_database_open") return { revision: 1, rowCount: rows.length, schema: { columns: [{ id: "title", name: "Title", type: "title", config: {} }], titleColumn: "title", views: [] } } as T;
    if (command === "store_database_window") return { revision: 1, rows: rows.slice(args?.offset as number, (args?.offset as number) + (args?.limit as number)), groups: [], total: rows.length, resolvedRefs: [] } as T;
    if (command === "store_database_rank_between") return "B" as T;
    if (command === "store_database_apply") return { revision: 1, rows: [], deletedRowIds: [], entry: null } as T;
    throw Error(command);
  };
  const on = () => () => {};
  await act(async () => {
    root.render(<UserDatabasePage record={{ id: "db", kind: "database", title: "Table", body: "", revision: 1, properties: { table: true } }} workspaceId="w" invoke={invoke} on={on} visible />);
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  const button = (text: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find(element => element.textContent === text)!;
  const cell = (index: number) => host.querySelector<HTMLButtonElement>(`[data-db-row="${index}"][data-db-column="0"]`)!;
  await act(async () => { button("Add row").click(); await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(calls.find(call => call.command === "store_database_rank_between")?.args).toEqual({ left: "C", right: null });
  await act(async () => { cell(0).dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); });
  await act(async () => { button("Add row below").click(); await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(calls.filter(call => call.command === "store_database_rank_between")[1].args).toEqual({ left: "A", right: "C" });
  const drag = new Event("dragstart", { bubbles: true, cancelable: true });
  Object.defineProperty(drag, "dataTransfer", { value: { effectAllowed: "", setData: () => {} } });
  await act(async () => { cell(1).closest('[role="option"]')!.dispatchEvent(drag); });
  const drop = new Event("drop", { bubbles: true, cancelable: true });
  await act(async () => { cell(0).closest('[role="option"]')!.dispatchEvent(drop); await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(calls.filter(call => call.command === "store_database_rank_between")[2].args).toEqual({ left: null, right: "A" });
  expect(calls.filter(call => call.command === "store_database_apply").at(-1)?.args?.ops).toEqual([{ type: "moveRow", rowId: "r1", rank: "B" }]);
});
