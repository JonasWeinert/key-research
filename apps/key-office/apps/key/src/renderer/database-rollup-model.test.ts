import { describe, expect, it } from "vitest";
import { rollupConfig, rollupTarget } from "./database-rollup-model";
import type { DatabaseColumn } from "./database-client";
const relation: DatabaseColumn = { id: "r", name: "Related", type: "relation", config: { targetDatabase: "other" } };
describe("rollup configuration", () => {
  it("uses the contract defaults and preserves valid settings", () => {
    expect(rollupConfig({ ...relation, config: {} })).toEqual({ relation: "$subitems", field: null, fn: "count" });
    expect(rollupConfig({ ...relation, config: { relation: "r", field: "c", fn: "percentChecked" } })).toEqual({ relation: "r", field: "c", fn: "percentChecked" });
  });
  it("identifies known target schemas without inventing one for unrestricted relations", () => {
    expect(rollupTarget("$subitems", [relation], "here")).toBe("here");
    expect(rollupTarget("r", [relation], "here")).toBe("other");
    expect(rollupTarget("r", [{ ...relation, config: {} }], "here")).toBeUndefined();
  });
});
