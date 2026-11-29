import { describe, expect, it } from "vitest";
import { columnViewState, moveOption, newColumn, withColumnSettings, withOptions } from "./database-column-model";
describe("database column model", () => {
  it("keeps stable option ids, colors and unrelated configuration when options move", () => {
    const column = { ...newColumn("c1"), type: "select", config: { other: true } };
    const options = [{ id: "a", name: "Ready", color: "green" }, { id: "b", name: "Done", color: "blue" }];
    const updated = withOptions(column, moveOption(options, 1, -1));
    expect(updated.config).toEqual({ other: true, options: [options[1], options[0]] });
    expect(moveOption(options, 0, -1)).toEqual(options);
  });
  it("updates view column settings while preserving the rest of the view", () => {
    const view = { id: "all", name: "All", layout: "table", sorts: [], columns: [{ id: "a", width: 120 }] };
    expect(columnViewState(view).columns).toEqual([{ id: "a", width: 120 }]);
    expect(withColumnSettings(view, [{ id: "a", width: 160, hidden: true, pinned: true }])).toEqual({ ...view, columns: [{ id: "a", width: 160, hidden: true, pinned: true }] });
  });
});
