// The compact strip's sections, entries and fitting.
import { describe, expect, it } from "vitest";
import { big, btn, ico, row, stack, type TabDef } from "./model";
import { autoRefs, compactSections, fitItems, resolveSection, sectionForTab, type CompactItem } from "./sections";

const home: TabDef = {
  name: "Home", keytip: "H",
  groups: [
    { id: "clipboard", title: "Clipboard", icon: "paste", priority: 1, controls: [big("edit.paste"), stack(btn("edit.cut"), btn("edit.copy"))] },
    { id: "font", title: "Font", icon: "font", priority: 5, controls: [row(ico("format.bold"), ico("format.italic"), ico("format.underline"), ico("format.strike"))] },
    { id: "styles", title: "Styles", icon: "styles", priority: 3, controls: [{ type: "gallery", gallery: "styles", label: "Styles" }] },
  ],
};

describe("compact sections", () => {
  it("makes one section per tab, or the tab's own sections", () => {
    const split: TabDef = { ...home, sections: [{ id: "a", label: "Format", icon: "font", items: [] }, { id: "b", label: "Paragraph", icon: "pilcrow", keytip: "O", items: [] }] };
    const insert: TabDef = { name: "Insert", keytip: "N", groups: home.groups, contextual: undefined };
    const s = compactSections([split, insert]);
    expect(s.map((x) => [x.key, x.label, x.keytip])).toEqual([["Home/a", "Format", "H"], ["Home/b", "Paragraph", "O"], ["Insert", "Insert", "N"]]);
    expect(s[2].icon).toBe("paste");
    expect(sectionForTab(s, "Home", { Home: "Home/b" })?.label).toBe("Paragraph");
    expect(sectionForTab(s, "Home", {})?.label).toBe("Format");
  });

  it("resolves commands, groups and separators, leaving out what isn't there", () => {
    const [s] = compactSections([{ ...home, compact: ["|", "format.bold", "missing", "|", "|", "styles.gallery", "group:styles", "group:clipboard", "|"] }]);
    const items = resolveSection(s);
    expect(items.map((x) => (x.kind === "separator" ? "|" : x.kind === "group" ? `group:${x.id}` : (x.control as { cmd?: string }).cmd))).toEqual(["format.bold", "|", "group:styles", "group:clipboard"]);
  });

  it("finds a contributed group", () => {
    const [s] = compactSections([{ ...home, compact: ["group:key-citations", "format.bold"] }]);
    const items = resolveSection(s, [{ tab: "Home", id: "key-citations", title: "Citations", component: () => null }]);
    expect(items[0]).toMatchObject({ kind: "group", id: "key-citations", contributed: true });
  });

  it("takes the first controls of each group without a list", () => {
    const refs = autoRefs(home);
    expect(refs).toContain("group:styles");
    expect(refs.filter((r) => r === "|").length).toBe(2);
  });
});

describe("fitting", () => {
  const items: CompactItem[] = [
    { kind: "control", control: ico("a"), label: false, group: "g1", rank: 5 },
    { kind: "control", control: ico("b"), label: false, group: "g1", rank: 5 },
    { kind: "separator" },
    { kind: "control", control: ico("c"), label: false, group: "g2", rank: 1 },
    { kind: "control", control: ico("d"), label: false, group: "g2", rank: 1 },
    { kind: "separator" },
    { kind: "control", control: ico("e"), label: false, group: "g3", rank: 3 },
  ];
  const w = [20, 20, 9, 20, 20, 9, 20];
  it("shows everything when it fits", () => {
    expect(fitItems(items, w, 200, 9)).toEqual([true, true, true, true, true, true, true]);
  });
  it("leaves out the least important first, the last of equals first", () => {
    // 5 items 100 + 2 seps 18 = 118; at 98 one of rank 1 goes (d), at 70 both (c, d).
    expect(fitItems(items, w, 98, 9)).toEqual([true, true, true, true, false, true, true]);
    expect(fitItems(items, w, 70, 9)).toEqual([true, true, true, false, false, false, true]);
  });
  it("never shows a separator at an end", () => {
    expect(fitItems(items, w, 40, 9)).toEqual([true, true, false, false, false, false, false]);
  });
});
