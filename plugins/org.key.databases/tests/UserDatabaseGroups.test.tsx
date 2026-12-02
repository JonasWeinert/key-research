// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import UserDatabasePage from "../ui/UserDatabasePage";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { withDatabaseActions } from "../../../apps/key-office/apps/key/src/renderer/database-specimen-actions";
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
    if (command === "store_database_window") return { revision, total: 2, groups: [{ key: "Ready", value: "Ready", offset: 0, count: 2 }], resolvedRefs: [], rows: ["First", "Second"].map((title, index) => ({ id: index ? "target" : "r0", rank: index ? "B" : "A", subject: null, cells: { title }, revision: 1, createdAt: 0, updatedAt: 0, parentId: null, depth: 0, childCount: 0, childDone: 0, context: false })) } as T;
    if (command === "store_database_row_position") return 1 as T;
    if (command === "store_database_apply") {
      for (const operation of args!.ops as { type: string; view: Record<string, unknown> }[]) if (operation.type === "updateView") views = views.map(view => view.id === operation.view.id ? operation.view : view);
      return { revision: ++revision, rows: [], deletedRowIds: [], entry: null } as T;
    }
    throw Error(command);
  };
  const on = () => () => {};
  const record = { id: "db", kind: "database", title: "Table", body: "", revision: 1, properties: { table: true } };
  const render = (reveal?: { rowId: string; token: string }) => <UserDatabasePage record={record} workspaceId="w" invoke={withDatabaseActions(invoke)} on={on} visible reveal={reveal} />;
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

it("labels and collapses anchored relation groups separately", async () => {
  let view: Record<string, unknown> = { id: "one", name: "One", group: "relation", columns: [] };
  const refs = ["a", "b"].map(anchor => ({ kind: "record", id: "db2", anchor: `row:${anchor}`, title: "Tasks", anchorLabel: anchor.toUpperCase(), exists: true }));
  const invoke: Invoke = async <T,>(command: string, args?: Record<string, unknown>) => {
    if (command === "store_database_operators") return {} as T;
    if (command === "store_database_open") return { revision: 1, rowCount: 2, schema: { columns: [{ id: "title", name: "Title", type: "title", config: {} }, { id: "relation", name: "Related", type: "relation", config: {} }], titleColumn: "title", views: [view] } } as T;
    if (command === "store_database_window") return { revision: 1, total: 2, groups: refs.map((ref, index) => ({ key: `record:db2#${ref.anchor}`, value: { kind: ref.kind, id: ref.id, anchor: ref.anchor }, offset: index, count: 1 })), resolvedRefs: refs, rows: refs.map((_, index) => ({ id: `r${index}`, rank: `${index}`, subject: null, cells: { title: `Row ${index}` }, revision: 1, createdAt: 0, updatedAt: 0, parentId: null, depth: 0, childCount: 0, childDone: 0, context: false })) } as T;
    if (command === "store_database_apply") { view = (args!.ops as { view: Record<string, unknown> }[])[0].view; return { revision: 1, rows: [], deletedRowIds: [], entry: null } as T; }
    throw Error(command);
  };
  const record = { id: "db", kind: "database", title: "Table", body: "", revision: 1, properties: { table: true } };
  await act(async () => { root.render(<UserDatabasePage record={record} workspaceId="w" invoke={withDatabaseActions(invoke)} on={() => () => {}} visible />); await new Promise(resolve => setTimeout(resolve, 20)); });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
  const button = (label: string) => [...host.querySelectorAll("button")].find(item => item.textContent?.includes(label))!;
  expect(button("Tasks · A").getAttribute("aria-expanded")).toBe("true");
  expect(button("Tasks · B").getAttribute("aria-expanded")).toBe("true");
  await act(async () => { button("Tasks · A").click(); await new Promise(resolve => setTimeout(resolve, 10)); });
  expect(button("Tasks · A").getAttribute("aria-expanded")).toBe("false");
  expect(button("Tasks · B").getAttribute("aria-expanded")).toBe("true");
});
