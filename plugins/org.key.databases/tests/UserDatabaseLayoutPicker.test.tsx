// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { DatabaseViewNameSheet } from "../ui/DatabaseViewNameSheet";
import UserDatabasePage from "../ui/UserDatabasePage";
import type { DatabaseColumn } from "../../../apps/key-office/apps/key/src/renderer/database-client";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { withDatabaseActions } from "../../../apps/key-office/apps/key/src/renderer/database-specimen-actions";
vi.mock("../../../apps/key-office/apps/key/src/renderer/GlobalDrawer", () => ({ GlobalDrawer: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
class Observer { observe() {} unobserve() {} disconnect() {} }
vi.stubGlobal("ResizeObserver", Observer);
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const flush = () => new Promise(resolve => setTimeout(resolve, 10));
it("offers all six layouts with icons when creating a view", async () => {
  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host); const save = vi.fn(async () => {});
  await act(async () => root.render(<DatabaseViewNameSheet title="Add view" initial="Roadmap" onSave={save} onClose={() => {}} />));
  for (const label of ["Table", "Board", "List", "Gallery", "Calendar", "Timeline"]) expect([...host.querySelectorAll("button")].find(button => button.textContent === label)?.querySelector("svg")).not.toBeNull();
  await act(async () => { [...host.querySelectorAll("button")].find(button => button.textContent === "Timeline")!.click(); });
  await act(async () => { host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  expect(save).toHaveBeenCalledWith("Roadmap", "timeline");
  await act(async () => root.unmount()); host.remove();
});
it("creates a required date column and saves it on the calendar view", async () => {
  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
  let revision = 1; let columns: DatabaseColumn[] = [{ id: "title", name: "Title", type: "title", config: {} }];
  let view: Record<string, unknown> = { id: "cal", name: "Schedule", layout: "calendar", filter: null, sorts: [], options: { calendar: { dateColumn: "", mode: "month" } } };
  const apply = vi.fn();
  const invoke: Invoke = async <T,>(command: string, args?: Record<string, unknown>) => {
    if (command === "store_database_open") return { revision, rowCount: 0, schema: { columns, titleColumn: "title", views: [view] } } as T;
    if (command === "store_database_operators") return {} as T;
    if (command === "store_database_window") return { revision, rows: [], groups: [], total: 0, resolvedRefs: [] } as T;
    if (command === "store_database_apply") { const ops = args!.ops as { type: string; column?: DatabaseColumn; view?: Record<string, unknown> }[]; apply(ops); for (const op of ops) { if (op.type === "addColumn") columns = [...columns, op.column!]; if (op.type === "updateView") view = op.view!; } return { revision: ++revision, rows: [], deletedRowIds: [], entry: null } as T; }
    throw Error(command);
  };
  const on = () => () => {};
  await act(async () => { root.render(<UserDatabasePage record={{ id: "db", kind: "database", title: "Table", body: "", revision: 1, properties: { table: true } }} workspaceId="w" invoke={withDatabaseActions(invoke)} on={on} visible />); await flush(); });
  expect(host.textContent).toContain("Choose date column");
  await act(async () => { [...host.querySelectorAll("button")].find(button => button.textContent === "Create date column")!.click(); await flush(); });
  expect(apply).toHaveBeenCalledWith([expect.objectContaining({ type: "addColumn", column: expect.objectContaining({ type: "date" }) }), expect.objectContaining({ type: "updateView", view: expect.objectContaining({ name: "Schedule", layout: "calendar", options: { calendar: { dateColumn: columns[1].id, mode: "month" } } }) })]);
  expect(host.querySelector('[aria-label="Calendar"]')).not.toBeNull();
  await act(async () => root.unmount()); host.remove();
});

it.each([
  ["Table", "table", undefined],
  ["List", "list", undefined],
  ["Gallery", "gallery", undefined],
  ["Board", "board", { board: { groupColumn: "status", hiddenGroups: [], collapsedGroups: [], properties: [] } }],
  ["Calendar", "calendar", { calendar: { dateColumn: "date", mode: "month" } }],
  ["Timeline", "timeline", { timeline: { startColumn: "date", zoom: "week", properties: [] } }],
] as const)("creates a %s view with its initial options", async (label, layout, options) => {
  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
  const columns = [{ id: "title", name: "Title", type: "title", config: {} }, { id: "status", name: "Status", type: "select", config: { options: [] } }, { id: "date", name: "Date", type: "date", config: {} }];
  const ops = vi.fn();
  let revision = 1;
  const invoke: Invoke = async <T,>(command: string, args?: Record<string, unknown>) => {
    if (command === "store_database_open") return { revision, rowCount: 0, schema: { columns, titleColumn: "title", views: [{ id: "all", name: "All", layout: "table" }] } } as T;
    if (command === "store_database_operators") return {} as T;
    if (command === "store_database_window") return { revision, rows: [], groups: [], total: 0, resolvedRefs: [] } as T;
    if (command === "store_database_apply") { ops(args!.ops); return { revision: ++revision, rows: [], deletedRowIds: [], entry: null } as T; }
    throw Error(command);
  };
  await act(async () => { root.render(<UserDatabasePage record={{ id: "db", kind: "database", title: "Table", body: "", revision: 1, properties: { table: true } }} workspaceId="w" invoke={withDatabaseActions(invoke)} on={() => () => {}} visible />); await flush(); });
  await act(async () => { host.querySelector<HTMLButtonElement>('button[aria-label="Add view"]')!.click(); });
  const input = host.querySelector<HTMLInputElement>('input[aria-label="View name"]')!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Roadmap"); input.dispatchEvent(new Event("input", { bubbles: true })); [...host.querySelectorAll<HTMLButtonElement>("fieldset button")].find(button => button.textContent === label)!.click(); });
  await act(async () => { host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); await flush(); });
  const view = (ops.mock.calls[0][0] as { type: string; view: Record<string, unknown> }[])[0];
  expect(view.type).toBe("addView");
  expect(view.view).toMatchObject({ name: "Roadmap", layout });
  expect(view.view.options).toEqual(options);
  await act(async () => root.unmount()); host.remove();
});
