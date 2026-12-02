// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { DatabaseSubItems } from "../ui/DatabaseSubItems";
import type { DatabaseClient } from "../../../apps/key-office/apps/key/src/renderer/database-client";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { withDatabaseActions } from "../../../apps/key-office/apps/key/src/renderer/database-specimen-actions";
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
it("requests direct children and checks, opens and adds them through the host", async () => {
  const element = document.createElement("div"); document.body.appendChild(element); const root = createRoot(element);
  const child = { id: "c", rank: "A", subject: null, cells: { title: "Child", done: false }, revision: 1, createdAt: 0, updatedAt: 0, parentId: "p", depth: 0, childCount: 0, childDone: 0, context: false };
  const requests: Record<string, unknown>[] = [];
  const invoke: Invoke = async <T,>(command: string, args?: Record<string, unknown>) => {
    if (command === "store_database_window") { requests.push(args!); return { revision: 1, rows: [child], total: 1, groups: [], resolvedRefs: [] } as T; }
    if (command === "store_database_rank_between") return "B" as T;
    throw Error(command);
  };
  const apply = vi.fn(async () => ({ revision: 2, rows: [], deletedRowIds: [], entry: null }));
  const client = { databaseId: "db", databaseRowCount: 1, schema: { titleColumn: "title", doneColumn: "done", columns: [{ id: "title", name: "Title", type: "title", config: {} }, { id: "done", name: "Done", type: "checkbox", config: {} }], views: [] }, apply } as unknown as DatabaseClient;
  const leave = vi.fn(async () => {});
  await act(async () => { root.render(<DatabaseSubItems client={client} rowId="p" invoke={withDatabaseActions(invoke)} workspaceId="w" leave={leave} />); });
  await vi.waitFor(() => expect(element.textContent).toContain("Child"));
  expect(requests[0].view).toEqual({ filter: { kind: "condition", column: "$parent", op: "is", value: "p" } });
  await act(async () => { element.querySelector<HTMLButtonElement>('[role="checkbox"]')!.click(); });
  expect(apply).toHaveBeenCalledWith([{ type: "setCell", rowId: "c", columnId: "done", value: true }]);
  await act(async () => { [...element.querySelectorAll("button")].find(button => button.textContent === "Child")!.click(); });
  expect(leave).toHaveBeenCalledOnce();
  const input = element.querySelector<HTMLInputElement>('input[aria-label="New sub-item title"]')!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Next"); input.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { element.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  await vi.waitFor(() => expect(apply).toHaveBeenCalledWith([{ type: "addRow", rank: "B", parentId: "p", cells: { title: "Next" } }]));
  await act(async () => root.unmount()); element.remove();
});


it("uses the designated checkbox and hides checks when none is designated", async () => {
  const element = document.createElement("div"); document.body.appendChild(element); const root = createRoot(element);
  const child = { id: "c", rank: "A", subject: null, cells: { title: "Child", first: false, second: true }, revision: 1, createdAt: 0, updatedAt: 0, parentId: "p", depth: 0, childCount: 0, childDone: 0, context: false };
  const invoke: Invoke = async <T,>(command: string) => { if (command === "store_database_window") return { revision: 1, rows: [child], total: 1, groups: [], resolvedRefs: [] } as T; throw Error(command); };
  const apply = vi.fn(async () => ({ revision: 2, rows: [], deletedRowIds: [], entry: null }));
  const schema = { titleColumn: "title", doneColumn: "second" as string | null, columns: [{ id: "title", name: "Title", type: "title", config: {} }, { id: "first", name: "First", type: "checkbox", config: {} }, { id: "second", name: "Second", type: "checkbox", config: {} }], views: [] };
  const client = { databaseId: "db", schema, apply } as unknown as DatabaseClient;
  const leave = async () => {};
  await act(async () => { root.render(<DatabaseSubItems client={client} rowId="p" invoke={withDatabaseActions(invoke)} workspaceId="w" leave={leave} />); });
  const check = element.querySelector<HTMLButtonElement>('[role="checkbox"]')!;
  expect(check.getAttribute("aria-checked")).toBe("true");
  await act(async () => { check.click(); });
  expect(apply).toHaveBeenCalledWith([{ type: "setCell", rowId: "c", columnId: "second", value: false }]);
  schema.doneColumn = null;
  await act(async () => { root.render(<DatabaseSubItems client={client} rowId="p" invoke={withDatabaseActions(invoke)} workspaceId="w" leave={leave} />); });
  expect(element.querySelector('[role="checkbox"]')).toBeNull();
  expect(element.textContent).toContain("Sub-items (1)");
  await act(async () => root.unmount()); element.remove();
});

it("keeps the latest check visible and restores the confirmed value after failures", async () => {
  const element = document.createElement("div"); document.body.appendChild(element); const root = createRoot(element);
  const child = { id: "c", rank: "A", subject: null, cells: { title: "Child", done: false }, revision: 1, createdAt: 0, updatedAt: 0, parentId: "p", depth: 0, childCount: 0, childDone: 0, context: false };
  const invoke: Invoke = async <T,>(command: string) => { if (command === "store_database_window") return { revision: 1, rows: [child], total: 1, groups: [], resolvedRefs: [] } as T; throw Error(command); };
  const failures: ((error: Error) => void)[] = [];
  const apply = vi.fn(() => new Promise((_resolve, reject) => failures.push(reject)));
  const client = { databaseId: "db", schema: { titleColumn: "title", doneColumn: "done", columns: [{ id: "title", name: "Title", type: "title", config: {} }, { id: "done", name: "Done", type: "checkbox", config: {} }], views: [] }, apply } as unknown as DatabaseClient;
  await act(async () => { root.render(<DatabaseSubItems client={client} rowId="p" invoke={withDatabaseActions(invoke)} workspaceId="w" leave={async () => {}} />); });
  const check = () => element.querySelector<HTMLButtonElement>('[role="checkbox"]')!;
  await act(async () => check().click());
  await act(async () => check().click());
  expect(check().getAttribute("aria-checked")).toBe("false");
  await act(async () => { failures[0](Error("first failed")); await Promise.resolve(); });
  expect(check().getAttribute("aria-checked")).toBe("false");
  await act(async () => { failures[1](Error("second failed")); await Promise.resolve(); });
  expect(check().getAttribute("aria-checked")).toBe("false");
  await act(async () => root.unmount()); element.remove();
});

it("refreshes sub-items when the workspace changes", async () => {
  const element = document.createElement("div"); document.body.appendChild(element); const root = createRoot(element);
  let title = "Before";
  const invoke: Invoke = async <T,>(command: string) => {
    if (command === "store_database_window") return { revision: 1, rows: [{ id: "c", rank: "A", subject: null, cells: { title }, revision: 1, createdAt: 0, updatedAt: 0, parentId: "p", depth: 0, childCount: 0, childDone: 0, context: false }], total: 1, groups: [], resolvedRefs: [] } as T;
    throw Error(command);
  };
  const listeners = new Map<string, (value: unknown) => void>();
  const on = (event: string, callback: (value: unknown) => void) => { listeners.set(event, callback); return () => { listeners.delete(event); }; };
  const client = { databaseId: "db", schema: { titleColumn: "title", columns: [{ id: "title", name: "Title", type: "title", config: {} }], views: [] }, whenSettled: async () => {} } as unknown as DatabaseClient;
  await act(async () => { root.render(<DatabaseSubItems client={client} rowId="p" invoke={withDatabaseActions(invoke)} workspaceId="w" on={on} leave={async () => {}} />); });
  expect(element.textContent).toContain("Before");
  title = "After";
  await act(async () => { listeners.get("database-changed")?.({ workspaceId: "w", databaseId: "db" }); await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(element.textContent).toContain("After");
  await act(async () => root.unmount()); element.remove();
});

it("replaces pages instead of retaining all previously viewed children", async () => {
  const element = document.createElement("div"); document.body.appendChild(element); const root = createRoot(element);
  const pages: number[] = [];
  const invoke: Invoke = async <T,>(command: string, args?: Record<string, unknown>) => {
    if (command === "store_database_cell_refs") {
      expect(args?.databaseId).toBe("db"); expect(args?.rowId).toBe("p"); expect(args?.columnId).toBe("$subitems"); expect(args?.limit).toBe(50);
      pages.push(Number(args?.offset));
      return { refs: [], resolvedRefs: [], total: 101 } as T;
    }
    if (command === "store_database_window") {
      const offset = Number(args?.offset);
      return { revision: 1, rows: Array.from({ length: Math.min(50, 101 - offset) }, (_, index) => ({ id: `c${offset + index}`, rank: "A", subject: null, cells: { title: `Child ${offset + index}` }, revision: 1, createdAt: 0, updatedAt: 0, parentId: "p", depth: 0, childCount: 0, childDone: 0, context: false })), total: 101, groups: [], resolvedRefs: [] } as T;
    }
    throw Error(command);
  };
  const client = { databaseId: "db", schema: { titleColumn: "title", columns: [{ id: "title", name: "Title", type: "title", config: {} }], views: [] } } as unknown as DatabaseClient;
  await act(async () => { root.render(<DatabaseSubItems client={client} rowId="p" invoke={withDatabaseActions(invoke)} workspaceId="w" leave={async () => {}} />); });
  expect(element.textContent).toContain("Child 0");
  await act(async () => { [...element.querySelectorAll("button")].find(button => button.textContent === "+51 more")!.click(); await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(element.textContent).toContain("Child 50");
  expect(element.textContent).not.toContain("Child 0");
  expect(element.querySelectorAll(".key-db-subitem")).toHaveLength(50);
  await act(async () => { [...element.querySelectorAll("button")].find(button => button.textContent === "+1 more")!.click(); await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(element.querySelectorAll(".key-db-subitem")).toHaveLength(1);
  expect(element.textContent).toContain("Child 100");
  await act(async () => { [...element.querySelectorAll("button")].find(button => button.textContent === "Previous")!.click(); await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(element.textContent).toContain("Child 50");
  expect(element.textContent).not.toContain("Child 100");
  expect(pages).toEqual([50, 100, 50]);
  await act(async () => root.unmount()); element.remove();
});
