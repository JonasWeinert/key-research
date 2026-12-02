// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import UserDatabasePage from "../ui/UserDatabasePage";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { withDatabaseActions } from "../../../apps/key-office/apps/key/src/renderer/database-specimen-actions";
vi.mock("../../../apps/key-office/apps/key/src/renderer/GlobalDrawer", () => ({ GlobalDrawer: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("@tanstack/react-virtual", () => ({ useVirtualizer: () => ({ getVirtualItems: () => [{ index: 0, key: 0, start: 0 }], getTotalSize: () => 34, scrollToIndex: () => {}, measure: () => {} }) }));
vi.mock("../ui/DatabaseViewNameSheet", () => ({ DatabaseViewNameSheet: ({ title, onSave, onClose }: { title: string; onSave: (name: string) => Promise<void>; onClose: () => void }) => <button onClick={() => void onSave(title === "Add view" ? "New view" : title === "Rename view" ? "Renamed" : "Copy").then(onClose)}>Confirm {title}</button> }));
vi.mock("../ui/DatabaseFilterSheet", () => ({ DatabaseFilterSheet: ({ onSave }: { onSave: (value: unknown) => void }) => <button onClick={() => onSave({ kind: "condition", column: "title", op: "contains", value: "Row" })}>Save test filter</button> }));
class Observer { observe() {} disconnect() {} }
vi.stubGlobal("ResizeObserver", Observer);
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const host = document.createElement("div"); document.body.appendChild(host);
const root = createRoot(host);
afterEach(async () => { await act(async () => root.render(null)); });

it("creates, renames, duplicates and deletes views and sends view controls to the host", async () => {
  let revision = 1;
  let views: Record<string, unknown>[] = [{ id: "all", name: "All", layout: "table", filter: null, sorts: [], group: null, columns: [{ id: "title", width: 180 }, { id: "text", width: 180 }] }];
  const calls: { command: string; args?: Record<string, unknown> }[] = [];
  const invoke: Invoke = async <T,>(command: string, args?: Record<string, unknown>) => {
    calls.push({ command, args });
    if (command === "store_database_operators") return { title: ["is", "contains"], text: ["is", "contains"] } as T;
    if (command === "store_database_open") return { revision, rowCount: 1, schema: { columns: [{ id: "title", name: "Title", type: "title", config: {} }, { id: "text", name: "Text", type: "text", config: {} }], titleColumn: "title", views } } as T;
    if (command === "store_database_window") return { revision, rows: [{ id: "r", rank: "A", subject: null, cells: { title: "Row", text: "Text" }, revision: 1, createdAt: 0, updatedAt: 0, parentId: null, depth: 0, childCount: 0, childDone: 0, context: false }], groups: [], total: 1, resolvedRefs: [] } as T;
    if (command === "store_database_apply") {
      for (const operation of args!.ops as { type: string; view?: Record<string, unknown>; viewId?: string }[]) {
        if (operation.type === "addView") views = [...views, operation.view!];
        if (operation.type === "updateView") views = views.map(view => view.id === operation.view!.id ? operation.view! : view);
        if (operation.type === "deleteView") views = views.filter(view => view.id !== operation.viewId);
      }
      revision++;
      return { revision, rows: [], deletedRowIds: [], entry: null } as T;
    }
    throw Error(command);
  };
  const on = () => () => {};
  const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find(element => element.textContent?.trim() === label)!;
  const click = async (label: string) => { await act(async () => { button(label).click(); await new Promise(resolve => setTimeout(resolve, 0)); }); };
  await act(async () => {
    root.render(<UserDatabasePage record={{ id: "db", kind: "database", title: "Table", body: "", revision: 1, properties: { table: true } }} workspaceId="w" invoke={withDatabaseActions(invoke)} on={on} visible />);
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  await act(async () => { host.querySelector<HTMLButtonElement>('button[aria-label="Add view"]')!.click(); });
  await click("Confirm Add view");
  expect(views.map(view => view.name)).toEqual(["All", "New view"]);
  await act(async () => { button("New view").dispatchEvent(new MouseEvent("dblclick", { bubbles: true })); });
  await act(async () => {
    const input = host.querySelector<HTMLInputElement>('input[aria-label="View name"]')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Renamed");
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  expect(views[1].name).toBe("Renamed");
  await act(async () => { button("Renamed").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true })); });
  await click("Duplicate");
  expect(views.map(view => view.name)).toEqual(["All", "Renamed", "Renamed copy"]);
  await act(async () => { button("Renamed copy").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true })); });
  await click("Delete");
  expect(views.map(view => view.name)).toEqual(["All", "Renamed"]);
  await act(async () => { button("Renamed").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true })); });
  await click("Delete");
  expect(views.map(view => view.name)).toEqual(["All"]);
  expect(host.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe("All");
  await click("Filter"); await click("Save test filter");
  expect(views[0].filter).toEqual({ kind: "condition", column: "title", op: "contains", value: "Row" });
  expect(host.querySelector('.key-db-toolbar button[data-active="true"]')?.textContent).toContain("1");
  expect(calls.some(call => call.command === "store_database_window" && (call.args?.view as { filter?: unknown })?.filter != null)).toBe(true);
  expect(host.querySelector('[role="option"]')?.getAttribute("draggable")).not.toBe("true");
  await act(async () => { host.querySelector<HTMLButtonElement>('button[aria-label="Sort"]')!.click(); });
  await click("Add sort level"); await click("Add sort level");
  expect(views[0].sorts).toEqual([{ column: "title", descending: false }, { column: "text", descending: false }]);
  expect(host.querySelector('button[aria-label="Sort"]')?.getAttribute("data-active")).toBe("true");
  await act(async () => { host.querySelector<HTMLButtonElement>('button[aria-label="Group"]')!.click(); });
  await click("Text");
  expect(views[0].group).toBe("text");
  expect(host.querySelector('button[aria-label="Group"]')?.getAttribute("data-active")).toBe("true");
  await act(async () => { host.querySelector<HTMLButtonElement>('button[aria-label="Search database"]')!.click(); });
  await act(async () => {
    const input = host.querySelector<HTMLInputElement>('input[aria-label="Search database"]')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "needle");
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  expect(calls.some(call => call.command === "store_database_window" && (call.args?.view as { search?: string })?.search === "needle")).toBe(true);
  const filter = views[0].filter, sorts = views[0].sorts;
  await act(async () => { button("All").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true })); });
  await click("Layout…");
  await act(async () => { const select = host.querySelector<HTMLSelectElement>('select[aria-label="Layout"]')!; select.value = "list"; select.dispatchEvent(new Event("change", { bubbles: true })); });
  await act(async () => { host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click(); });
  await click("Save");
  expect(views[0]).toMatchObject({ name: "All", layout: "list", filter, sorts, options: { list: { properties: ["text"] } } });
  expect(host.querySelector('[aria-label="Database rows"]')?.getAttribute("data-layout")).toBe("list");
}, 30_000);
