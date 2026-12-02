// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import UserDatabasePage from "../ui/UserDatabasePage";
import { createDatabaseSpecimen } from "../../../apps/key-office/apps/key/src/renderer/database-specimen-model";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { withDatabaseActions } from "../../../apps/key-office/apps/key/src/renderer/database-specimen-actions";
vi.mock("@tanstack/react-virtual", () => ({ useVirtualizer: ({ count }: { count: number }) => ({ getVirtualItems: () => Array.from({ length: Math.min(count, 12) }, (_, index) => ({ index, key: index, start: index * 80 })), getTotalSize: () => count * 80, measureElement: () => {}, scrollToIndex: () => {}, measure: () => {} }) }));
class Observer { observe() {} unobserve() {} disconnect() {} }
vi.stubGlobal("ResizeObserver", Observer);
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const flush = () => new Promise(resolve => setTimeout(resolve, 20));
it("connects the board to group windows, card moves, row creation and saved options", async () => {
  const host = document.createElement("div"); document.body.appendChild(host); const root = createRoot(host);
  const specimen = createDatabaseSpecimen();
  const calls: { command: string; args: Record<string, unknown> }[] = [];
  const invoke: Invoke = async <T,>(command: string, args?: Record<string, unknown>, workspaceId?: string) => { calls.push({ command, args: args ?? {} }); return specimen<T>(command, args, workspaceId); };
  const on = () => () => {};
  await act(async () => { root.render(<UserDatabasePage record={{ id: "specimen", kind: "database", title: "Table", body: "", revision: 1, properties: { table: true } }} workspaceId="w" invoke={withDatabaseActions(invoke)} on={on} visible />); await flush(); });
  await act(async () => { [...host.querySelectorAll("button")].find(button => button.textContent === "Board")!.click(); await flush(); });
  await act(async () => { await flush(); });
  expect(host.querySelector('[aria-label="Board"]')).not.toBeNull();
  expect(host.textContent).toContain("Research project");
  expect(calls.some(call => call.command === "store_database_window" && typeof call.args.group === "string" && (call.args.view as { group?: string }).group === "status")).toBe(true);
  const cards = [...host.querySelectorAll<HTMLButtonElement>(".key-db-board-card")];
  const columns = [...host.querySelectorAll<HTMLElement>(".key-db-board-column")];
  expect(cards.length).toBeGreaterThan(0); expect(columns.length).toBeGreaterThan(1);
  const progress = host.querySelector('[role="progressbar"][aria-label="1 of 2 sub-items done"]');
  expect(progress?.getAttribute("aria-valuenow")).toBe("50");
  expect(progress?.parentElement?.textContent).toBe("1 / 2");
  const transfer = { effectAllowed: "", setData() {} };
  const drag = (type: string) => { const event = new Event(type, { bubbles: true, cancelable: true }); Object.defineProperty(event, "dataTransfer", { value: transfer }); return event; };
  await act(async () => { cards[0].dispatchEvent(drag("dragstart")); columns[1].dispatchEvent(drag("drop")); await flush(); });
  expect(calls.some(call => call.command === "store_database_apply" && (call.args.ops as { type: string; columnId?: string }[]).some(op => op.type === "setCell" && op.columnId === "status"))).toBe(true);
  await act(async () => { (host.querySelector(".key-db-board-add") as HTMLButtonElement).click(); await flush(); });
  expect(calls.some(call => call.command === "store_database_apply" && (call.args.ops as { type: string; cells?: Record<string, unknown> }[]).some(op => op.type === "addRow" && !!op.cells?.status))).toBe(true);
  await act(async () => { (host.querySelector('[aria-label$="column menu"]') as HTMLButtonElement).click(); });
  await act(async () => { [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(button => button.textContent === "Hide")!.click(); await flush(); });
  expect(calls.some(call => call.command === "store_database_apply" && (call.args.ops as { type: string; view?: { options?: { board?: { hiddenGroups?: string[] } } } }[]).some(op => op.type === "updateView" && !!op.view?.options?.board?.hiddenGroups?.length))).toBe(true);
  await act(async () => root.unmount()); host.remove();
});

it("gives cards enough room for their chosen properties", async () => {
  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host); const specimen = createDatabaseSpecimen();
  const invoke: Invoke = async <T,>(command: string, args?: Record<string, unknown>, workspaceId?: string) => {
    const result = await specimen<T>(command, args, workspaceId);
    if (command === "store_database_open") { const opened = result as { schema: { views: { id: string; options?: { board?: { properties: string[] } } }[] } }; opened.schema.views.find(view => view.id === "board")!.options!.board!.properties = ["date", "status", "done", "amount", "text"]; }
    return result;
  };
  const on = () => () => {};
  await act(async () => { root.render(<UserDatabasePage record={{ id: "specimen", kind: "database", title: "Table", body: "", revision: 1, properties: { table: true } }} workspaceId="w" invoke={withDatabaseActions(invoke)} on={on} visible />); await flush(); });
  await act(async () => { [...host.querySelectorAll("button")].find(button => button.textContent === "Board")!.click(); await flush(); });
  await act(async () => { await flush(); });
  const card = host.querySelector<HTMLElement>(".key-db-board-card")!;
  expect(card.querySelectorAll(".key-db-board-property")).toHaveLength(4);
  expect(card.querySelectorAll(".key-db-board-pills .key-db-option-pill")).toHaveLength(1);
  expect(card.querySelector('.key-db-option-pill[data-color="green"]')?.textContent).toBe("Ready");
  expect(card.style.height).toBe("");
  await act(async () => root.unmount()); host.remove();
});

it("shows only the child count when there is no completion column", async () => {
  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
  const specimen = createDatabaseSpecimen();
  const invoke: Invoke = async <T,>(command: string, args?: Record<string, unknown>, workspaceId?: string) => {
    const result = await specimen<T>(command, args, workspaceId);
    if (command === "store_database_open") (result as { schema: { doneColumn: string | null } }).schema.doneColumn = null;
    return result;
  };
  await act(async () => { root.render(<UserDatabasePage record={{ id: "specimen", kind: "database", title: "Table", body: "", revision: 1, properties: { table: true } }} workspaceId="w" invoke={withDatabaseActions(invoke)} on={() => () => {}} visible />); await flush(); });
  await act(async () => { [...host.querySelectorAll("button")].find(button => button.textContent === "Board")!.click(); await flush(); });
  await act(async () => { await flush(); });
  expect(host.querySelector(".key-db-board-card")?.textContent).toContain("2 sub-items");
  expect(host.querySelector('.key-db-board-card [role="progressbar"]')).toBeNull();
  await act(async () => root.unmount()); host.remove();
});
