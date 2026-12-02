import { describe, expect, it } from "vitest";
import { rollupConfig } from "../ui/database-rollup-model";
import type { DatabaseColumn } from "../../../apps/key-office/apps/key/src/renderer/database-client";
const relation: DatabaseColumn = { id: "r", name: "Related", type: "relation", config: { targetDatabase: "other" } };
describe("rollup configuration", () => {
  it("uses the contract defaults and preserves valid settings", () => {
    expect(rollupConfig({ ...relation, config: {} })).toEqual({ relation: "$subitems", field: null, fn: "count" });
    expect(rollupConfig({ ...relation, config: { relation: "r", field: "c", fn: "percentChecked" } })).toEqual({ relation: "r", field: "c", fn: "percentChecked" });
  });
});
