// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import UserDatabasePage from "../ui/UserDatabasePage";
import { createDatabaseSpecimen } from "../../../apps/key-office/apps/key/src/renderer/database-specimen-model";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { withDatabaseActions } from "../../../apps/key-office/apps/key/src/renderer/database-specimen-actions";
class Observer { observe() {} unobserve() {} disconnect() {} }
vi.stubGlobal("ResizeObserver", Observer);
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const flush = () => new Promise(resolve => setTimeout(resolve, 20));
it("requests the visible time range and saves bar and zoom edits", async () => {
  const host = document.createElement("div"); document.body.appendChild(host); const root = createRoot(host);
  const specimen = createDatabaseSpecimen(); const calls: { command: string; args: Record<string, unknown> }[] = [];
  const invoke: Invoke = async <T,>(command: string, args?: Record<string, unknown>, workspaceId?: string) => { calls.push({ command, args: args ?? {} }); return specimen<T>(command, args, workspaceId); };
  const on = () => () => {};
  await act(async () => { root.render(<UserDatabasePage record={{ id: "specimen", kind: "database", title: "Table", body: "", revision: 1, properties: { table: true } }} workspaceId="w" invoke={withDatabaseActions(invoke)} on={on} visible />); await flush(); });
  await act(async () => { [...host.querySelectorAll("button")].find(button => button.textContent === "Timeline")!.click(); await flush(); });
  await act(async () => { await flush(); });
  expect(host.querySelector('[aria-label="Timeline"]')).not.toBeNull();
  expect(calls.some(call => call.command === "store_database_window" && (call.args.view as { filter?: { column?: string; op?: string }; utcOffsetMinutes?: number }).filter?.op === "between" && (call.args.view as { filter: { column: string } }).filter.column === "date" && (call.args.view as { utcOffsetMinutes?: number }).utcOffsetMinutes !== undefined)).toBe(true);
  const bar = host.querySelector<HTMLElement>(".key-db-timeline-bar")!; expect(bar).not.toBeNull();
  const scroll = host.querySelector<HTMLElement>(".key-db-timeline-scroll")!;
  const pointer = (target: Element, type: string, x: number) => { const event = new Event(type, { bubbles: true, cancelable: true }); Object.defineProperties(event, { clientX: { value: x }, pointerId: { value: 1 } }); target.dispatchEvent(event); };
  const beforeMove = calls.filter(call => call.command === "store_database_apply").length;
  await act(async () => { pointer(bar, "pointerdown", 36); pointer(scroll, "pointerup", 36); await flush(); });
  expect(calls.filter(call => call.command === "store_database_apply")).toHaveLength(beforeMove);
  await act(async () => { pointer(bar, "pointerdown", 16); pointer(scroll, "pointerup", 48); await flush(); });
  expect(calls.some(call => call.command === "store_database_apply" && (call.args.ops as { type: string; columnId?: string }[]).some(op => op.type === "setCell" && op.columnId === "date"))).toBe(true);
  const handle = host.querySelector<HTMLElement>('[aria-label^="Resize end of "]')!;
  const before = calls.length;
  await act(async () => { pointer(handle, "pointerdown", 48); pointer(scroll, "pointerup", 96); await flush(); });
  expect(calls.slice(before).some(call => call.command === "store_database_apply" && (call.args.ops as { type: string; columnId?: string; value?: unknown }[]).some(op => op.type === "setCell" && op.columnId === "date" && typeof op.value === "object"))).toBe(true);
  const select = host.querySelector<HTMLSelectElement>('[aria-label="Timeline zoom"]')!;
  await act(async () => { select.value = "month"; select.dispatchEvent(new Event("change", { bubbles: true })); await flush(); });
  expect(calls.some(call => call.command === "store_database_apply" && (call.args.ops as { type: string; view?: { options?: { timeline?: { zoom?: string } } } }[]).some(op => op.type === "updateView" && op.view?.options?.timeline?.zoom === "month"))).toBe(true);
  await act(async () => root.unmount()); host.remove();
});

it("replaces timeline pages with bounded host windows", async () => {
  const host = document.createElement("div"); document.body.appendChild(host); const root = createRoot(host); const offsets: number[] = [];
  const invoke: Invoke = async <T,>(command: string, args?: Record<string, unknown>) => {
    if (command === "store_database_open") return { revision: 1, rowCount: 201, schema: { titleColumn: "title", columns: [{ id: "title", name: "Title", type: "title", config: {} }, { id: "date", name: "Date", type: "date", config: {} }], views: [{ id: "t", name: "Timeline", layout: "timeline", options: { timeline: { startColumn: "date", zoom: "week", properties: [] } } }] } } as T;
    if (command === "store_database_operators") return {} as T;
    if (command === "store_database_window") { const offset = Number(args!.offset); offsets.push(offset); return { revision: 1, total: 201, groups: [], resolvedRefs: [], rows: Array.from({ length: offset ? 1 : 200 }, (_, i) => ({ id: `r${offset + i}`, rank: String(offset + i), subject: null, cells: { title: `Row ${offset + i}`, date: new Date().toISOString().slice(0, 10) }, revision: 1, createdAt: 0, updatedAt: 0, parentId: null, depth: 0, childCount: 0, childDone: 0, context: false })) } as T; }
    throw Error(command);
  };
  const on = () => () => {};
  await act(async () => { root.render(<UserDatabasePage record={{ id: "db", kind: "database", title: "Table", body: "", revision: 1, properties: { table: true } }} workspaceId="w" invoke={withDatabaseActions(invoke)} on={on} visible />); await flush(); });
  await act(async () => { await flush(); });
  expect(host.textContent).toContain("Rows 1–200 of 201");
  await act(async () => { [...host.querySelectorAll("button")].find(button => button.textContent === "Next")!.click(); await flush(); });
  expect(offsets).toContain(200); expect(host.textContent).toContain("Rows 201–201 of 201");
  expect(host.textContent).not.toContain("Row 0"); expect(host.textContent).toContain("Row 200");
  await act(async () => root.unmount()); host.remove();
});
