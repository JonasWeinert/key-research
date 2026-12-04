// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import UserDatabasePage from "../ui/UserDatabasePage";
import type { DatabaseColumn } from "../../../apps/key-office/apps/key/src/renderer/database-client";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { withDatabaseActions } from "../../../apps/key-office/apps/key/src/renderer/database-specimen-actions";

vi.mock("@tanstack/react-virtual", () => ({ useVirtualizer: () => ({ getVirtualItems: () => [], getTotalSize: () => 0, scrollToIndex: () => {}, measure: () => {} }) }));
vi.mock("../../../apps/key-office/apps/key/src/renderer/GlobalDrawer", () => ({ GlobalDrawer: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
class Observer { observe() {} disconnect() {} }
vi.stubGlobal("ResizeObserver", Observer);
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const host = document.createElement("div"); document.body.appendChild(host);
const root = createRoot(host);
afterEach(async () => { await act(async () => root.render(null)); });

it("creates and renames columns in the header, changes type, edits options, filters and deletes", async () => {
  let revision = 1;
  let columns: DatabaseColumn[] = [{ id: "title", name: "Title", type: "title", config: {} }];
  let view: Record<string, unknown> = { id: "all", name: "All", layout: "table", columns: [], sorts: [], filter: null };
  const ops: { type: string; column?: DatabaseColumn; columnId?: string; view?: Record<string, unknown> }[] = [];
  const invoke: Invoke = async <T,>(command: string, args?: Record<string, unknown>) => {
    if (command === "store_database_operators") return { title: ["is"], number: ["is"], select: ["is"], lookup: ["is"] } as T;
    if (command === "store_database_open") return { revision, rowCount: 0, schema: { columns, titleColumn: "title", views: [view] } } as T;
    if (command === "store_database_window") return { revision, rows: [], total: 0, groups: [], resolvedRefs: [] } as T;
    if (command === "store_database_apply") {
      for (const op of args!.ops as typeof ops) {
        ops.push(op);
        if (op.type === "addColumn") columns = [...columns, op.column!];
        if (op.type === "updateColumn") columns = columns.map(column => column.id === op.column!.id ? op.column! : column);
        if (op.type === "deleteColumn") columns = columns.filter(column => column.id !== op.columnId);
        if (op.type === "updateView") view = op.view!;
      }
      revision++;
      return { revision, rows: [], deletedRowIds: [], entry: null } as T;
    }
    throw Error(command);
  };
  const on = () => () => {};
  (window as unknown as { key: unknown }).key = { action: <T,>(name: string, params: Record<string, unknown>) => {
    expect(name).toBe("database.formula.catalog"); expect(params).toEqual({ workspaceId: "w" }); return invoke<T>("store_formula_catalog", {}, "w");
  } };
  const click = async (element: HTMLElement | null) => { expect(element).not.toBeNull(); await act(async () => { element!.click(); await new Promise(resolve => setTimeout(resolve, 0)); }); };
  const menu = (text: string) => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(button => button.textContent?.trim() === text) ?? null;
  const header = async (name: string) => click(host.querySelector<HTMLButtonElement>(`button[aria-label="${name} column options"]`));
  await act(async () => { root.render(<UserDatabasePage record={{ id: "db", kind: "database", title: "Table", body: "", revision: 1, properties: { table: true } }} workspaceId="w" invoke={withDatabaseActions(invoke)} on={on} visible />); await new Promise(resolve => setTimeout(resolve, 0)); });
  await click(host.querySelector('[aria-label="Add column"]'));
  await click(menu("Number"));
  expect(columns[1]).toMatchObject({ name: "Number", type: "number" });
  const input = host.querySelector<HTMLInputElement>('input[aria-label="Rename Number"]')!;
  expect(document.activeElement).toBe(input);
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Priority"); input.dispatchEvent(new Event("input", { bubbles: true })); input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(columns[1].name).toBe("Priority");
  await header("Priority"); await click(menu("Type")); await click(menu("Select"));
  expect(columns[1].type).toBe("select");
  await header("Priority"); await click(menu("Edit options…"));
  const option = host.querySelector<HTMLInputElement>('input[aria-label="New option"]')!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(option, "Ready"); option.dispatchEvent(new Event("input", { bubbles: true })); });
  await click([...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Add option") ?? null);
  await act(async () => { host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); await new Promise(resolve => setTimeout(resolve, 0)); });
  expect((columns[1].config as { options: { name: string }[] }).options[0].name).toBe("Ready");
  await header("Priority"); await click(menu("Type")); await click(menu("Lookup"));
  expect(columns[1].config).toMatchObject({ field: "title" });
  await header("Priority"); await click(menu("Lookup field"));
  const custom = document.querySelector<HTMLInputElement>('input[aria-label="Custom field or property"]')!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(custom, "readingStatus"); custom.dispatchEvent(new Event("input", { bubbles: true })); });
  await click(menu("Use property"));
  expect(columns[1].config).toMatchObject({ property: "readingStatus" });
  expect((columns[1].config as Record<string, unknown>).field).toBeUndefined();
  await header("Priority"); await click(menu("Filter"));
  expect(host.querySelector<HTMLSelectElement>('select[aria-label="Filter column"]')?.value).toBe(columns[1].id);
  await click([...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Apply") ?? null);
  expect(view.filter).toMatchObject({ kind: "condition", column: columns[1].id });
  await header("Priority"); await click(menu("Delete"));
  expect(columns).toHaveLength(1);
  expect(view.filter).toBeNull();
  expect(ops.some(op => op.type === "deleteColumn")).toBe(true);
}, 30_000); // About 1 s alone: many full-page renders in jsdom, several times that on a loaded machine.

it("adds a validated formula and a rollup through the column picker", async () => {
  let revision = 1;
  let columns: DatabaseColumn[] = [{ id: "title", name: "Title", type: "title", config: {} }];
  const invoke: Invoke = async <T,>(command: string, args?: Record<string, unknown>) => {
    if (command === "store_database_operators") return {} as T;
    if (command === "store_database_open") return { revision, rowCount: 0, schema: { columns, titleColumn: "title", views: [{ id: "all", name: "All", layout: "table" }] } } as T;
    if (command === "store_database_window") return { revision, rows: [], total: 0, groups: [], resolvedRefs: [] } as T;
    if (command === "store_formula_catalog") return { fields: [], properties: [], functions: [], templates: [], blocks: [], operators: [] } as T;
    if (command === "ai_status") return { configured: false } as T;
    if (command === "store_database_formula_check") return { ok: true, resultType: "text", fields: [{ id: "title", name: "Title", type: "title" }] } as T;
    if (command === "store_database_apply") {
      for (const op of args!.ops as { type: string; column?: DatabaseColumn }[]) if (op.type === "addColumn") columns = [...columns, op.column!];
      return { revision: ++revision, rows: [], deletedRowIds: [], entry: null } as T;
    }
    throw Error(command);
  };
  (window as unknown as { key: unknown }).key = { action: <T,>(name: string, params: Record<string, unknown>) => {
    expect(name).toBe("database.formula.catalog"); expect(params).toEqual({ workspaceId: "w" }); return invoke<T>("store_formula_catalog", {}, "w");
  } };
  const click = async (element: HTMLElement | null) => { expect(element).not.toBeNull(); await act(async () => { element!.click(); await new Promise(resolve => setTimeout(resolve, 0)); }); };
  const menu = (text: string) => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(button => button.textContent?.trim() === text) ?? null;
  await act(async () => { root.render(<UserDatabasePage record={{ id: "db", kind: "database", title: "Table", body: "", revision: 1, properties: { table: true } }} workspaceId="w" invoke={withDatabaseActions(invoke)} on={() => () => {}} visible />); await new Promise(resolve => setTimeout(resolve, 0)); });
  await click(host.querySelector('[aria-label="Add column"]')); await click(menu("Formula"));
  const input = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Formula text"]')!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, "{Title}"); input.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 180)); });
  await click([...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Use formula") ?? null);
  expect(columns[1]).toMatchObject({ type: "formula", config: { formula: "{Title}" } });
  await click(host.querySelector('[aria-label="Add column"]')); await click(menu("Rollup"));
  await act(async () => { host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(columns[2]).toMatchObject({ type: "rollup", config: { relation: "$subitems", field: null, fn: "count" } });
}, 30_000);
