// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { DatabaseOptionsSheet } from "../ui/DatabaseOptionsSheet";
vi.mock("../../../apps/key-office/apps/key/src/renderer/GlobalDrawer", () => ({ GlobalDrawer: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("../../../apps/key-office/apps/key/src/renderer/database-client", async (original) => ({
  ...await original<object>(),
  databaseCommands: () => ({
    container: async (id: string) => ({ container: { id, title: "CRM" }, databases: [{ id: "people", title: "People" }, { id: "deals", title: "Deals" }] }),
  }),
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const host = document.createElement("div"); document.body.appendChild(host); const root = createRoot(host);
afterEach(async () => { await act(async () => root.render(null)); });
it("preserves option identities while renaming, recolouring and reordering", async () => {
  const save = vi.fn(async () => {}), close = vi.fn();
  const column = { id: "c", name: "Status", type: "select", config: { options: [{ id: "a", name: "Ready", color: "gray" }, { id: "b", name: "Done", color: "blue" }] } };
  await act(async () => root.render(<DatabaseOptionsSheet column={column} onSave={save} onClose={close} />));
  const input = host.querySelector<HTMLInputElement>('input[aria-label="Option 1 name"]')!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Started"); input.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { const select = host.querySelector<HTMLSelectElement>('select[aria-label="Option 1 colour"]')!; select.value = "green"; select.dispatchEvent(new Event("change", { bubbles: true })); });
  await act(async () => { host.querySelector<HTMLButtonElement>('button[aria-label="Move Started down"]')!.click(); });
  await act(async () => { host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  expect(save).toHaveBeenCalledWith({ ...column, config: { options: [{ id: "b", name: "Done", color: "blue" }, { id: "a", name: "Started", color: "green" }] } });
  expect(close).toHaveBeenCalledOnce();
});
it("closes without waiting for the options write", async () => {
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  const close = vi.fn();
  await act(async () => root.render(<DatabaseOptionsSheet column={{ id: "c", name: "Status", type: "select", config: {} }} onSave={() => pending} onClose={close} />));
  await act(async () => { host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  expect(close).toHaveBeenCalledOnce();
  await act(async () => finish());
});

/** B1: a column's settings make it a unique key, and a relation links to a table of the
 *  database's container (its own table left out), or back to any item. */
it("makes a unique key and points a relation at a table in this container", async () => {
  const render = async (column: Parameters<typeof DatabaseOptionsSheet>[0]["column"], onSave: (c: unknown) => Promise<void>) => {
    await act(async () => { root.render(<DatabaseOptionsSheet key={column.id} column={column} workspaceId="w" databaseId="deals" containerId="crm" onSave={onSave as never} onClose={vi.fn()} />); });
  };
  const submit = async () => act(async () => { host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });

  const saved = vi.fn(async () => {});
  await render({ id: "email", name: "Email", type: "text", config: {} }, saved);
  expect(host.textContent).toContain("Email settings");
  expect(host.querySelector('[aria-label="New option"]')).toBeNull();
  await act(async () => { host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click(); });
  await submit();
  expect(saved).toHaveBeenCalledWith({ id: "email", name: "Email", type: "text", config: { unique: true } });

  const linked = vi.fn(async () => {});
  await render({ id: "who", name: "Contact", type: "relation", config: {} }, linked);
  const select = host.querySelector<HTMLSelectElement>('select[aria-label="Rows from"]')!;
  expect([...select.options].map(option => option.textContent)).toEqual(["Any item in Key", "People (in CRM)"]);
  await act(async () => { select.value = "people"; select.dispatchEvent(new Event("change", { bubbles: true })); });
  await submit();
  expect(linked).toHaveBeenCalledWith({ id: "who", name: "Contact", type: "relation", config: { targetDatabase: "people" } });
  expect(host.querySelector('input[type="checkbox"]')).toBeNull();
});
