import { describe, expect, it } from "vitest";
import { planPages } from "./print";
import { exportName } from "./shared";

const base = { range: "all", pages: "", parity: "all", copies: 1, collate: true, orientation: "auto", paper: "none", pagesPerSheet: "1" } as const;

describe("print plan", () => {
  it("reads custom ranges and parity", () => {
    expect(planPages({ ...base, range: "custom", pages: "1-3, 5" }, 6, [0])).toEqual({ pages: [0, 1, 2, 4] });
    expect(planPages({ ...base, range: "custom", pages: "2-" }, 4, [0])).toEqual({ pages: [1, 2, 3] });
    expect(planPages({ ...base, parity: "even" }, 5, [0])).toEqual({ pages: [1, 3] });
    expect("error" in planPages({ ...base, range: "custom", pages: "9" }, 3, [0])).toBe(true);
  });
});

describe("export names", () => {
  it("swaps a document extension and keeps others", () => {
    expect(exportName("Report.docx", "pdf")).toBe("Report.pdf");
    expect(exportName("notes.v2", "wordml2003")).toBe("notes.v2.xml");
    expect(exportName("a.md", "md")).toBe("a.md");
  });
});
