import { describe, expect, it } from "vitest";
import { citeHref, citeParamItems, parseCiteHref } from "./model";
import { citationCountLabel, citationsPaneTip, cslNames, isCitationsPaneKey, originsOf } from "./surface";

describe("every writing surface's citations", () => {
  it("labels the status item as documents and notes show it", () => {
    expect(citationCountLabel({ ready: false, citations: [] })).toBe("Citations");
    expect(citationCountLabel({ ready: true, citations: [] })).toBe("0 citations");
    expect(citationCountLabel({ ready: true, citations: [1] })).toBe("1 citation");
    expect(citationCountLabel({ ready: true, citations: Array.from({ length: 1204 }) })).toBe(`${(1204).toLocaleString()} citations`);
    expect(citationsPaneTip(false)).toBe("Show the Citations pane (⌃⌘⇧C)");
  });

  it("knows ⌃⌘⇧C and nothing else", () => {
    const key = { code: "KeyC", metaKey: true, ctrlKey: true, shiftKey: true, altKey: false };
    expect(isCitationsPaneKey(key)).toBe(true);
    expect(isCitationsPaneKey({ ...key, shiftKey: false })).toBe(false);
    expect(isCitationsPaneKey({ ...key, altKey: true })).toBe(false);
  });

  it("counts origins in the panes' order", () => {
    const list = [
      { origin: "zotero" as const, originName: "Zotero" },
      { origin: "key" as const, originName: "Key" },
      { origin: "other" as const, originName: "RefWorks" },
      { origin: "key" as const, originName: "Key" },
    ];
    expect(originsOf(list, ["key", "zotero", "mendeley", "endnote", "citavi", "word", "other"])).toEqual([
      { origin: "key", label: "Key", count: 2 },
      { origin: "zotero", label: "Zotero", count: 1 },
      { origin: "other", label: "RefWorks", count: 1 },
    ]);
  });

  it("reads names from CSL-JSON", () => {
    expect(cslNames({ author: [{ given: "Jane", family: "Doe" }, { literal: "WHO" }] })).toEqual(["Jane Doe", "WHO"]);
    expect(cslNames({ editor: [{ family: "Lee" }] })).toEqual(["Lee"]);
    expect(cslNames(undefined)).toEqual([]);
  });

  it("reads one address for citations on every surface", () => {
    const href = citeHref([{ id: "s 1", locator: "4", narrative: true }, { id: "doc:abc", prefix: "see (also)" }]);
    expect(citeParamItems(href)).toEqual([{ id: "s 1", locator: "4", narrative: true }, { id: "doc:abc", prefix: "see (also)" }]);
    expect(parseCiteHref(href)).toEqual(citeParamItems(href));
    expect(citeParamItems("key://source/s1?page=3")).toBeNull();
    expect(parseCiteHref("key://source/s1?page=3")).toEqual([{ id: "s1", locator: "4" }]);
    expect(citeParamItems("key://source/s1?cite=%5Bbroken")).toBeNull();
  });
});
