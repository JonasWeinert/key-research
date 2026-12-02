// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { DatabaseCalendar } from "../ui/DatabaseCalendar";
import type { DatabaseWindowRow } from "../../../apps/key-office/apps/key/src/renderer/database-client";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
const row = (id: string, date: unknown): DatabaseWindowRow => ({ id, rank: id, subject: null, cells: { title: id, date }, revision: 1, createdAt: 0, updatedAt: 0, parentId: null, depth: 0, childCount: 0, childDone: 0, context: false });

it("places spans, opens and moves rows, and adds on a chosen day", async () => {
  const host = document.createElement("div"); document.body.appendChild(host); const root = createRoot(host);
  const span = row("Span", { start: "2024-02-28", end: "2024-03-01" }), undated = row("Undated", null);
  const onAdd = vi.fn(), onMove = vi.fn(), onOpen = vi.fn(), onAnchor = vi.fn(), onMode = vi.fn();
  await act(async () => root.render(<DatabaseCalendar anchor="2024-02-10" mode="month" dateColumn="date" titleColumn="title" rows={[span]} undated={[undated]} onAdd={onAdd} onMove={onMove} onOpen={onOpen} onAnchor={onAnchor} onMode={onMode} />));
  expect(host.querySelectorAll("[data-date]")).toHaveLength(35);
  const day = (value: string) => host.querySelector(`[data-date="${value}"]`) as HTMLElement;
  const segment = host.querySelector<HTMLElement>(".key-db-calendar-segment")!;
  expect(host.querySelectorAll(".key-db-calendar-segment")).toHaveLength(1);
  expect(segment.style.gridColumn).toBe("3 / 6");
  expect(segment.textContent).toContain("Span");
  expect(day("2024-03-02").textContent).not.toContain("Span");
  expect(host.querySelector('[aria-label="No date"]')?.textContent).toContain("Undated");
  await act(async () => { (day("2024-02-29").querySelector('[aria-label="Add row on 2024-02-29"]') as HTMLButtonElement).click(); (segment.querySelector('.key-db-calendar-card') as HTMLButtonElement).click(); });
  expect(onAdd).toHaveBeenCalledWith("2024-02-29"); expect(onOpen).toHaveBeenCalledWith(span);
  const transfer = { effectAllowed: "", dropEffect: "", setData: vi.fn() };
  const drag = (target: Element, type: string) => { const event = new Event(type, { bubbles: true, cancelable: true }); Object.defineProperty(event, "dataTransfer", { value: transfer }); target.dispatchEvent(event); };
  await act(async () => { drag(segment.querySelector('.key-db-calendar-card')!, "dragstart"); drag(day("2024-03-02"), "dragover"); drag(day("2024-03-02"), "drop"); });
  expect(onMove).toHaveBeenCalledWith(span, "2024-03-02", "2024-02-28");
  await act(async () => { (host.querySelector('[aria-label="Previous period"]') as HTMLButtonElement).click(); [...host.querySelectorAll("button")].find(button => button.textContent === "Week")!.click(); });
  expect(onAnchor).toHaveBeenCalledWith("2024-01-10"); expect(onMode).toHaveBeenCalledWith("week");
  await act(async () => { drag(host.querySelector('[aria-label="No date"] .key-db-calendar-card')!, "dragstart"); drag(day("2024-03-02"), "drop"); });
  expect(onMove).toHaveBeenCalledWith(undated, "2024-03-02", undefined);
  await act(async () => root.render(<DatabaseCalendar anchor="2024-02-29" mode="week" dateColumn="date" titleColumn="title" rows={[span]} undated={[]} onAdd={onAdd} onMove={onMove} onOpen={onOpen} onAnchor={onAnchor} onMode={onMode} />));
  expect(host.querySelectorAll("[data-date]")).toHaveLength(7);
  expect(day("2024-02-26")).not.toBeNull();
  expect(day("2024-03-03")).not.toBeNull();
  await act(async () => root.unmount()); host.remove();
});

it("shows overflow in a day popover instead of clipping rows", async () => {
  const host = document.createElement("div"); document.body.appendChild(host); const root = createRoot(host);
  const onOpen = vi.fn();
  const rows = Array.from({ length: 7 }, (_, index) => row(`Row ${index}`, "2024-02-28"));
  await act(async () => root.render(<DatabaseCalendar anchor="2024-02-10" mode="month" dateColumn="date" titleColumn="title" rows={rows} undated={[]} onAdd={() => {}} onMove={() => {}} onOpen={onOpen} onAnchor={() => {}} onMode={() => {}} />));
  const more = host.querySelector<HTMLButtonElement>('[data-date="2024-02-28"] .key-db-calendar-more')!;
  expect(more.textContent).toBe("+3 more");
  await act(async () => more.click());
  expect(document.querySelector('[role="dialog"][aria-label="Rows on 2024-02-28"]')?.textContent).toContain("Row 6");
  await act(async () => { [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(button => button.textContent === "Row 6")!.click(); });
  expect(onOpen).toHaveBeenCalledWith(rows[6]);
  await act(async () => root.unmount()); host.remove();
});
