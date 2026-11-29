// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { DatabaseColumnSheet } from "./DatabaseColumnSheet";
vi.mock("./GlobalDrawer", () => ({ GlobalDrawer: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const host = document.createElement("div"); document.body.appendChild(host);
const root = createRoot(host);
afterEach(async () => { await act(async () => root.render(null)); });
const input = (label: string) => host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
function setValue(element: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(element, value);
  element.dispatchEvent(new Event("input", { bubbles: true }));
}
it("renames, recolors and reorders options without changing their identities", async () => {
  const save = vi.fn(async () => {}), close = vi.fn();
  await act(async () => root.render(<DatabaseColumnSheet initial={{ id: "c", name: "Status", type: "select", config: { options: [{ id: "a", name: "Ready", color: "gray" }, { id: "b", name: "Done", color: "blue" }] } }} creating={false} titleColumn="title" onSave={save} onDelete={async () => {}} onClose={close} />));
  await act(async () => { setValue(input("Option 1 name"), "Started"); });
  await act(async () => { const color = host.querySelector<HTMLSelectElement>('select[aria-label="Option 1 colour"]')!; color.value = "green"; color.dispatchEvent(new Event("change", { bubbles: true })); });
  await act(async () => { host.querySelector<HTMLButtonElement>('button[aria-label="Move Started down"]')!.click(); });
  await act(async () => { host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  expect(save).toHaveBeenCalledWith({ id: "c", name: "Status", type: "select", config: { options: [{ id: "b", name: "Done", color: "blue" }, { id: "a", name: "Started", color: "green" }] } });
  expect(close).toHaveBeenCalled();
});
it("prevents changing or deleting the title column", async () => {
  await act(async () => root.render(<DatabaseColumnSheet initial={{ id: "title", name: "Title", type: "title", config: {} }} creating={false} titleColumn="title" onSave={async () => {}} onDelete={async () => {}} onClose={() => {}} />));
  expect(host.querySelector<HTMLSelectElement>('select[aria-label="Column type"]')!.disabled).toBe(true);
  expect(host.textContent).not.toContain("Delete column");
});
it("configures a subject lookup as a custom property", async () => {
  const save = vi.fn(async () => {});
  await act(async () => root.render(<DatabaseColumnSheet initial={{ id: "lookup", name: "Status", type: "lookup", config: { field: "title" } }} creating={false} titleColumn="title" onSave={save} onDelete={async () => {}} onClose={() => {}} />));
  await act(async () => { const select = host.querySelector<HTMLSelectElement>('select[aria-label="Subject field"]')!; select.value = "$property"; select.dispatchEvent(new Event("change", { bubbles: true })); });
  await act(async () => { setValue(input("Property name"), "readingStatus"); });
  await act(async () => { host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  expect(save).toHaveBeenCalledWith({ id: "lookup", name: "Status", type: "lookup", config: { property: "readingStatus" } });
});
