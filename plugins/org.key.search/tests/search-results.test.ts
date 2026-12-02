import { describe, expect, it } from "vitest";
import { byItem, shownMatch } from "../ui/search-results";
import type { Found } from "../ui/unified-search";

const found = (over: Partial<Found>): Found => ({ kind: "note", id: "n1", title: "Reading notes", group: "titles", ...over }) as Found;

describe("search hits", () => {
  it("shows no empty passage under a note found by its title", () => {
    expect(shownMatch(found({ where: "Note" }))).toBe(false);
    expect(shownMatch(found({ where: "Note on a source" }))).toBe(false);
    expect(shownMatch(found({ snippet: "   " }))).toBe(false);
    expect(byItem([found({ where: "Note" })])[0].matches).toEqual([]);
  });

  it("keeps passages with text and places inside the item", () => {
    expect(shownMatch(found({ snippet: "the [[growth]] model" }))).toBe(true);
    expect(shownMatch(found({ kind: "source", where: "p. 4", anchor: "page:3" }))).toBe(true);
  });
});
