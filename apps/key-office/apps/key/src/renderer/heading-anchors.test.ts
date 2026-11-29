import { describe, expect, it } from "vitest";
import { headingAnchors, headingSlug, noteHeadings, splitHeadingQuery } from "./heading-anchors";

describe("heading anchors", () => {
  it("slugs headings as documents do (key-office-host's extract::slug)", () => {
    expect(headingSlug("Methods & Results")).toBe("methods-results");
    expect(headingSlug("  2.1 Über Größe! ")).toBe("2-1-über-größe");
    expect(headingSlug("***")).toBe("section");
    expect([...headingSlug("ab ".repeat(40))].length).toBe(64);
    expect(headingSlug("a ".repeat(40)).endsWith("-")).toBe(false);
    expect(headingAnchors(["Intro", "Intro", "intro!"])).toEqual(["heading:intro", "heading:intro-2", "heading:intro-3"]);
  });

  it("reads a note's headings, leaving code out", () => {
    const md = "# Plan\n\nText\n\n## Data and [methods](key://note/x)\n\n```md\n# not a heading\n```\n\n### Results ##\n\n#### Too deep";
    expect(noteHeadings(md)).toEqual([
      { text: "Plan", level: 1, anchor: "heading:plan" },
      { text: "Data and methods", level: 2, anchor: "heading:data-and-methods" },
      { text: "Results", level: 3, anchor: "heading:results" },
    ]);
  });

  it("splits a [[ query at #", () => {
    expect(splitHeadingQuery("Plan#Meth")).toEqual({ title: "Plan", heading: "Meth" });
    expect(splitHeadingQuery("Plan #")).toEqual({ title: "Plan", heading: "" });
    expect(splitHeadingQuery("Plan")).toBeNull();
  });
});
