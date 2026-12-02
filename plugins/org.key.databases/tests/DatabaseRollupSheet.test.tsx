// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { DatabaseRollupSheet } from "../ui/DatabaseRollupSheet";
import type { DatabaseSchema } from "../../../apps/key-office/apps/key/src/renderer/database-client";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { withDatabaseActions } from "../../../apps/key-office/apps/key/src/renderer/database-specimen-actions";
vi.mock("../../../apps/key-office/apps/key/src/renderer/GlobalDrawer", () => ({ GlobalDrawer: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
it("loads related fields and saves the selected contract configuration", async () => {
  const schema: DatabaseSchema = { titleColumn: "title", views: [], columns: [
    { id: "title", name: "Title", type: "title", config: {} },
    { id: "rel", name: "Projects", type: "relation", config: { targetDatabase: "projects" } },
    { id: "any", name: "Anything", type: "relation", config: {} },
  ] };
  const invoke: Invoke = async <T,>(command: string, args?: Record<string, unknown>) => {
    expect(command).toBe("store_database_rollup_fields");
    expect(args).toEqual({ databaseId: "db", relation: args?.relation });
    return { fields: args?.relation === "rel" ? [{ id: "cost", name: "Cost", type: "number", of: "database" }] : args?.relation === "any" ? [{ id: "year", name: "Year", type: "number", of: "source" }] : [{ id: "title", name: "Title", type: "title", of: "database" }] } as T;
  };
  const onSave = vi.fn(); const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
  await act(async () => { root.render(<DatabaseRollupSheet column={{ id: "roll", name: "Rollup", type: "rollup", config: {} }} schema={schema} databaseId="db" invoke={withDatabaseActions(invoke)} workspaceId="w" onSave={onSave} onClose={vi.fn()} />); });
  const change = async (label: string, value: string) => { const select = host.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!; await act(async () => { select.value = value; select.dispatchEvent(new Event("change", { bubbles: true })); }); };
  await change("Relation", "any");
  expect(host.querySelector<HTMLSelectElement>('select[aria-label="Field"]')?.textContent).toContain("Year");
  await change("Relation", "rel"); await change("Field", "cost"); await change("Function", "sum");
  await act(async () => { host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  expect(onSave).toHaveBeenCalledWith({ id: "roll", name: "Rollup", type: "rollup", config: { relation: "rel", field: "cost", fn: "sum" } });
  await act(async () => root.unmount()); host.remove();
});
