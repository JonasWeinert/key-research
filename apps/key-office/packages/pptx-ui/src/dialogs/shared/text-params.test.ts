import { describe, expect, it } from "vitest";
import {
  firstRunNoProof,
  fontDialogParams,
  fontFormFromSeed,
  fontSeedFromState,
  paraFormFromSeed,
  paragraphDialogParams,
  paraSeedFromRuler,
  requestSeed,
  tabsDialogParams,
  tabsFromSeed,
  textInputDialog,
} from "./text-params";

// The engine's seeds as `format.fontDialog {}` / `format.paragraphDialog {}` / `format.tabs {}` send them.
const FONT_SEED = { family: "Calibri", size: 18, bold: true, italic: false, underline: "dbl", strike: "none", baseline: "super", caps: "small", spacing: 0, color: { scheme: "accent2", lumMod: 50000 } };
const PARA_SEED = { align: "center", indentLeft: 36, indentRight: 0, special: "hanging", specialBy: 18, spaceBefore: 6, spaceBeforeKind: "pts", spaceAfter: 0, spaceAfterKind: "pts", lineKind: "multiple", lineValue: 1.5, tabs: [{ pos: 72, align: "ctr" }], defaultTab: 72 };

describe("font", () => {
  it("reads the seed into the kit's form", () => {
    const f = fontFormFromSeed(FONT_SEED, "#336699");
    expect(f).toMatchObject({ font: "Calibri", size: 18, bold: true, italic: false, underline: "dbl", strike: false, doubleStrike: false, sup: true, sub: false, smallCaps: true, caps: false, spacing: 0 });
    // A theme colour shows as the text's colour.
    expect(f.color).toBe("#336699");
    expect(fontFormFromSeed({ ...FONT_SEED, color: "#112233", strike: "dbl", baseline: -0.25, caps: "all" })).toMatchObject({ color: "#112233", doubleStrike: true, sub: true, caps: true, smallCaps: false });
  });

  it("sends only what changed, in DeckCraft's names", () => {
    const start = fontFormFromSeed(FONT_SEED, "#336699");
    expect(fontDialogParams(start, start)).toBeNull();
    expect(fontDialogParams({ ...start, size: 24, strike: true, sup: false, sub: true, caps: true, smallCaps: false }, start)).toEqual({ size: 24, strike: "sng", baseline: "sub", caps: "all" });
    expect(fontDialogParams({ ...start, font: "  Georgia ", color: "#FF0000", underline: "wavy", spacing: -1.5, bold: false }, start)).toEqual({ family: "Georgia", color: "#FF0000", underline: "wavy", spacing: -1.5, bold: false });
    // A cleared family or size isn't sent.
    expect(fontDialogParams({ ...start, font: " ", size: null }, start)).toBeNull();
  });

  it("falls back on format.state", () => {
    const f = fontFormFromSeed(fontSeedFromState({ font: "Arial", size: 12, bold: false, italic: true, underline: true, strike: true, superscript: false, subscript: true }));
    expect(f).toMatchObject({ font: "Arial", size: 12, italic: true, underline: "sng", strike: true, sub: true, sup: false });
  });
});

describe("paragraph", () => {
  it("reads the seed into the kit's form", () => {
    const f = paraFormFromSeed(PARA_SEED);
    expect(f).toMatchObject({ align: "center", left: 36, right: 0, special: "hanging", by: 18, before: 6, after: 0, rule: "onePointFive", at: 1.5 });
    expect(paraFormFromSeed({ ...PARA_SEED, align: "distributed", special: "first", lineKind: "exactly", lineValue: 20 })).toMatchObject({ align: "distribute", special: "firstLine", rule: "exactly", at: 20 });
    expect(paraFormFromSeed({ ...PARA_SEED, lineValue: 1.2 }).rule).toBe("multiple");
  });

  it("sends only what changed", () => {
    const start = paraFormFromSeed(PARA_SEED);
    expect(paragraphDialogParams(start, start)).toBeNull();
    expect(paragraphDialogParams({ ...start, align: "distribute", right: 9 }, start)).toEqual({ align: "distributed", indentRight: 9 });
    expect(paragraphDialogParams({ ...start, special: "firstLine", by: 27 }, start)).toEqual({ special: "first", specialBy: 27 });
    expect(paragraphDialogParams({ ...start, special: "none" }, start)).toEqual({ special: "none", specialBy: 0 });
    expect(paragraphDialogParams({ ...start, before: 12 }, start)).toEqual({ spaceBefore: 12, spaceBeforeKind: "pts" });
    expect(paragraphDialogParams({ ...start, rule: "exactly", at: 20 }, start)).toEqual({ lineSpacingPt: 20 });
    expect(paragraphDialogParams({ ...start, rule: "double" }, start)).toEqual({ lineSpacing: 2 });
    expect(paragraphDialogParams({ ...start, rule: "multiple", at: 1.5 }, start)).toBeNull();
  });

  it("falls back on format.ruler", () => {
    expect(paraFormFromSeed(paraSeedFromRuler({ marginLeft: 27, indent: -27 }))).toMatchObject({ left: 27, special: "hanging", by: 27 });
  });
});

describe("tabs", () => {
  it("reads stops and sends the whole list when it changed", () => {
    const { stops, defaultTab } = tabsFromSeed({ tabs: [{ pos: 144, align: "r" }, { pos: 72, align: "center" }, { pos: "x" }], defaultTab: 36 });
    expect(stops).toEqual([
      { pos: 144, align: "r", leader: "none" },
      { pos: 72, align: "ctr", leader: "none" },
    ]);
    expect(defaultTab).toBe(36);
    expect(tabsFromSeed({}).defaultTab).toBe(72);
    expect(tabsDialogParams(stops, 36, [...stops].reverse(), 36)).toBeNull();
    expect(tabsDialogParams(stops, 36, [stops[0], { pos: 36, align: "dec", leader: "none" }], 36)).toEqual({
      set: [
        { pos: 36, align: "dec" },
        { pos: 144, align: "r" },
      ],
    });
    expect(tabsDialogParams(stops, 36, [], 36)).toEqual({ set: [] });
    expect(tabsDialogParams(stops, 36, stops, 54)).toEqual({ defaultTab: 54 });
  });
});

describe("language and input dialogs", () => {
  it("reads Do Not Check Spelling from the first run", () => {
    expect(firstRunNoProof({ shape: { text: { paragraphs: [{ runs: [] }, { runs: [{ props: { noProof: true } }] }] } } })).toBe(true);
    expect(firstRunNoProof({ shape: { text: { paragraphs: [{ runs: [{ props: {} }] }] } } })).toBe(false);
    expect(firstRunNoProof({ shape: {} })).toBeUndefined();
  });

  it("opens the dialogs for commands without their fields", () => {
    expect(textInputDialog("format.fontDialog", undefined)).toBe("font");
    expect(textInputDialog("format.fontDialog", { tab: "advanced" })).toBe("font");
    expect(textInputDialog("format.fontDialog", { size: 12 })).toBeNull();
    expect(textInputDialog("format.paragraphDialog", {})).toBe("paragraph");
    expect(textInputDialog("format.paragraphDialog", { lineSpacingPt: 12 })).toBeNull();
    expect(textInputDialog("format.tabs", {})).toBe("tabs");
    expect(textInputDialog("format.tabs", { clear: true })).toBeNull();
    expect(textInputDialog("format.language", {})).toBe("language");
    expect(textInputDialog("format.languageAll", { command: "x" })).toBe("language");
    expect(textInputDialog("format.language", { noProof: true })).toBeNull();
    expect(textInputDialog("format.bold", {})).toBeNull();
  });

  it("takes the seed from an engine request only", () => {
    expect(requestSeed({ kind: "dialog", id: "font", params: { size: 3 } })).toEqual({ size: 3 });
    expect(requestSeed({ tab: "advanced", command: "format.fontDialog" })).toBeNull();
  });
});
