// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { DatabaseLayoutSheet } from "../ui/DatabaseLayoutSheet";
vi.mock("../../../apps/key-office/apps/key/src/renderer/GlobalDrawer", () => ({ GlobalDrawer: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("saves gallery options without losing the view or its other layout settings", async () => {
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host);
  const save = vi.fn(async () => {});
  const view = { id: "v", name: "Tasks", layout: "list", filter: { kind: "condition" }, sorts: [{ column: "status" }], options: { list: { properties: ["status"] } } };
  await act(async () => root.render(<DatabaseLayoutSheet view={view} columns={[{ id: "title", name: "Title", type: "title", config: {} }, { id: "status", name: "Status", type: "text", config: {} }]} titleColumn="title" onSave={save} onClose={() => {}} />));
  await act(async () => { const select = document.querySelector<HTMLSelectElement>('[aria-label="Layout"]')!; select.value = "gallery"; select.dispatchEvent(new Event("change", { bubbles: true })); });
  await act(async () => { document.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click(); });
  await act(async () => { const select = document.querySelector<HTMLSelectElement>('[aria-label="Card size"]')!; select.value = "large"; select.dispatchEvent(new Event("change", { bubbles: true })); });
  await act(async () => { document.querySelector<HTMLFormElement>('form')!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  expect(save).toHaveBeenCalledWith({ ...view, layout: "gallery", options: { list: { properties: ["status"] }, gallery: { properties: ["status"], size: "large" } } });
  await act(async () => root.unmount()); host.remove();
});
