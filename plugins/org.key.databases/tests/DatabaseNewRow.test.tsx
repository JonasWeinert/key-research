// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { DatabaseNewRow } from "../ui/DatabaseNewRow";
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const host = document.createElement("div"); document.body.appendChild(host); const root = createRoot(host);
afterEach(async () => { await act(async () => root.render(null)); });
it("does not steal focus from another control when the pane becomes active", async () => {
  const outside = document.createElement("input"); document.body.appendChild(outside); outside.focus();
  await act(async () => root.render(<DatabaseNewRow empty focused onCreate={() => {}} onAddFromLibrary={() => {}} />));
  expect(document.activeElement).toBe(outside);
  outside.remove();
});
it("creates only one row when composition ends", async () => {
  const create = vi.fn();
  await act(async () => root.render(<DatabaseNewRow empty focused onCreate={create} onAddFromLibrary={() => {}} />));
  const input = host.querySelector("input")!;
  await act(async () => { input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "語"); input.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(create).not.toHaveBeenCalled();
  await act(async () => { input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "語" })); input.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(create).toHaveBeenCalledTimes(1);
  expect(create).toHaveBeenCalledWith("語");
});
it("offers adding from the library from the new row menu", async () => {
  const add = vi.fn();
  await act(async () => root.render(<DatabaseNewRow empty={false} focused onCreate={() => {}} onAddFromLibrary={add} />));
  await act(async () => { host.querySelector<HTMLButtonElement>('[aria-label="New row options"]')!.click(); });
  const item = document.querySelector<HTMLButtonElement>('[role="menuitem"]')!;
  expect(item.textContent).toBe("Add from library…");
  await act(async () => item.click());
  expect(add).toHaveBeenCalledOnce();
});
it("allows retrying when the first row could not be added", async () => {
  const create = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  await act(async () => root.render(<DatabaseNewRow empty focused onCreate={create} onAddFromLibrary={() => {}} />));
  const input = host.querySelector("input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "A");
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await Promise.resolve();
  });
  await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
  expect(create).toHaveBeenCalledTimes(2);
  expect(create).toHaveBeenLastCalledWith("A");
});
