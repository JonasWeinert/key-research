// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { DatabaseOptionsSheet } from "../ui/DatabaseOptionsSheet";
vi.mock("../../../apps/key-office/apps/key/src/renderer/GlobalDrawer", () => ({ GlobalDrawer: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("../../../apps/key-office/apps/key/src/renderer/database-client", async (original) => ({
  ...await original<object>(),
  databaseCommands: () => ({
    container: async (id: string) => ({ container: { id, title: "CRM" }, databases: [{ id: "people", title: "People" }, { id: "deals", title: "Deals" }] }),
  }),
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** B1: a column's settings make it a unique key, and a relation links to a table of the
 *  database's container (its own table left out), or back to any item. */
it("makes a unique key and points a relation at a table in this container", async () => {
  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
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
  await act(async () => root.unmount()); host.remove();
});
