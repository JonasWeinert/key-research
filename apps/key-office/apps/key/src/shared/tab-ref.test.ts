// F9: every view kind has a reopen recipe that says how its item is checked, recipes from outside
// a window's own save are validated, and two recipes for the same item share a key.
import { describe, expect, it, vi } from "vitest";
import { savedTabItem } from "../main/saved-tabs";
import { SAVED_HISTORY, TAB_REF_ITEMS, TAB_REF_SECTIONS, isTabRef, tabHistory, tabRefKey, tabRefKind, type TabRef } from "./tab-ref";

describe("TabRef", () => {
  it("gives every kind an item check, through typed reads only", () => {
    const kinds = ["home", "pdf", "office", "web", "web-pdf", "view", ...TAB_REF_SECTIONS];
    expect(Object.keys(TAB_REF_ITEMS).sort()).toEqual([...kinds].sort());
    for (const item of Object.values(TAB_REF_ITEMS)) if ("read" in item) expect(item.read).toMatch(/^[a-z]+(\.[a-zA-Z]+)+$/);
  });

  it("checks people, venues, topics, tags and reviews through their typed reads", async () => {
    const run = vi.fn(async () => ({ id: "x" }));
    expect(await savedTabItem(run, { section: "person", workspaceId: "w1", entityId: "p1" })).toBe("there");
    expect(await savedTabItem(run, { section: "review", workspaceId: "w1", entityId: "r1" })).toBe("there");
    expect(await savedTabItem(run, { section: "record", workspaceId: "w1", recordId: "rec" })).toBe("there");
    expect(run.mock.calls).toEqual([
      ["library.person.get", { workspaceId: "w1", id: "p1" }],
      ["review.get", { workspaceId: "w1", reviewId: "r1" }],
      ["library.record.get", { workspaceId: "w1", id: "rec" }],
    ]);
  });

  it("accepts what a window saves and refuses what it could not reopen", () => {
    const good: TabRef[] = [
      { type: "home" },
      { type: "content", section: "note", workspaceId: "w1", noteId: "n1", title: "Notes" },
      { type: "pdf", workspaceId: "w1", hash: "abc", title: "Paper", viewState: { page: 3 } },
      { type: "office", kind: "document", path: "/d/a.docx" },
      { type: "web", url: "https://example.org", title: "Example", link: { workspaceId: "w1", recordId: "r1" } },
      { type: "web-pdf", url: "https://example.org/a.pdf", hash: "h", title: "A" },
      { type: "view", view: "org.key.agent.thread", key: "t1", title: "Thread" },
    ];
    for (const ref of good) expect(isTabRef(JSON.parse(JSON.stringify(ref)))).toBe(true);
    for (const bad of [null, {}, { type: "content", section: "nowhere", title: "" }, { type: "pdf", workspaceId: "w1", title: "" }, { type: "web", url: "", title: "" }, { type: "view", view: "v" }, { type: "content", section: "note", noteId: 3, title: "" }])
      expect(isTabRef(bad)).toBe(false);
  });

  it("keys a recipe by what it opens, not by its title or reader place", () => {
    const a: TabRef = { type: "content", section: "note", workspaceId: "w1", noteId: "n1", title: "Old" };
    expect(tabRefKey(a)).toBe(tabRefKey({ ...a, title: "New" }));
    expect(tabRefKey(a)).not.toBe(tabRefKey({ ...a, noteId: "n2" }));
    expect(tabRefKey({ type: "pdf", workspaceId: "w1", hash: "h", title: "a", viewState: 1 })).toBe(tabRefKey({ type: "pdf", workspaceId: "w1", hash: "h", title: "b" }));
    expect(tabRefKind(a)).toBe("note");
  });
  it("reads a saved back or forward list back, keeping the valid and nearest places (S2)", () => {
    const note: TabRef = { type: "content", section: "note", workspaceId: "w1", noteId: "n1", title: "Notes" };
    const many = Array.from({ length: SAVED_HISTORY + 5 }, (_, i) => ({ title: `p${i}`, ref: note }));
    const read = tabHistory([...many, { title: "bad", ref: { type: "nowhere" } }, null, { ref: note }]);
    expect(read).toHaveLength(SAVED_HISTORY);
    expect(read.at(-1)?.title).toBe(`p${SAVED_HISTORY + 4}`);
    expect(tabHistory("nope")).toEqual([]);
  });
});
