// What the citation finder reads from its field: the search, a year and a locator.
import { describe, expect, it } from "vitest";
import { cleanItem, locatorText, parseCiteQuery } from "../ui/cite-finder/query";

describe("citation finder query", () => {
  it("reads a year and a page from the end, as notes read “smith p. 12”", () => {
    expect(parseCiteQuery("smith 2020 p. 12")).toEqual({ text: "smith", year: "2020", locator: { label: "page", locator: "12" } });
    expect(parseCiteQuery("smith p. 12")).toEqual({ text: "smith", locator: { label: "page", locator: "12" } });
    expect(parseCiteQuery("smith, pp. 12 - 14")).toEqual({ text: "smith", locator: { label: "page", locator: "12–14" } });
    expect(parseCiteQuery("attention ch. 3")).toEqual({ text: "attention", locator: { label: "chapter", locator: "3" } });
    expect(parseCiteQuery("attention § 4")).toEqual({ text: "attention", locator: { label: "section", locator: "4" } });
    expect(parseCiteQuery("doe (2019)")).toEqual({ text: "doe", year: "2019" });
  });

  it("leaves what is not a locator or a year in the search", () => {
    expect(parseCiteQuery("measuring attention")).toEqual({ text: "measuring attention" });
    expect(parseCiteQuery("smith n 4")).toEqual({ text: "smith n 4" });
    expect(parseCiteQuery("10.1016/j.cognition.2020.104118")).toEqual({ text: "10.1016/j.cognition.2020.104118" });
    // Two years: neither is a filter.
    expect(parseCiteQuery("war 1914 1918")).toEqual({ text: "war 1914 1918" });
  });

  it("keeps only what a citation sets", () => {
    expect(cleanItem({ id: "a", label: "page", locator: " 12 ", prefix: " ", suppressAuthor: false })).toEqual({ id: "a", locator: "12" });
    expect(cleanItem({ id: "a", label: "chapter", locator: "3", suffix: "emphasis added", suppressAuthor: true })).toEqual({ id: "a", label: "chapter", locator: "3", suffix: "emphasis added", suppressAuthor: true });
    expect(cleanItem({ id: "a", label: "chapter" })).toEqual({ id: "a" });
    expect(locatorText({ label: "chapter", locator: "3" })).toBe("ch. 3");
    expect(locatorText({ locator: "12–14" })).toBe("p. 12–14");
  });
});
