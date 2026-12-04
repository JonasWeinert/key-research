// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import UserDatabasePage from "../ui/UserDatabasePage";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { withDatabaseActions } from "../../../apps/key-office/apps/key/src/renderer/database-specimen-actions";

vi.mock("@tanstack/react-virtual", () => ({ useVirtualizer: () => ({
  getVirtualItems: () => [{ index: 0, key: 0, start: 0 }, { index: 1, key: 1, start: 34 }],
  getTotalSize: () => 68, scrollToIndex: () => {}, measure: () => {},
}) }));
vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("uses host depth and disclosure state, and reserves Tab for row indentation outside editing", async () => {
  const calls: { command: string; args?: Record<string, unknown> }[] = [];
  let view: Record<string, unknown> = { id: "v", name: "Tasks", layout: "table", nested: true, collapsedRows: [] };
  const rows = [0, 1].map(i => ({ id: `r${i}`, rank: `${i}`, subject: null, cells: { title: `Row ${i}` }, revision: 1, createdAt: 0, updatedAt: 0, parentId: i ? "r0" : null, depth: i, childCount: i ? 0 : 1, childDone: 0, context: false }));
  const invoke: Invoke = async <T,>(command: string, args?: Record<string, unknown>) => {
    calls.push({ command, args });
    if (command === "store_database_operators") return { title: ["is"] } as T;
    if (command === "store_database_open") return { revision: 1, rowCount: 2, schema: { columns: [{ id: "title", name: "Title", type: "title", config: {} }], titleColumn: "title", views: [view] } } as T;
    if (command === "store_database_window") return { revision: 1, rows, groups: [], total: 2, resolvedRefs: [] } as T;
    if (command === "store_database_rank_between") return "z" as T;
    if (command === "store_database_row_position") return null as T;
    if (command === "store_database_apply") { const op = (args!.ops as { type: string; view?: Record<string, unknown> }[])[0]; if (op.view) view = op.view; return { revision: 1, rows: [], deletedRowIds: [], entry: null } as T; }
    throw Error(command);
  };
  const host = document.createElement("div"); document.body.appendChild(host); const root = createRoot(host);
  try {
    await act(async () => { root.render(<UserDatabasePage record={{ id: "db", kind: "database", title: "Tasks", body: "", revision: 1, properties: { table: true } }} workspaceId="w" invoke={withDatabaseActions(invoke)} on={() => () => {}} visible />); await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(host.querySelectorAll<HTMLElement>(".key-db-row-indent")[1].style.width).toBe("18px");
    await act(async () => { host.querySelector<HTMLButtonElement>('[aria-label="Collapse sub-items"]')!.click(); await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(calls.some(call => JSON.stringify(call.args?.ops)?.includes('"collapsedRows":["r0"]'))).toBe(true);
    const cell = host.querySelector<HTMLElement>('[data-db-row="1"][data-db-column="0"]')!;
    await act(async () => { cell.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true })); await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(calls.some(call => JSON.stringify(call.args?.ops) === '[{"type":"indent","rowId":"r1"}]')).toBe(true);
    await act(async () => { cell.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true })); await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(calls.some(call => JSON.stringify(call.args?.ops) === '[{"type":"outdent","rowId":"r1"}]')).toBe(true);
    await act(async () => { cell.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    const input = host.querySelector<HTMLInputElement>('input[aria-label="Edit Title"]')!;
    await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true })); await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(calls.filter(call => JSON.stringify(call.args?.ops)?.includes('"type":"indent"'))).toHaveLength(1);
    await act(async () => { host.querySelector('[data-db-row="0"][data-db-column="0"]')!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 10, clientY: 10 })); });
    const newSubItem = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]')).find(item => item.textContent === "New sub-item")!;
    await act(async () => { newSubItem.click(); await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(calls.some(call => (call.args?.ops as { type: string; parentId?: string }[] | undefined)?.some(op => op.type === "addRow" && op.parentId === "r0"))).toBe(true);
    const target = host.querySelectorAll<HTMLElement>('[role="option"]')[0];
    // A row draws its grip once the pointer is over it.
    const dragged = host.querySelectorAll<HTMLElement>('[role="option"]')[1];
    await act(async () => { dragged.dispatchEvent(new MouseEvent("pointerover", { bubbles: true })); });
    const grip = dragged.querySelector<HTMLElement>('[aria-label="Drag row"]')!;
    target.getBoundingClientRect = () => ({ top: 0, height: 40 } as DOMRect);
    const drag = new Event("dragstart", { bubbles: true, cancelable: true });
    Object.defineProperty(drag, "dataTransfer", { value: { effectAllowed: "", setData: () => {} } });
    await act(async () => { grip.dispatchEvent(drag); target.dispatchEvent(new MouseEvent("dragover", { bubbles: true, clientY: 20, cancelable: true })); });
    expect(host.querySelector(".key-db-nested-drop-inside")).not.toBeNull();
    await act(async () => { target.dispatchEvent(new MouseEvent("drop", { bubbles: true, clientY: 20, cancelable: true })); await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(calls.some(call => JSON.stringify(call.args?.ops) === '[{"type":"setParent","rowId":"r1","parentId":"r0","after":null}]')).toBe(true);
  } finally { await act(async () => root.unmount()); host.remove(); }
});
