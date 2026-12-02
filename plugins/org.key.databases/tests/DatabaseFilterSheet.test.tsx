// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { DatabaseFilterSheet } from "../ui/DatabaseFilterSheet";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { withDatabaseActions } from "../../../apps/key-office/apps/key/src/renderer/database-specimen-actions";
vi.mock("../../../apps/key-office/apps/key/src/renderer/GlobalDrawer", () => ({ GlobalDrawer: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("../ui/DatabaseRelationEditor", () => ({ DatabaseRelationEditor: () => null }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const host = document.createElement("div"); document.body.appendChild(host);
const root = createRoot(host);
afterEach(async () => { await act(async () => root.render(null)); });
it("builds a typed filter tree using host-reported operators", async () => {
  const save = vi.fn();
  const invoke: Invoke = async <T,>() => null as T;
  await act(async () => root.render(<DatabaseFilterSheet initial={null} columns={[{ id: "n", name: "Number", type: "number", config: {} }]} operators={{ number: ["is", "greater", "empty"] }} invoke={withDatabaseActions(invoke)} workspaceId="w" onSave={save} onClose={() => {}} />));
  const button = (text: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find(element => element.textContent === text)!;
  await act(async () => { button("Add condition").click(); });
  const operator = host.querySelector<HTMLSelectElement>('select[aria-label="Filter operator"]')!;
  expect([...operator.options].map(option => option.value)).toEqual(["is", "greater", "empty"]);
  await act(async () => { operator.value = "greater"; operator.dispatchEvent(new Event("change", { bubbles: true })); });
  await act(async () => { const input = host.querySelector<HTMLInputElement>('input[aria-label="Filter value"]')!; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "25"); input.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { button("Apply").click(); });
  expect(save).toHaveBeenCalledWith({ kind: "all", filters: [{ kind: "condition", column: "n", op: "greater", value: 25 }] });
});

it("renders its filter builder as a dialog that can be dismissed", async () => {
  const close = vi.fn();
  const invoke: Invoke = async <T,>() => null as T;
  await act(async () => root.render(<DatabaseFilterSheet initial={null} columns={[]} operators={{}} invoke={withDatabaseActions(invoke)} workspaceId="w" onSave={() => {}} onClose={close} />));
  expect(host.querySelector('[role="dialog"][aria-label="Filter database"]')).not.toBeNull();
  await act(async () => { [...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Cancel")!.click(); });
  expect(close).toHaveBeenCalledOnce();
});

it("uses a date picker and preserves a date-time offset in the typed condition", async () => {
  const save = vi.fn();
  const invoke: Invoke = async <T,>() => null as T;
  await act(async () => root.render(<DatabaseFilterSheet initial={{ kind: "condition", column: "d", op: "is", value: "2024-02-01T14:30:00+02:00" }} columns={[{ id: "d", name: "Date", type: "date", config: {} }]} operators={{ date: ["is"] }} invoke={withDatabaseActions(invoke)} workspaceId="w" onSave={save} onClose={() => {}} />));
  const picker = host.querySelector<HTMLInputElement>('input[aria-label="Filter date picker"]')!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(picker, "2024-02-10"); picker.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { [...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Apply")!.click(); });
  expect(save).toHaveBeenCalledWith({ kind: "condition", column: "d", op: "is", value: "2024-02-10T14:30:00+02:00" });
});

it("saves relative ranges in the host's format", async () => {
  const save = vi.fn();
  const invoke: Invoke = async <T,>() => null as T;
  await act(async () => root.render(<DatabaseFilterSheet initial={{ kind: "condition", column: "d", op: "is", value: "2024-01-01" }} columns={[{ id: "d", name: "Date", type: "date", config: {} }]} operators={{ date: ["is", "relative"] }} invoke={withDatabaseActions(invoke)} workspaceId="w" onSave={save} onClose={() => {}} />));
  const select = async (label: string, value: string) => { const input = host.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!; await act(async () => { input.value = value; input.dispatchEvent(new Event("change", { bubbles: true })); }); };
  await select("Filter operator", "relative");
  expect(host.querySelector<HTMLSelectElement>('select[aria-label="Relative date range"]')!.value).toBe("today");
  await select("Relative date range", "nextDays");
  const days = host.querySelector<HTMLInputElement>('input[aria-label="Number of days"]')!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(days, "7"); days.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { [...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Apply")!.click(); });
  expect(save).toHaveBeenLastCalledWith({ kind: "condition", column: "d", op: "relative", value: "nextDays:7" });
  await select("Relative date range", "thisWeek");
  await act(async () => { [...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Apply")!.click(); });
  expect(save).toHaveBeenLastCalledWith({ kind: "condition", column: "d", op: "relative", value: "thisWeek" });
});

it("saves between bounds as an object and uses a single bound for on-or-after", async () => {
  const save = vi.fn();
  const invoke: Invoke = async <T,>() => null as T;
  await act(async () => root.render(<DatabaseFilterSheet initial={{ kind: "condition", column: "d", op: "is", value: "2024-01-01" }} columns={[{ id: "d", name: "Date", type: "date", config: {} }]} operators={{ date: ["is", "between", "onOrAfter"] }} invoke={withDatabaseActions(invoke)} workspaceId="w" onSave={save} onClose={() => {}} />));
  const operator = host.querySelector<HTMLSelectElement>('select[aria-label="Filter operator"]')!;
  await act(async () => { operator.value = "between"; operator.dispatchEvent(new Event("change", { bubbles: true })); });
  const enter = async (label: string, value: string) => { const input = host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!; await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true })); }); };
  await enter("Filter date", "2024-01-01"); await enter("Filter end date", "2024-01-31");
  await act(async () => { [...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Apply")!.click(); });
  expect(save).toHaveBeenLastCalledWith({ kind: "condition", column: "d", op: "between", value: { start: "2024-01-01", end: "2024-01-31" } });
  await act(async () => { operator.value = "onOrAfter"; operator.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(host.querySelector('input[aria-label="Filter end date"]')).toBeNull();
  await enter("Filter date", "2024-02-01");
  await act(async () => { [...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Apply")!.click(); });
  expect(save).toHaveBeenLastCalledWith({ kind: "condition", column: "d", op: "onOrAfter", value: "2024-02-01" });
});
