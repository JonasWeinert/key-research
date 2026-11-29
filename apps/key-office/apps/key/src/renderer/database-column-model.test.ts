import { describe, expect, it, vi } from "vitest";
import { columnOfType, columnTypeIcon, columnViewState, createDatabaseOption, moveOption, newColumn, removeColumnFromView, withColumnSettings, withOptions } from "./database-column-model";
describe("database column model", () => {
  it("keeps stable option ids, colors and unrelated configuration when options move", () => {
    const column = { ...newColumn("c1"), type: "select", config: { other: true } };
    const options = [{ id: "a", name: "Ready", color: "green" }, { id: "b", name: "Done", color: "blue" }];
    const updated = withOptions(column, moveOption(options, 1, -1));
    expect(updated.config).toEqual({ other: true, options: [options[1], options[0]] });
    expect(moveOption(options, 0, -1)).toEqual(options);
  });
  it("creates an option and cell value together and reuses an existing option", async () => {
    const column = { id: "c", name: "Status", type: "multiSelect", config: { options: [{ id: "a", name: "Ready", color: "green" }] } };
    const apply = vi.fn(async () => ({}));
    const client = { schema: { columns: [column] }, apply } as unknown as import("./database-client").DatabaseClient;
    const id = await createDatabaseOption(client, column, "row", "Waiting", ["a"]);
    expect(apply).toHaveBeenLastCalledWith([
      { type: "updateColumn", column: { ...column, config: { options: [{ id: "a", name: "Ready", color: "green" }, { id, name: "Waiting", color: "gray" }] } } },
      { type: "setCell", rowId: "row", columnId: "c", value: ["a", id] },
    ]);
    expect(await createDatabaseOption(client, column, "row", "ready", [])).toBe("a");
    expect(apply).toHaveBeenLastCalledWith([{ type: "setCell", rowId: "row", columnId: "c", value: ["a"] }]);
  });
  it("starts typed columns with a usable name and lookup field", () => {
    expect(columnOfType("c", "lookup")).toEqual({ id: "c", name: "Lookup", type: "lookup", config: { field: "title" } });
    expect(columnTypeIcon("number")).toBe("hash");
    expect(columnTypeIcon("relation")).toBe("relations");
  });
  it("removes deleted column references from nested filters and view settings", () => {
    const view = { id: "v", columns: [{ id: "a" }, { id: "b" }], sorts: [{ column: "a" }, { column: "b" }], group: "a", filter: { kind: "all", filters: [
      { kind: "not", filter: { kind: "condition", column: "a", op: "is", value: 1 } },
      { kind: "condition", column: "b", op: "is", value: 2 },
    ] } };
    expect(removeColumnFromView(view, "a", true)).toEqual({ id: "v", columns: [{ id: "b" }], sorts: [{ column: "b" }], group: null, filter: { kind: "all", filters: [{ kind: "condition", column: "b", op: "is", value: 2 }] } });
    expect(removeColumnFromView(view, "a", false)).toMatchObject({ columns: view.columns, sorts: view.sorts, group: "a", filter: { kind: "all", filters: [{ kind: "condition", column: "b", op: "is", value: 2 }] } });
  });
  it("updates view column settings while preserving the rest of the view", () => {
    const view = { id: "all", name: "All", layout: "table", sorts: [], columns: [{ id: "a", width: 120 }] };
    expect(columnViewState(view).columns).toEqual([{ id: "a", width: 120 }]);
    expect(withColumnSettings(view, [{ id: "a", width: 160, hidden: true, pinned: true }])).toEqual({ ...view, columns: [{ id: "a", width: 160, hidden: true, pinned: true }] });
  });
});
