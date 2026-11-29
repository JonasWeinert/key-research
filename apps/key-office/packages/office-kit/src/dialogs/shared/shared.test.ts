import { describe, expect, it } from "vitest";
import { dataForm, parseDataForm, sampleKind } from "./chart";
import { toggleOption, type FindOption } from "./find-replace";
import { mailto, normalizeUrl, parseMailto } from "./link";
import { diagramItems } from "./smart-art";
import { rememberRecent, subsetOf, type PrefStore } from "./symbol";

describe("Find options", () => {
  const options: FindOption[] = [
    { key: "matchCase", label: "Match case" },
    { key: "wildcards", label: "Use wildcards", excludes: ["regex"] },
    { key: "regex", label: "Use regular expressions", excludes: ["wildcards"] },
  ];
  it("turns off what an option excludes, only when it goes on", () => {
    expect(toggleOption(options, { matchCase: true, wildcards: false, regex: true }, "wildcards", true)).toEqual({ matchCase: true, wildcards: true, regex: false });
    expect(toggleOption(options, { wildcards: true, regex: false }, "wildcards", false)).toEqual({ wildcards: false, regex: false });
    expect(toggleOption(options, { matchCase: false }, "matchCase", true)).toEqual({ matchCase: true });
  });
});

describe("Link addresses", () => {
  it("normalizes typed addresses", () => {
    expect(normalizeUrl(" example.org ")).toBe("https://example.org");
    expect(normalizeUrl("www.x.com/a")).toBe("https://www.x.com/a");
    expect(normalizeUrl("/Users/a b.pdf")).toBe("file:///Users/a%20b.pdf");
    expect(normalizeUrl("me@example.org")).toBe("mailto:me@example.org");
    expect(normalizeUrl("https://a.b")).toBe("https://a.b");
    expect(normalizeUrl("#top")).toBe("#top");
  });
  it("writes and reads mailto links", () => {
    expect(mailto("a@b.org", "Hi there")).toBe("mailto:a@b.org?subject=Hi%20there");
    expect(mailto(" a@b.org ", " ")).toBe("mailto:a@b.org");
    expect(parseMailto("mailto:a@b.org?subject=Hi%20there")).toEqual({ address: "a@b.org", subject: "Hi there" });
    expect(parseMailto("mailto:a@b.org")).toEqual({ address: "a@b.org", subject: "" });
  });
});

describe("Chart data sheet", () => {
  it("round-trips a chart's data and reads decimal commas", () => {
    const f = dataForm({ type: "column", categories: ["A", "B"], series: [{ name: "S1", values: [1, null] }, { name: "S2", values: [2.5, 3, 4] }] });
    expect(f).toEqual({ categories: ["A", "B", ""], names: ["S1", "S2"], cells: [["1", "2.5"], ["", "3"], ["", "4"]] });
    f.cells[1][0] = "1,5";
    expect(parseDataForm(f)).toEqual({ categories: ["A", "B", ""], series: [{ name: "S1", values: [1, 1.5, null] }, { name: "S2", values: [2.5, 3, 4] }] });
  });
  it("names the cell that isn't a number", () => {
    expect(() => parseDataForm({ categories: ["Q1"], names: ["Sales"], cells: [["x"]] })).toThrow("“x” (Q1, Sales) isn't a number.");
  });
  it("draws Word's and PowerPoint's type names alike", () => {
    expect(sampleKind("columnStacked")).toBe("columnStacked");
    expect(sampleKind("stackedColumn")).toBe("columnStacked");
    expect(sampleKind("percentBar")).toBe("barPercent");
    expect(sampleKind("boxWhisker")).toBe("boxWhisker");
    expect(sampleKind("pie")).toBe("pie");
  });
});

describe("Symbols and diagrams", () => {
  it("keeps recent symbols newest first, without repeats, at most 20", () => {
    const store: Record<string, unknown> = {};
    const prefs: PrefStore = { load: <T,>(k: string, d: T) => (k in store ? (store[k] as T) : d), save: (k, v) => void (store[k] = v) };
    for (let i = 0; i < 25; i++) rememberRecent(prefs, String.fromCharCode(65 + i), "");
    rememberRecent(prefs, "M", "");
    const list = store.recentSymbols as { ch: string }[];
    expect(list).toHaveLength(20);
    expect(list[0].ch).toBe("M");
    expect(list.filter((r) => r.ch === "M")).toHaveLength(1);
  });
  it("finds a code point's subset", () => {
    expect(subsetOf(0x41)).toBe("Basic Latin");
    expect(subsetOf(0x20ac)).toBe("Currency Symbols");
  });
  it("reads diagram items one per line, keeping sub-point tabs", () => {
    expect(diagramItems("Plan\n\n\tDraft\r\nShip\n  ")).toEqual(["Plan", "\tDraft", "Ship"]);
  });
});
