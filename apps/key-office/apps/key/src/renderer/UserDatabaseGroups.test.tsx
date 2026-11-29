// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import UserDatabasePage from "./UserDatabasePage";
import type { Invoke } from "./library-api";
const scroll = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-virtual", () => ({ useVirtualizer: ({ count }: { count: number }) => ({ getVirtualItems: () => Array.from({ length: Math.min(count, 4) }, (_, index) => ({ index, key: index, start: index * 34 })), getTotalSize: () => count * 34, scrollToIndex: scroll, measure: () => {} }) }));
class Observer { observe() {} disconnect() {} }
vi.stubGlobal("ResizeObserver", Observer);
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const host = document.createElement("div"); document.body.appendChild(host); const root = createRoot(host);
afterEach(async () => { await act(async () => root.render(null)); scroll.mockReset(); });
it("persists each view's group state and expands a collapsed backlink target", async () => {
  let revision = 1;
  let views: Record<string, unknown>[] = [{ id: "one", name: "One", group: "status", columns: [] }, { id: "two", name: "Two", group: "status", columns: [] }];
  const invoke: Invoke = async <T,>(command: string, args?: Record<string, unknown>) => {
    if (command === "store_database_operators") return {} as T;
    if (command === "store_database_open") return { revision, rowCount: 2, schema: { columns: [{ id: "title", name: "Title", type: "title", config: {} }, { id: "status", name: "Status", type: "text", config: {} }], titleColumn: "title", views } } as T;
    if (command === "store_database_window") return { revision, total: 2, groups: [{ value: "Ready", offset: 0, count: 2 }], resolvedRefs: [], rows: [{ id: "r0", rank: "A", cells: { title: "First" } }, { id: "target", rank: "B", cells: { title: "Second" } }] } as T;
    if (command === "store_database_row_position") return 1 as T;
    if (command === "store_database_apply") {
      for (const operation of args!.ops as { type: string; view: Record<string, unknown> }[]) if (operation.type === "updateView") views = views.map(view => view.id === operation.view.id ? operation.view : view);
      return { revision: ++revision, rows: [], deletedRowIds: [], entry: null } as T;
    }
    throw Error(command);
  };
  const on = () => () => {};
  const record = { id: "db", kind: "database", title: "Table", body: "", revision: 1, properties: { table: true } };
  const render = (reveal?: { rowId: string; token: string }) => <UserDatabasePage record={record} workspaceId="w" invoke={invoke} on={on} visible reveal={reveal} />;
  const flush = () => new Promise(resolve => setTimeout(resolve, 10));
  const button = (text: string) => [...host.querySelectorAll("button")].find(item => item.textContent?.includes(text))!;
  await act(async () => { root.render(render()); await flush(); });
  await act(async () => { await flush(); });
  expect(button("Ready").getAttribute("aria-expanded")).toBe("true");
  await act(async () => { button("Ready").click(); await flush(); });
  expect((views[0].collapsedGroups as Record<string, string[]>).status).toEqual(['value:"Ready"']);
  expect(button("Ready").getAttribute("aria-expanded")).toBe("false");
  await act(async () => { button("Two").click(); await flush(); });
  expect(button("Ready").getAttribute("aria-expanded")).toBe("true");
  await act(async () => { button("One").click(); await flush(); });
  expect(button("Ready").getAttribute("aria-expanded")).toBe("false");
  await act(async () => { root.render(render({ rowId: "target", token: "link" })); await flush(); });
  await act(async () => { await flush(); });
  expect(button("Ready").getAttribute("aria-expanded")).toBe("true");
  expect((views[0].collapsedGroups as Record<string, string[]>).status).toEqual([]);
  expect(scroll).toHaveBeenCalledWith(1, { align: "auto" });
});
