// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import UserDatabasePage from "./UserDatabasePage";
import { createDatabaseSpecimen } from "./database-specimen-model";
import type { Invoke } from "./library-api";
class Observer { observe() {} unobserve() {} disconnect() {} }
vi.stubGlobal("ResizeObserver", Observer);
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const flush = () => new Promise(resolve => setTimeout(resolve, 20));
it("requests calendar and no-date windows, applies day edits and saves the mode", async () => {
  const host = document.createElement("div"); document.body.appendChild(host); const root = createRoot(host);
  const specimen = createDatabaseSpecimen(); const calls: { command: string; args: Record<string, unknown> }[] = [];
  const invoke: Invoke = async <T,>(command: string, args?: Record<string, unknown>, workspaceId?: string) => { calls.push({ command, args: args ?? {} }); return specimen<T>(command, args, workspaceId); };
  const on = () => () => {};
  await act(async () => { root.render(<UserDatabasePage record={{ id: "specimen", kind: "database", title: "Table", body: "", revision: 1, properties: { table: true } }} workspaceId="w" invoke={invoke} on={on} visible />); await flush(); });
  await act(async () => { [...host.querySelectorAll("button")].find(button => button.textContent === "Calendar")!.click(); await flush(); });
  await act(async () => { await flush(); });
  expect(host.querySelector('[aria-label="Calendar"]')).not.toBeNull();
  const windows = calls.filter(call => call.command === "store_database_window" && (call.args.view as { filter?: { column?: string } }).filter?.column === "date");
  expect(windows.some(call => (call.args.view as { filter: { op: string; value: { start: string; end: string } } }).filter.op === "between" && (call.args.view as { utcOffsetMinutes?: number }).utcOffsetMinutes !== undefined)).toBe(true);
  expect(windows.some(call => (call.args.view as { filter: { op: string } }).filter.op === "empty")).toBe(true);
  const day = host.querySelector<HTMLElement>("[data-date]")!; const date = day.dataset.date!;
  await act(async () => { day.querySelector<HTMLButtonElement>("button")!.click(); await flush(); });
  expect(calls.some(call => call.command === "store_database_apply" && (call.args.ops as { type: string; cells?: { date?: string } }[]).some(op => op.type === "addRow" && op.cells?.date === date))).toBe(true);
  const card = day.querySelector<HTMLButtonElement>(".key-db-calendar-card")!;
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
