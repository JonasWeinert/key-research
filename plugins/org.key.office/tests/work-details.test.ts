// @vitest-environment jsdom
// What the card says about a cited work: the document's abstract unless it lost its typography
// (a lookup by DOI reads better then), and the library's record over both.
import { describe, expect, it } from "vitest";
import type { WorkInfo } from "@key/docx-ui";
import { damagedText, metadataOf } from "../ui/work-details";

const work = (patch: Partial<WorkInfo>): WorkInfo => ({
  key: "k",
  number: 1,
  title: "International Relations Theory and Global Sexuality Politics",
  authors: "Langlois",
  authorList: ["Anthony J. Langlois"],
  year: "2016",
  doi: "10.1111/1467-9256.12108",
  status: "none",
  reason: "",
  decided: false,
  origins: ["zotero"],
  originNames: ["Zotero"],
  count: 1,
  citations: ["c1"],
  inText: ["(Langlois 2016)"],
  keyCited: false,
  foreignCitations: ["c1"],
  ...patch,
});
const lookup = { source: "OpenAlex", title: "International Relations Theory and Global Sexuality Politics", authors: ["Anthony J. Langlois"], abstractText: "Responding to efforts to ‘resurrect’ International Relations theory…" } as never;

describe("a cited work's details", () => {
  it("tells abstracts whose quotes and dashes were lost from ones that ask questions", () => {
    expect(damagedText("Responding to efforts to ?resurrect? International Relations theory")).toBe(true);
    expect(damagedText("lesbian, gay, bisexual and transgender (LGBT) ? and, more controversially")).toBe(true);
    expect(damagedText("Broken � text")).toBe(true);
    expect(damagedText("How is sexual health defined? Why are sexual health issues important?")).toBe(false);
  });

  it("prefers the lookup's abstract to a damaged one, and the document's to none", () => {
    expect(metadataOf(work({ abstract: "Responding to efforts to ?resurrect? theory" }), null, lookup).abstractText).toMatch(/‘resurrect’/);
    expect(metadataOf(work({ abstract: "Responding to efforts to ?resurrect? theory" }), null, undefined).abstractText).toMatch(/\?resurrect\?/);
    expect(metadataOf(work({ abstract: "A clean abstract." }), null, lookup).abstractText).toBe("A clean abstract.");
    expect(metadataOf(work({ abstract: "A clean abstract." }), { abstract: "The library's." } as never, lookup).abstractText).toBe("The library's.");
  });
});
