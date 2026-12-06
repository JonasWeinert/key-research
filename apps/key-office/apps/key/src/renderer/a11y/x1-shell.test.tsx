// @vitest-environment jsdom
// X1 (shell part): long jobs spoken from the scheduler's ledger, a tag tree's sibling positions,
// and the palette as a combobox over one listbox.
import { describe, expect, it } from "vitest";
import { jobAnnouncements, LONG_JOB_MS, newJobWatch } from "../long-jobs";
import { treeSiblings } from "../../../../../../../plugins/org.key.library/ui/tag-plan";
import type { ActivityRow } from "../../shared/scheduler";

const row = (running: boolean) => ({ plugin: "org.key.search", name: "Search", jobs: [{ id: "index.embed-chunks", everySecs: 60, lastRun: null, running }] }) as unknown as ActivityRow;

describe("spoken long jobs", () => {
  it("say a job once it has run a while, and when it ends; short jobs say nothing", () => {
    const watch = newJobWatch();
    expect(jobAnnouncements(watch, [row(true)], 0)).toEqual([]);
    expect(jobAnnouncements(watch, [row(true)], LONG_JOB_MS - 1)).toEqual([]);
    expect(jobAnnouncements(watch, [row(true)], LONG_JOB_MS)).toEqual(["Search is working: index embed chunks"]);
    expect(jobAnnouncements(watch, [row(true)], LONG_JOB_MS * 2)).toEqual([]);
    expect(jobAnnouncements(watch, [row(false)], LONG_JOB_MS * 3)).toEqual(["Search finished: index embed chunks"]);
    // A short one: seen running, gone before the threshold.
    jobAnnouncements(watch, [row(true)], 0);
    expect(jobAnnouncements(watch, [row(false)], 1000)).toEqual([]);
  });
});

describe("a flattened tree's positions", () => {
  it("count each row among its siblings", () => {
    // a, a/x, a/y, b, b/z, c
    expect(treeSiblings([0, 1, 1, 0, 1, 0])).toEqual([
      { pos: 1, size: 3 }, { pos: 1, size: 2 }, { pos: 2, size: 2 }, { pos: 2, size: 3 }, { pos: 1, size: 1 }, { pos: 3, size: 3 },
    ]);
  });
});
