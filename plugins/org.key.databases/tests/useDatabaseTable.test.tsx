// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { useDatabaseTable } from "../ui/useDatabaseTable";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { withDatabaseActions } from "../../../apps/key-office/apps/key/src/renderer/database-specimen-actions";
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("loads the saved view, selects host rows across windows, and saves view changes", async () => {
  let revision = 1;
  let saved: Record<string, unknown> = { id: "v", name: "View", group: null, columns: [] };
  const calls: { command: string; args?: Record<string, unknown> }[] = [];
  const invoke: Invoke = async <T,>(command: string, args?: Record<string, unknown>) => {
    calls.push({ command, args });
    if (command === "store_database_operators") return {} as T;
    if (command === "store_database_open") return { revision, rowCount: 250, schema: { titleColumn: "title", columns: [{ id: "title", name: "Title", type: "title", config: {} }], views: [saved] } } as T;
    if (command === "store_database_window") return { revision, total: 250, groups: [], rows: [], resolvedRefs: [] } as T;
    if (command === "store_database_row_ids") return { revision, ids: ["r199", "r200", "r201"] } as T;
    if (command === "store_database_apply") { saved = (args!.ops as { view: Record<string, unknown> }[])[0].view; return { revision: ++revision, rows: [], deletedRowIds: [], entry: null } as T; }
    throw Error(command);
  };
  const on = () => () => {};
  const reportError = vi.fn();
  function Harness() {
    const table = useDatabaseTable({ databaseId: "db", workspaceId: "w", invoke: withDatabaseActions(invoke), on, focused: true, reportError });
    return <><div>{table.savedView?.name as string}:{[...table.selected.keys()].join(",")}</div><button onClick={() => table.selectRange(199, 201)}>Select</button><button onClick={() => table.updateView({ group: "title" })}>Group</button></>;
  }
  const host = document.createElement("div"); document.body.appendChild(host); const root = createRoot(host);
  const flush = () => new Promise(resolve => setTimeout(resolve, 10));
  await act(async () => { root.render(<Harness />); await flush(); });
  await act(async () => { await flush(); });
  expect(host.textContent).toContain("View:");
  await act(async () => { host.querySelectorAll("button")[0].click(); await flush(); });
  expect(host.textContent).toContain("r199,r200,r201");
  expect(calls.find(call => call.command === "store_database_row_ids")?.args).toMatchObject({ offset: 199, limit: 3 });
  await act(async () => { host.querySelectorAll("button")[1].click(); await flush(); });
  expect(saved.group).toBe("title");
  expect(reportError).not.toHaveBeenCalled();
  await act(async () => root.unmount()); host.remove();
});
