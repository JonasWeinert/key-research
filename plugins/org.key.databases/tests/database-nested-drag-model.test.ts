import { describe, expect, it, vi } from "vitest";
import { nestedDropZone, prepareNestedDrop } from "../ui/database-nested-drag-model";
import type { databaseCommands } from "../../../apps/key-office/apps/key/src/renderer/database-client";

describe("nested row drops", () => {
  it("uses the centre for nesting and the edges for sibling placement", () => {
    expect([nestedDropZone(2, 0, 40), nestedDropZone(20, 0, 40), nestedDropZone(38, 0, 40)]).toEqual(["before", "inside", "after"]);
  });
  it("uses the host sibling order and skips the moving row when dropping before", async () => {
    const rowPosition = vi.fn(async () => 2);
    const window = vi.fn(async () => ({ revision: 1, total: 3, groups: [], resolvedRefs: [], rows: ["a", "moving", "target"].map(id => ({ id, rank: id, subject: null, cells: {}, revision: 1, createdAt: 0, updatedAt: 0, parentId: "parent", depth: 0, childCount: 0, childDone: 0, context: false })) }));
    const commands = { rowPosition, window } as unknown as ReturnType<typeof databaseCommands>;
    const target = { id: "target", parentId: "parent" };
    expect(await prepareNestedDrop(commands, "db", "moving", target, "before")).toEqual([{ type: "setParent", rowId: "moving", parentId: "parent", after: "a" }]);
    expect(rowPosition).toHaveBeenCalledWith("db", "target", { filter: { kind: "condition", column: "$parent", op: "is", value: "parent" } });
    expect(await prepareNestedDrop(commands, "db", "moving", target, "inside")).toEqual([{ type: "setParent", rowId: "moving", parentId: "target", after: null }]);
    expect(await prepareNestedDrop(commands, "db", "moving", target, "after")).toEqual([{ type: "setParent", rowId: "moving", parentId: "parent", after: "target" }]);
  });
  it("rejects a stale target instead of moving to the wrong position", async () => {
    const commands = { rowPosition: async () => 0, window: async () => ({ revision: 1, total: 0, groups: [], resolvedRefs: [], rows: [] }) } as unknown as ReturnType<typeof databaseCommands>;
    await expect(prepareNestedDrop(commands, "db", "moving", { id: "target", parentId: null }, "before")).rejects.toThrow("row order changed");
  });
});
