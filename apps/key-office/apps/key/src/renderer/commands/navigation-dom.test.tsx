// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { DatabaseView } from "../DatabaseView";
import { installVim } from "./navigation";
import { readerNavigation } from "./reader-navigation";
vi.mock("@tanstack/react-virtual", () => ({ useVirtualizer: () => ({ getVirtualItems: () => [0, 1, 2].map(index => ({ index, key: index, start: index * 34 })), getTotalSize: () => 102, scrollToIndex: () => {}, measure: () => {} }) }));
vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
afterEach(async () => { await act(async () => root.render(null)); });
it("routes Vim counts, ends and Enter through the real table selection callbacks", async () => {
  const picked = vi.fn(), opened = vi.fn(), commands = vi.fn();
  await act(async () => root.render(<DatabaseView rows={["a", "b", "c"]} rowId={id => id} state={{ layout: "table", columns: [], sorts: [] }} onChange={() => {}} columns={[]} label="Test rows" isSelected={() => false} isFocused={() => false} onPointer={picked} onOpen={opened} renderListRow={id => id} renderCard={id => id} />));
  const list = host.querySelector<HTMLElement>("[role='listbox']")!; list.focus();
  const off = installVim(document, () => true, commands);
  try {
    const press = async (key: string) => act(async () => { list.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
    await press("2"); await press("j"); expect(picked.mock.calls.at(-1)?.[0]).toBe("c");
    await press("g"); await press("g"); expect(picked.mock.calls.at(-1)?.[0]).toBe("a");
    await press("G"); await press("Enter"); expect(opened).toHaveBeenLastCalledWith("c");
    await press(":"); expect(commands).toHaveBeenCalledWith("palette");
    const input = document.createElement("input"); list.append(input); input.focus();
    const event = new KeyboardEvent("keydown", { key: "j", bubbles: true, cancelable: true }); input.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false); expect(picked).toHaveBeenCalledTimes(3);
  } finally { off(); }
});
it("scrolls the reader viewport and refuses editing operators", () => {
  const scrollBy = vi.fn(), scrollTo = vi.fn(), search = vi.fn();
  const adapter = readerNavigation(() => ({ scrollBy, scrollTo, scrollHeight: 3000 }) as unknown as HTMLElement, search);
  expect(adapter.perform({ type: "move", direction: "down", count: 3, extend: false })).toBe(true);
  expect(scrollBy).toHaveBeenCalledWith({ top: 144, left: 0, behavior: "instant" });
  adapter.perform({ type: "edge", end: true, extend: false }); expect(scrollTo).toHaveBeenCalledWith({ top: 3000, behavior: "instant" });
  adapter.perform({ type: "search" }); expect(search).toHaveBeenCalledOnce();
  expect(adapter.perform({ type: "operator", operator: "delete" })).toBe(false);
});

it("leaves native text fields and IME alone even inside a registered view", async () => {
  const element = document.createElement("div"), input = document.createElement("textarea");
  element.append(input); document.body.append(element);
  const { registerNavigation } = await import("./navigation");
  const perform = vi.fn(() => true), offAdapter = registerNavigation(element, { perform });
  const off = installVim(document, () => true, () => {});
  try {
    input.focus();
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "j", bubbles: true, cancelable: true }));
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "d", isComposing: true, bubbles: true }));
    expect(perform).not.toHaveBeenCalled();
  } finally { off(); offAdapter(); element.remove(); }
});
