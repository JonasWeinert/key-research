import { expect, it, vi } from "vitest";
import { databaseCommands, type DatabaseWindow, type DatabaseActionRun } from "../../../apps/key-office/apps/key/src/renderer/database-client";
import { DatabaseBoardWindow } from "../ui/database-board-window";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { databaseActionRunner } from "../../../apps/key-office/apps/key/src/renderer/database-specimen-actions";

const flush = () => new Promise(resolve => setTimeout(resolve, 0));
function windowAt(offset: number, revision = 1): DatabaseWindow {
  return { revision, total: 50000, groups: [], resolvedRefs: [], rows: Array.from({ length: 100 }, (_, n) => ({ id: `r${offset + n}`, rank: "a", subject: null, cells: {}, revision, createdAt: 0, updatedAt: 0, parentId: null, depth: 0, childCount: 0, childDone: 0, context: false })) };
}

it("requests group-relative pages and discards pages after scrolling", async () => {
  const invoke = vi.fn(async (_command: string, args: Record<string, unknown>) => windowAt(Number(args.offset)));
  const pager = new DatabaseBoardWindow(databaseCommands("w", databaseActionRunner(invoke as Invoke) as DatabaseActionRun), "db", { group: "status" }, "ready", 50000, "visible", () => {});
  pager.setViewport(0, 20);
  await flush();
  expect(pager.rowAt(0)?.row.id).toBe("r0");
  expect(invoke).toHaveBeenCalledWith("store_database_window", expect.objectContaining({ group: "ready", offset: 0, limit: 100, $priority: "visible" }), "w");
  pager.setViewport(45000, 20);
  await flush();
  expect(pager.rowAt(0)).toBeUndefined();
  expect(pager.rowAt(45000)?.row.id).toBe("r45000");
  pager.dispose();
});

it("ignores old requests after refresh and loads a formerly empty group", async () => {
  const replies: ((value: DatabaseWindow) => void)[] = [];
  const invoke = vi.fn(() => new Promise<DatabaseWindow>(resolve => replies.push(resolve)));
  const changed = vi.fn();
  const pager = new DatabaseBoardWindow(databaseCommands("w", databaseActionRunner(invoke as Invoke) as DatabaseActionRun), "db", {}, "", 0, "foreground", changed);
  pager.setViewport(0, 10);
  expect(replies).toHaveLength(0);
  pager.refresh(1, "foreground");
  expect(replies).toHaveLength(1);
  pager.refresh(1, "foreground");
  expect(replies).toHaveLength(2);
  replies[1](windowAt(0, 2));
  await flush();
  replies[0](windowAt(0, 1));
  await flush();
  expect(pager.rowAt(0)?.row.revision).toBe(2);
  pager.dispose();
});
