// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import UserDatabasePage from "../ui/UserDatabasePage";
import { withDatabaseActions } from "../../../apps/key-office/apps/key/src/renderer/database-specimen-actions";

const scroll = vi.hoisted(() => vi.fn());
vi.mock("../../../apps/key-office/apps/key/src/renderer/DatabaseView", async () => {
  const React = await import("react");
  return {
    DatabaseView: React.forwardRef(function View({ range, rowAttrs }: any, ref: any) {
      React.useImperativeHandle(ref, () => ({ scrollToIndex: scroll }));
      const row = range.rowAt(320);
      return <div data-testid="revealed" {...(row ? rowAttrs(row) : {})}>{row?.id}</div>;
    }),
    DatabaseColumnMenu: () => null, DatabaseSortMenu: () => null, DatabaseGroupMenu: () => null,
  };
});
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const host = document.createElement("div"); document.body.appendChild(host); const root = createRoot(host);
afterEach(async () => { await act(async () => root.render(null)); scroll.mockReset(); });
it("reveals a filtered-out row in a temporary all-rows view and supports repeated links", async () => {
  const positions: Record<string, unknown>[] = [];
  const invoke: Invoke = async <T,>(command: string, args?: Record<string, unknown>) => {
    if (command === "store_database_operators") return {} as T;
    if (command === "store_database_open") return { revision: 1, rowCount: 500, schema: { columns: [{ id: "title", name: "Title", type: "title", config: {} }], titleColumn: "title", views: [{ id: "v", name: "Filtered", filter: { kind: "condition", column: "title", op: "is", value: "other" } }] } } as T;
    if (command === "store_database_row_position") { positions.push(args!); return (Object.keys(args!.view as object).length ? null : 320) as T; }
    if (command === "store_database_window") {
      const offset = args!.offset as number;
      return { revision: 1, total: 500, groups: [], resolvedRefs: [], rows: Array.from({ length: 200 }, (_, i) => ({ id: offset + i === 320 ? "target" : `r${offset+i}`, rank: "A", subject: null, cells: {}, revision: 1, createdAt: 0, updatedAt: 0, parentId: null, depth: 0, childCount: 0, childDone: 0, context: false })) } as T;
    }
    throw new Error(command);
  };
  const on = () => () => {};
  const record = { id: "db", kind: "database", title: "Table", body: "", revision: 1, properties: { table: true } };
  const render = (token: string) => <UserDatabasePage record={record} workspaceId="w" invoke={withDatabaseActions(invoke)} on={on} visible reveal={{ rowId: "target", token }} />;
  await act(async () => { root.render(render("first")); await new Promise(resolve => setTimeout(resolve, 30)); });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });
  expect((positions[0].view as { filter?: unknown }).filter).toBeTruthy();
  expect(positions.some(args => Object.keys(args.view as object).length === 0)).toBe(true);
  expect(host.textContent).toContain("Showing all rows");
  expect(host.querySelector('[data-testid="revealed"]')?.getAttribute("data-linked-row")).toBe("true");
  expect(scroll).toHaveBeenCalledWith(320);
  scroll.mockClear();
  await act(async () => { root.render(render("second")); await new Promise(resolve => setTimeout(resolve, 10)); });
  expect(scroll).toHaveBeenCalledWith(320);
  await act(async () => { [...host.querySelectorAll("button")].find(button => button.textContent === "Return to view")!.click(); await new Promise(resolve => setTimeout(resolve, 10)); });
  expect(host.textContent).not.toContain("Showing all rows");
});
