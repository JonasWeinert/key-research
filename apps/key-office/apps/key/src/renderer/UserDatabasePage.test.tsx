// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Invoke } from "./library-api";
import UserDatabasePage from "./UserDatabasePage";

vi.mock("./DatabaseView", () => ({ DatabaseView: ({ rows }: { rows: { id: string }[] }) => <div data-testid="rows">{rows.map(row => row.id).join(",")}</div> }));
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
      if (command === "store_database_open") return { revision: 1, rowCount: 1, schema: { columns: [{ id: "title", name: "Title", type: "title", config: {} }], titleColumn: "title", views: [] } } as T;
      if (command === "store_database_window") return { revision: 1, rows: [{ id: "row", rank: "A", subject: null, cells: { title: "Example" }, revision: 1, createdAt: 0, updatedAt: 0 }], groups: [], total: 1, resolvedRefs: [] } as T;
      throw new Error(command);
    };
    const on = () => () => {};
    await act(async () => {
      root.render(<UserDatabasePage record={{ id: "db", kind: "database", title: "Table", body: "", revision: 1, properties: { table: true } }} workspaceId="w" invoke={invoke} on={on} />);
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(host.textContent).toContain("Table");
    expect(host.textContent).toContain("1 row");
    expect(host.textContent).toContain("row");
    expect(calls).toContain("store_database_open");
    expect(calls).toContain("store_database_window");
  });
});
