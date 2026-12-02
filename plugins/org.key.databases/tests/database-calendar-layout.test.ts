import { expect, it } from "vitest";
import { calendarWeekSegments } from "../ui/database-calendar-layout";
import type { DatabaseWindowRow } from "../../../apps/key-office/apps/key/src/renderer/database-client";
const row = (id: string, date: unknown): DatabaseWindowRow => ({ id, rank: id, subject: null, cells: { date }, revision: 1, createdAt: 0, updatedAt: 0, parentId: null, depth: 0, childCount: 0, childDone: 0, context: false });
it("packs overlapping spans into lanes and reuses lanes for disjoint days", () => {
  const days = ["2024-02-26", "2024-02-27", "2024-02-28", "2024-02-29", "2024-03-01", "2024-03-02", "2024-03-03"];
  const result = calendarWeekSegments([row("span", { start: "2024-02-28", end: "2024-03-02" }), row("overlap", "2024-03-01"), row("earlier", "2024-02-26"), row("clipped", { start: "2024-03-03", end: "2024-03-05" })], "date", days);
  expect(result.map(({ row, start, end, lane }) => ({ id: row.id, start, end, lane }))).toEqual([{ id: "span", start: 2, end: 5, lane: 0 }, { id: "overlap", start: 4, end: 4, lane: 1 }, { id: "earlier", start: 0, end: 0, lane: 0 }, { id: "clipped", start: 6, end: 6, lane: 0 }]);
});
