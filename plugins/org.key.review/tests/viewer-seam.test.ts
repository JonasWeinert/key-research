// @vitest-environment jsdom
// `org.key.review.viewer`: the shared database page reads a single row of a review's database
// as the person the window acts as in that review, so their own blind entries show (and the
// others' stay hidden). Databases that belong to no review are read without a viewer.
import { afterEach, beforeAll, expect, it } from "vitest";
import { databaseCommands, type DatabaseActionRun } from "../../../apps/key-office/apps/key/src/renderer/database-client";
import { seam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import type { ReviewViewer } from "../ui/api";
import { saveActor, type ReviewSpec } from "../ui/v2/model";
import { forgetViewers, viewerFor } from "../ui/v2/viewer-seam";

beforeAll(async () => {
  await import("../../../apps/key-office/apps/key/src/renderer/plugin-index");
});
afterEach(forgetViewers);

const spec = {
  id: "rv_1",
  title: "Walking",
  team: [
    { id: "ann", name: "Ann", role: "lead" },
    { id: "ben", name: "Ben", role: "reviewer" },
  ],
  databases: { records: "db-records", extraction: ["db-form"], rob: { rob2: "db-rob2" }, forms: { "f-characteristics": "db-form" } },
} as unknown as ReviewSpec;
const list = async () => [spec];

it("names the person the window acts as in the review a database belongs to", async () => {
  expect(await viewerFor("w1", "db-records", list)).toBe("ann");
  saveActor("rv_1", "ben");
  forgetViewers();
  expect(await viewerFor("w1", "db-rob2", list)).toBe("ben");
  expect(await viewerFor("w1", "db-form", list)).toBe("ben");
  expect(await viewerFor("w1", "db-elsewhere", list)).toBeUndefined();
});

it("passes the viewer when the database page opens one row of a review's database", async () => {
  expect(seam<ReviewViewer>("org.key.review.viewer")).toBeDefined();
  saveActor("rv_1", "ben");
  await viewerFor("w1", "db-records", list); // what the review knows (the seam reads it)
  const calls: [string, unknown][] = [];
  const run = (async (name: string, args: unknown) => (calls.push([name, args]), null)) as unknown as DatabaseActionRun;
  const commands = databaseCommands("w1", run);
  await commands.row("db-records", "r1");
  expect(calls[0]).toEqual(["database.row", { workspaceId: "w1", databaseId: "db-records", rowId: "r1", viewer: "ben" }]);
  // Not a review's database (the review is asked again, and does not have it): no viewer.
  forgetViewers();
  await viewerFor("w1", "db-records", list);
  await commands.row("db-other", "r2").catch(() => null);
  expect(calls.at(-1)).toEqual(["database.row", { workspaceId: "w1", databaseId: "db-other", rowId: "r2" }]);
});
