import { describe, expect, it } from "vitest";
import { firstItemOn, readAloudItems, readAloudSkip, sentenceMarks, type ReflowItem } from "../../ui/read-aloud";
import { DEFAULT_READ_ALOUD } from "../../../../apps/key-office/apps/key/src/shared/reader-settings";

const item: ReflowItem = {
  id: 4,
  kind: "paragraph",
  text: "Sleep helps memory [3]. It also helps mood.",
  page: 1,
  runs: [
    { start: 0, end: 24, page: 1, rects: [[100, 60000, 30000, 900]] },
    { start: 25, end: 44, page: 2, rects: [[100, 2000, 20000, 900]] },
  ],
  spans: [{ start: 19, end: 22, kind: "cite" }, { start: 0, end: 5, kind: "em" }],
};

describe("Read Aloud in the reader (R17)", () => {
  it("gives Rust the items' text and their citations, and the user's choices of what to skip", () => {
    expect(readAloudItems([item])).toEqual([{ id: 4, kind: "paragraph", text: item.text, citations: [[19, 22]] }]);
    expect(readAloudSkip(DEFAULT_READ_ALOUD)).toEqual({ headings: false, footnotes: true, lineNumbers: true, citations: true });
  });

  it("lights the sentence being read on each page it is on, without a label", () => {
    const first = sentenceMarks(item, 0, 23);
    expect(first.map((m) => [m.page, m.rects.length, m.label])).toEqual([[1, 1, ""]]);
    // A sentence running onto the next page is marked on both.
    expect(sentenceMarks(item, 20, 30).map((m) => m.page)).toEqual([1, 2]);
    expect(sentenceMarks(undefined, 0, 3)).toEqual([]);
  });

  it("starts at the first item on the page in view", () => {
    const items = [{ ...item, id: 0, page: 0, runs: [] }, item, { ...item, id: 5, page: 3, runs: [] }];
    expect(firstItemOn(items, 1)).toBe(4);
    expect(firstItemOn(items, 2)).toBe(4);
    expect(firstItemOn(items, 9)).toBeUndefined();
  });
});
