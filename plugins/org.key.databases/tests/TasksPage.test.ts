import { describe, expect, it } from "vitest";
import { groupTasks, localDay } from "../ui/TasksPage";
import type { DatabaseTask } from "../../../apps/key-office/apps/key/src/renderer/database-client";

const task = (rowId: string, due: string | undefined, done = false): DatabaseTask => ({ databaseId: "d", databaseTitle: "Drafts", databaseRevision: 1, doneColumn: "done", rowId, title: rowId, done, due });

describe("the Tasks view", () => {
  it("groups open tasks by when they are due, done ones last, and drops empty groups", () => {
    const groups = groupTasks([task("late", "2026-12-01"), task("now", "2026-12-06T09:00"), task("soon", "2026-12-09"), task("whenever", undefined), task("finished", "2026-12-01", true)], "2026-12-06");
    expect(groups.map(g => [g.title, g.tasks.map(t => t.rowId)])).toEqual([["Overdue", ["late"]], ["Today", ["now"]], ["Later", ["soon"]], ["No due date", ["whenever"]], ["Done", ["finished"]]]);
    expect(groupTasks([task("whenever", undefined)], "2026-12-06").map(g => g.title)).toEqual(["No due date"]);
  });
  it("names today in local time as date cells hold it", () => {
    expect(localDay(new Date(2026, 0, 5, 23, 30))).toBe("2026-01-05");
  });
});
