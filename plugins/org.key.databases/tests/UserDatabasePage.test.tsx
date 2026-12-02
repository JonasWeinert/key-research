// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import UserDatabasePage from "../ui/UserDatabasePage";
import { withDatabaseActions } from "../../../apps/key-office/apps/key/src/renderer/database-specimen-actions";

const status = vi.hoisted(() => vi.fn());
vi.mock("../../../apps/key-office/apps/key/src/renderer/status-bar", () => ({ useStatusItems: status }));
vi.mock("../../../apps/key-office/apps/key/src/renderer/DatabaseView", () => ({ DatabaseView: ({ range, onRange }: { range: { rowAt: (index: number) => { id: string } | undefined }; onRange: (first: number, last: number) => void }) => <div data-testid="rows">{range.rowAt(0)?.id}<button onClick={() => onRange(45_000, 45_019)}>Scroll</button>{range.rowAt(45_000)?.id}</div> }));
const host = document.createElement("div");
document.body.appendChild(host);
const root = createRoot(host);
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(async () => { await act(async () => root.render(null)); });

describe("table database page", () => {
  it("opens the marked database schema and displays the first window", async () => {
    const calls: string[] = [];
    const invoke: Invoke = async <T,>(command: string) => {
      calls.push(command);
      if (command === "store_database_operators") return { title: ["is", "contains"], text: ["is", "contains"] } as T;
    if (command === "store_database_open") return { revision: 1, rowCount: 1, schema: { columns: [{ id: "title", name: "Title", type: "title", config: {} }], titleColumn: "title", views: [] } } as T;
      if (command === "store_database_window") return { revision: 1, rows: [{ id: "row", rank: "A", subject: null, cells: { title: "Example" }, revision: 1, createdAt: 0, updatedAt: 0, parentId: null, depth: 0, childCount: 0, childDone: 0, context: false }], groups: [], total: 1, resolvedRefs: [] } as T;
      throw new Error(command);
    };
    const on = () => () => {};
    await act(async () => {
      root.render(<UserDatabasePage viewId="pane" record={{ id: "db", kind: "database", title: "Table", body: "", revision: 1, properties: { table: true } }} workspaceId="w" invoke={withDatabaseActions(invoke)} on={on} visible />);
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(status).toHaveBeenLastCalledWith("pane", [{ id: "database-rows", label: "1 row", text: true, priority: 35 }]);
    expect(host.textContent).not.toContain("1 row");
    expect(host.textContent).toContain("row");
    expect(calls).toContain("store_database_open");
    expect(calls).toContain("store_database_window");
  });
  it("requests visible priority for an unfocused shown pane and foreground when focused", async () => {
    const priorities: unknown[] = [];
    const invoke: Invoke = async <T,>(command: string, args?: Record<string, unknown>) => {
      if (command === "store_database_operators") return {} as T;
      if (command === "store_database_open") return { revision: 1, rowCount: 50_000, schema: { columns: [{ id: "title", name: "Title", type: "title", config: {} }], titleColumn: "title", views: [] } } as T;
      if (command === "store_database_window") {
        priorities.push(args?.$priority);
        return { revision: 1, rows: [], groups: [], total: 50_000, resolvedRefs: [] } as T;
      }
      throw new Error(command);
    };
    const on = () => () => {};
    const record = { id: "db", kind: "database", title: "Table", body: "", revision: 1, properties: { table: true } };
    await act(async () => { root.render(<UserDatabasePage record={record} workspaceId="w" invoke={withDatabaseActions(invoke)} on={on} visible focused={false} />); await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(priorities.length).toBeGreaterThan(0);
    expect(priorities.every(value => value === "visible")).toBe(true);
    await act(async () => { root.render(<UserDatabasePage record={record} workspaceId="w" invoke={withDatabaseActions(invoke)} on={on} visible focused />); });
    priorities.length = 0;
    await act(async () => { [...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Scroll")!.click(); await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(priorities.length).toBeGreaterThan(0);
    expect(priorities.every(value => value === "foreground")).toBe(true);
  });
  it("fetches the range reported by the shared view", async () => {
    const offsets: number[] = [];
    const invoke: Invoke = async <T,>(command: string, args?: Record<string, unknown>) => {
      if (command === "store_database_operators") return { title: ["is", "contains"], text: ["is", "contains"] } as T;
    if (command === "store_database_open") return { revision: 1, rowCount: 50_000, schema: { columns: [{ id: "title", name: "Title", type: "title", config: {} }], titleColumn: "title", views: [] } } as T;
      if (command === "store_database_window") {
        const offset = args?.offset as number;
        offsets.push(offset);
        return { revision: 1, rows: [{ id: `row-${offset}`, rank: "A", subject: null, cells: {}, revision: 1, createdAt: 0, updatedAt: 0, parentId: null, depth: 0, childCount: 0, childDone: 0, context: false }], groups: [], total: 50_000, resolvedRefs: [] } as T;
      }
      throw new Error(command);
    };
    const on = () => () => {};
    await act(async () => {
      root.render(<UserDatabasePage record={{ id: "db", kind: "database", title: "Table", body: "", revision: 1, properties: { table: true } }} workspaceId="w" invoke={withDatabaseActions(invoke)} on={on} visible />);
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    await act(async () => {
      [...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Scroll")!.click();
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(offsets).toContain(45_000);
    expect(host.textContent).toContain("row-45000");
    expect(host.textContent).not.toContain("row-0");
  });
  it("does not reopen a hidden database on library events", async () => {
    const calls: string[] = [];
    const listeners = new Map<string, (value: unknown) => void>();
    const invoke: Invoke = async <T,>(command: string) => {
      calls.push(command);
      if (command === "store_database_operators") return {} as T;
      if (command === "store_database_open") return { revision: 1, rowCount: 1, schema: { columns: [{ id: "title", name: "Title", type: "title", config: {} }], titleColumn: "title", views: [] } } as T;
      if (command === "store_database_window") return { revision: 1, rows: [{ id: "row", rank: "A", subject: null, cells: {}, revision: 1, createdAt: 0, updatedAt: 0, parentId: null, depth: 0, childCount: 0, childDone: 0, context: false }], groups: [], total: 1, resolvedRefs: [] } as T;
      throw Error(command);
    };
    const on = (event: string, callback: (value: unknown) => void) => { listeners.set(event, callback); return () => listeners.delete(event); };
    const record = { id: "db", kind: "database", title: "Table", body: "", revision: 1, properties: { table: true } };
    const flush = () => new Promise(resolve => setTimeout(resolve, 0));
    await act(async () => { root.render(<UserDatabasePage record={record} workspaceId="w" invoke={withDatabaseActions(invoke)} on={on} visible={false} />); await flush(); });
    expect(calls).toEqual([]);
    await act(async () => { root.render(<UserDatabasePage record={record} workspaceId="w" invoke={withDatabaseActions(invoke)} on={on} visible />); await flush(); });
    expect(host.textContent).toContain("row");
    await act(async () => { root.render(<UserDatabasePage record={record} workspaceId="w" invoke={withDatabaseActions(invoke)} on={on} visible={false} />); await flush(); });
    expect(host.textContent).toBe("");
    const before = calls.length;
    await act(async () => { listeners.get("library-changed")?.(null); await flush(); });
    expect(calls).toHaveLength(before);
    await act(async () => { root.render(<UserDatabasePage record={record} workspaceId="w" invoke={withDatabaseActions(invoke)} on={on} visible />); await flush(); });
    await act(async () => { await flush(); });
    expect(calls.slice(before)).toContain("store_database_window");
    expect(host.textContent).toContain("row");
  });
});
