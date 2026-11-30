// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { DatabaseRollupSheet } from "./DatabaseRollupSheet";
import type { DatabaseSchema } from "./database-client";
import type { Invoke } from "./library-api";
vi.mock("./GlobalDrawer", () => ({ GlobalDrawer: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
it("loads related fields and saves the selected contract configuration", async () => {
  const schema: DatabaseSchema = { titleColumn: "title", views: [], columns: [
    { id: "title", name: "Title", type: "title", config: {} },
    { id: "rel", name: "Projects", type: "relation", config: { targetDatabase: "projects" } },
  ] };
  const invoke: Invoke = async <T,>(command: string, args?: Record<string, unknown>) => {
    expect(command).toBe("store_database_open"); expect(args).toEqual({ databaseId: "projects" });
    return { schema: { columns: [{ id: "cost", name: "Cost", type: "number", config: {} }], titleColumn: "title", views: [] }, revision: 1, rowCount: 0 } as T;
  };
  const onSave = vi.fn(); const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
  await act(async () => { root.render(<DatabaseRollupSheet column={{ id: "roll", name: "Rollup", type: "rollup", config: {} }} schema={schema} databaseId="db" invoke={invoke} workspaceId="w" onSave={onSave} onClose={vi.fn()} />); });
  const change = async (label: string, value: string) => { const select = host.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!; await act(async () => { select.value = value; select.dispatchEvent(new Event("change", { bubbles: true })); }); };
  await change("Relation", "rel"); await change("Field", "cost"); await change("Function", "sum");
  await act(async () => { host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  expect(onSave).toHaveBeenCalledWith({ id: "roll", name: "Rollup", type: "rollup", config: { relation: "rel", field: "cost", fn: "sum" } });
  await act(async () => root.unmount()); host.remove();
});
