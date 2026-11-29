import { describe, expect, it } from "vitest";
import { formatInputDialog } from "./input-dialogs";
import { dictionaryStatus, thesaurusOf } from "./thesaurus";

describe("Thesaurus and Dictionary", () => {
  it("reads review.thesaurus, dropping empty senses", () => {
    expect(thesaurusOf({ word: "quick", senses: [{ word: "quick", synonyms: ["fast", "rapid"] }, { word: "x", synonyms: [] }] })).toEqual({ word: "quick", senses: [{ word: "quick", synonyms: ["fast", "rapid"] }] });
    expect(thesaurusOf(null)).toEqual({ word: "", senses: [] });
  });

  it("says whether spelling has a dictionary", () => {
    expect(dictionaryStatus({ lang: "en-US", available: true, found: "/d/en_US.dic" })).toBe("Spelling checks en-US with /d/en_US.dic.");
    expect(dictionaryStatus({ lang: "en-US", available: false })).toMatch(/no spelling dictionary for en-US/);
  });

  it("opens from the ribbon's bare commands", () => {
    expect(formatInputDialog("review.thesaurus", {})).toBe("thesaurus");
    expect(formatInputDialog("review.thesaurus", { word: "quick" })).toBeNull();
    expect(formatInputDialog("review.dictionary", {})).toBe("dictionary");
  });
});

describe("SmartArt Text", () => {
  it("reads the nodes as tab-indented lines and back", async () => {
    const { nodeLines, typedLines } = await import("./smart-art-text");
    expect(nodeLines({ id: 3, nodes: [{ text: "A", level: 0 }, { text: "a1", level: 1 }] })).toEqual(["A", "\ta1"]);
    expect(typedLines("A\n\n\ta1\n  \n")).toEqual(["A", "\ta1"]);
  });
  it("opens from Text Pane and a bare Set Text", () => {
    expect(formatInputDialog("smartArt.nodes", {})).toBe("smartArtText");
    expect(formatInputDialog("smartArt.setNodes", {})).toBe("smartArtText");
    expect(formatInputDialog("smartArt.setNodes", { lines: ["A"] })).toBeNull();
  });
});
