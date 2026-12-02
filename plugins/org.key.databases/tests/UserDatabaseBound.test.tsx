// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import UserDatabasePage from "../ui/UserDatabasePage";
import type { DatabaseRef } from "../../../apps/key-office/apps/key/src/renderer/database-client";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { withDatabaseActions } from "../../../apps/key-office/apps/key/src/renderer/database-specimen-actions";
vi.mock("../../../apps/key-office/apps/key/src/renderer/DatabaseView", () => ({ DatabaseView: () => null, DatabaseColumnMenu: () => null, DatabaseSortMenu: () => null, DatabaseGroupMenu: () => null, ContextMenu: ({ children, onClose }: { children: (close: () => void) => React.ReactNode; onClose: () => void }) => children(onClose) }));
vi.mock("../ui/DatabaseBoundSheet", () => ({ DatabaseBoundSheet: ({ onSave }: { onSave: (subjects: DatabaseRef[]) => Promise<void> }) => <button onClick={() => void onSave([{ kind: "source", id: "s" }])}>Choose source</button> }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const host = document.createElement("div"); document.body.appendChild(host); const root = createRoot(host);
afterEach(async () => { await act(async () => root.render(null)); });
it("adds a selected library item as a bound row", async () => {
  const calls: { command: string; args?: Record<string, unknown> }[] = [];
  const invoke: Invoke = async <T,>(command: string, args?: Record<string, unknown>) => {
    calls.push({ command, args });
    if (command === "store_database_operators") return { title: ["is"] } as T;
    if (command === "store_database_open") return { revision: 1, rowCount: 0, schema: { columns: [{ id: "title", name: "Title", type: "title", config: {} }], titleColumn: "title", views: [{ id: "all", name: "All", columns: [] }] } } as T;
    if (command === "store_database_window") return { revision: 1, rows: [], total: 0, groups: [], resolvedRefs: [] } as T;
    if (command === "store_database_rank_between") return "U" as T;
    if (command === "store_database_apply") return { revision: 1, rows: [], deletedRowIds: [], entry: null } as T;
    throw Error(command);
  };
  const on = () => () => {};
  await act(async () => { root.render(<UserDatabasePage record={{ id: "db", kind: "database", title: "Table", body: "", properties: { table: true }, revision: 1 }} invoke={withDatabaseActions(invoke)} workspaceId="w" on={on} visible />); await new Promise(resolve => setTimeout(resolve, 0)); });
  const click = (text: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === text)!.click();
  await act(async () => { host.querySelector<HTMLButtonElement>('[aria-label="Database options"]')!.click(); });
  await act(async () => { click("Add from library…"); });
  await act(async () => { click("Choose source"); await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(calls.find(call => call.command === "store_database_apply")?.args?.ops).toEqual([{ type: "addRow", rowId: expect.stringMatching(/^r_/), rank: "U", subject: { kind: "source", id: "s" } }]);
});
