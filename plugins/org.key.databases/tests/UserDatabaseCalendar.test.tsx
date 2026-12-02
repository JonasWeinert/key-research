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
it("requests calendar and no-date windows, applies day edits and saves the mode", async () => {
  const host = document.createElement("div"); document.body.appendChild(host); const root = createRoot(host);
  const specimen = createDatabaseSpecimen(); const calls: { command: string; args: Record<string, unknown> }[] = [];
  const invoke: Invoke = async <T,>(command: string, args?: Record<string, unknown>, workspaceId?: string) => { calls.push({ command, args: args ?? {} }); return specimen<T>(command, args, workspaceId); };
  const on = () => () => {};
  await act(async () => { root.render(<UserDatabasePage record={{ id: "specimen", kind: "database", title: "Table", body: "", revision: 1, properties: { table: true } }} workspaceId="w" invoke={withDatabaseActions(invoke)} on={on} visible />); await flush(); });
  await act(async () => { [...host.querySelectorAll("button")].find(button => button.textContent === "Calendar")!.click(); await flush(); });
  await act(async () => { await flush(); });
  expect(host.querySelector('[aria-label="Calendar"]')).not.toBeNull();
  const windows = calls.filter(call => call.command === "store_database_window" && (call.args.view as { filter?: { column?: string } }).filter?.column === "date");
  expect(windows.some(call => (call.args.view as { filter: { op: string; value: { start: string; end: string } } }).filter.op === "between" && (call.args.view as { utcOffsetMinutes?: number }).utcOffsetMinutes !== undefined)).toBe(true);
  expect(windows.some(call => (call.args.view as { filter: { op: string } }).filter.op === "empty")).toBe(true);
  const day = host.querySelector<HTMLElement>("[data-date]")!; const date = day.dataset.date!;
  await act(async () => { day.querySelector<HTMLButtonElement>("button")!.click(); await flush(); });
  expect(calls.some(call => call.command === "store_database_apply" && (call.args.ops as { type: string; cells?: { date?: string } }[]).some(op => op.type === "addRow" && op.cells?.date === date))).toBe(true);
  const card = [...host.querySelectorAll<HTMLButtonElement>(".key-db-calendar-segment .key-db-calendar-card")].find(button => button.textContent === "Untitled")!;
  const destination = host.querySelectorAll<HTMLElement>("[data-date]")[1];
  const transfer = { effectAllowed: "", setData() {} };
  const drag = (target: Element, type: string) => { const event = new Event(type, { bubbles: true, cancelable: true }); Object.defineProperty(event, "dataTransfer", { value: transfer }); target.dispatchEvent(event); };
  await act(async () => { drag(card, "dragstart"); drag(destination, "drop"); await flush(); });
  expect(calls.some(call => call.command === "store_database_apply" && (call.args.ops as { type: string; columnId?: string; value?: unknown }[]).some(op => op.type === "setCell" && op.columnId === "date" && op.value === destination.dataset.date))).toBe(true);
  await act(async () => { [...host.querySelectorAll("button")].find(button => button.textContent === "Week")!.click(); await flush(); });
  expect(host.querySelectorAll("[data-date]")).toHaveLength(7);
  expect(calls.some(call => call.command === "store_database_apply" && (call.args.ops as { type: string; view?: { options?: { calendar?: { mode?: string } } } }[]).some(op => op.type === "updateView" && op.view?.options?.calendar?.mode === "week"))).toBe(true);
  await act(async () => root.unmount()); host.remove();
});

it("replaces calendar pages with bounded host windows", async () => {
  const host = document.createElement("div"); document.body.appendChild(host); const root = createRoot(host); const offsets: number[] = [];
  const invoke: Invoke = async <T,>(command: string, args?: Record<string, unknown>) => {
    if (command === "store_database_open") return { revision: 1, rowCount: 201, schema: { titleColumn: "title", columns: [{ id: "title", name: "Title", type: "title", config: {} }, { id: "date", name: "Date", type: "date", config: {} }], views: [{ id: "c", name: "Calendar", layout: "calendar", options: { calendar: { dateColumn: "date", mode: "month" } } }] } } as T;
    if (command === "store_database_operators") return {} as T;
    if (command === "store_database_window") { const filter = (args!.view as { filter: { op: string } }).filter; if (filter.op === "empty") return { revision: 1, rows: [], total: 0, groups: [], resolvedRefs: [] } as T; const offset = Number(args!.offset); offsets.push(offset); return { revision: 1, total: 201, groups: [], resolvedRefs: [], rows: Array.from({ length: offset ? 1 : 200 }, (_, i) => ({ id: `r${offset + i}`, rank: String(offset + i), subject: null, cells: { title: `Row ${offset + i}`, date: new Date().toISOString().slice(0, 10) }, revision: 1, createdAt: 0, updatedAt: 0, parentId: null, depth: 0, childCount: 0, childDone: 0, context: false })) } as T; }
    throw Error(command);
  };
  const on = () => () => {};
  await act(async () => { root.render(<UserDatabasePage record={{ id: "db", kind: "database", title: "Table", body: "", revision: 1, properties: { table: true } }} workspaceId="w" invoke={withDatabaseActions(invoke)} on={on} visible />); await flush(); });
  await act(async () => { await flush(); });
  expect(host.textContent).toContain("Calendar rows 1–200 of 201");
  await act(async () => { [...host.querySelectorAll("button")].find(button => button.textContent === "Next")!.click(); await flush(); });
  expect(offsets).toContain(200); expect(host.textContent).toContain("Calendar rows 201–201 of 201");
  expect(host.textContent).not.toContain("Row 0"); expect(host.textContent).toContain("Row 200");
  await act(async () => root.unmount()); host.remove();
});

it("uses each calendar window's resolved subjects for bound row titles", async () => {
  const host = document.createElement("div"); document.body.appendChild(host); const root = createRoot(host);
  let datedTitle = "Dated subject";
  const listeners = new Map<string, Set<(value: unknown) => void>>();
  const on = (event: string, callback: (value: unknown) => void) => {
    const callbacks = listeners.get(event) ?? new Set(); callbacks.add(callback); listeners.set(event, callbacks);
    return () => { callbacks.delete(callback); };
  };
  const invoke: Invoke = async <T,>(command: string, args?: Record<string, unknown>) => {
    if (command === "store_database_open") return { revision: 1, rowCount: 2, schema: { titleColumn: "title", columns: [{ id: "title", name: "Title", type: "title", config: {} }, { id: "date", name: "Date", type: "date", config: {} }], views: [{ id: "c", name: "Calendar", layout: "calendar", options: { calendar: { dateColumn: "date", mode: "month" } } }] } } as T;
    if (command === "store_database_operators") return {} as T;
    if (command === "store_database_window") {
      const undated = (args!.view as { filter: { op: string } }).filter.op === "empty";
      const id = undated ? "undated" : "dated";
      return { revision: 1, total: 1, groups: [], resolvedRefs: [{ kind: "source", id, title: undated ? "Undated subject" : datedTitle, exists: true }], rows: [{ id, rank: "A", subject: { kind: "source", id }, cells: { title: "Stale title", date: undated ? null : new Date().toISOString().slice(0, 10) }, revision: 1, createdAt: 0, updatedAt: 0, parentId: null, depth: 0, childCount: 0, childDone: 0, context: false }] } as T;
    }
    throw Error(command);
  };
  await act(async () => { root.render(<UserDatabasePage record={{ id: "db", kind: "database", title: "Table", body: "", revision: 1, properties: { table: true } }} workspaceId="w" invoke={withDatabaseActions(invoke)} on={on} visible />); await flush(); });
  await act(async () => { await flush(); });
  expect(host.querySelector(".key-db-calendar-segment")?.textContent).toContain("Dated subject");
  expect(host.querySelector('[aria-label="No date"]')?.textContent).toContain("Undated subject");
  expect(host.textContent).not.toContain("Stale title");
  datedTitle = "Renamed subject";
  await act(async () => { listeners.get("library-sources-changed")?.forEach(callback => callback({ workspaceId: "w" })); await flush(); });
  expect(host.querySelector(".key-db-calendar-segment")?.textContent).toContain("Renamed subject");
  await act(async () => root.unmount()); host.remove();
});
