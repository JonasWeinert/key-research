// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import UserDatabasePage from "./UserDatabasePage";
import type { DatabaseColumn } from "./database-client";
import type { Invoke } from "./library-api";
vi.mock("./DatabaseView", () => ({
  DatabaseColumnMenu: () => null,
  DatabaseSortMenu: () => null,
  DatabaseGroupMenu: () => null,
  DatabaseView: ({ columns }: { columns: { id: string; onEdit: () => void }[] }) => <div>{columns.map(column => <button key={column.id} onClick={column.onEdit}>Edit {column.id}</button>)}</div>,
}));
vi.mock("./DatabaseColumnSheet", () => ({ DatabaseColumnSheet: ({ initial, onSave, onDelete }: { initial: DatabaseColumn; onSave: (column: DatabaseColumn) => Promise<void>; onDelete: (column: DatabaseColumn) => Promise<void> }) => <div><button onClick={() => void onSave({ ...initial, name: "Priority", type: "number" })}>Save test column</button><button onClick={() => void onDelete(initial)}>Delete test column</button></div> }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const host = document.createElement("div"); document.body.appendChild(host);
const root = createRoot(host);
afterEach(async () => { await act(async () => root.render(null)); });

it("routes add, update and delete column actions through apply", async () => {
  const ops: { type: string; column?: DatabaseColumn; columnId?: string }[] = [];
  const invoke: Invoke = async <T,>(command: string, args?: Record<string, unknown>) => {
    if (command === "store_database_operators") return { title: ["is", "contains"], text: ["is", "contains"] } as T;
    if (command === "store_database_open") return { revision: 1, rowCount: 0, schema: { columns: [{ id: "title", name: "Title", type: "title", config: {} }, { id: "text", name: "Text", type: "text", config: {} }], titleColumn: "title", views: [{ id: "all", columns: [] }] } } as T;
    if (command === "store_database_window") return { revision: 1, rows: [], groups: [], total: 0, resolvedRefs: [] } as T;
    if (command === "store_database_apply") { ops.push(...args!.ops as typeof ops); return { revision: 1, rows: [], deletedRowIds: [], entry: null } as T; }
    throw Error(command);
  };
  const on = () => () => {};
  await act(async () => {
    root.render(<UserDatabasePage record={{ id: "db", kind: "database", title: "Table", body: "", revision: 1, properties: { table: true } }} workspaceId="w" invoke={invoke} on={on} visible />);
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  const click = (label: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent?.trim() === label)!.click();
  await act(async () => { click("Add column"); });
  await act(async () => { click("Save test column"); await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(ops[0].type).toBe("addColumn");
  expect(ops[0].column).toMatchObject({ name: "Priority", type: "number" });
  expect(ops[0].column!.id).toMatch(/^c_/);
  // The real sheet closes after save; select the existing column for the next operation.
  await act(async () => { click("Edit text"); });
  await act(async () => { click("Save test column"); await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(ops[1]).toEqual({ type: "updateColumn", column: { id: "text", name: "Priority", type: "number", config: {} } });
  await act(async () => { click("Delete test column"); await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(ops[2]).toEqual({ type: "deleteColumn", columnId: "text" });
});
