import { describe, expect, it } from "vitest";
import { formatInputDialog } from "./input-dialogs";
import {
  actionFromShape, actionParams, bulletsCommand, bulletsSeed, changedOnly, chartElementsSeed, colorOf, columnsParams, editSize, issueKey, lockAspect, mediaOptionsSeed,
  nextIssue, orderIssues, parseIssues, placeholderKeys, repeatedGap, replaceInNotes, sameAction, seedOf, sizePositionParams, sizePositionSeed, spellingChangeParams,
} from "./params";

describe("Size and Position", () => {
  const seed = sizePositionSeed({ x: 108, y: 306, w: 504, h: 138, rot: 0, scaleW: 100, scaleH: 100, lockAspect: false });
  const base = { w: seed.w, h: seed.h };

  it("reads the engine's seed, else the selected shape", () => {
    expect(seed).toMatchObject({ x: 108, y: 306, w: 504, h: 138, lockAspect: false });
    expect(sizePositionSeed({}, { x: 1, y: 2, w: 3, h: 4, rotation: 45 })).toMatchObject({ x: 1, y: 2, w: 3, h: 4, rot: 45, scaleW: 100 });
  });

  it("sends only what changed", () => {
    expect(sizePositionParams(seed, seed)).toBeNull();
    expect(sizePositionParams(seed, { ...seed, x: 120.004 })).toEqual({ x: 120 });
    expect(sizePositionParams(seed, { ...seed, rot: -90 })).toEqual({ rot: 270 });
  });

  it("keeps scale tied to size", () => {
    const s = editSize(seed, base, "w", 252);
    expect(s.scaleW).toBeCloseTo(50);
    expect(s.h).toBe(138);
    expect(sizePositionParams(seed, s)).toEqual({ w: 252 });
  });

  it("sends a scale as a scale, so several shapes scale each from their own size", () => {
    const s = editSize(seed, base, "scaleH", 200);
    expect(s.h).toBe(276);
    expect(sizePositionParams(seed, s)).toEqual({ scaleH: 200 });
  });

  it("moves the other side with the aspect locked", () => {
    const locked = lockAspect(seed, base, true);
    const s = editSize(locked, base, "w", 252);
    expect(s.h).toBeCloseTo(69);
    expect(s.scaleH).toBeCloseTo(50);
    expect(sizePositionParams(seed, s)).toEqual({ w: 252, h: 69, lockAspect: true });
    const t = editSize(locked, base, "h", 276);
    expect(t.w).toBeCloseTo(1008);
  });
});

describe("Columns", () => {
  it("sends the fields that changed, in points", () => {
    expect(columnsParams({ count: 1, spacing: 0 }, { count: 1, spacing: 0 })).toBeNull();
    expect(columnsParams({ count: 1, spacing: 0 }, { count: 2, spacing: 0 })).toEqual({ count: 2 });
    expect(columnsParams({ count: 2, spacing: 0 }, { count: 2, spacing: 36 })).toEqual({ spacing: 36 });
    expect(columnsParams({ count: 2, spacing: 0 }, { count: null, spacing: null })).toBeNull();
  });
  it("refuses numbers PowerPoint refuses", () => {
    expect(() => columnsParams({ count: 1, spacing: 0 }, { count: 17, spacing: 0 })).toThrow(/1 to 16/);
    expect(() => columnsParams({ count: 1, spacing: 0 }, { count: 1, spacing: 23 * 72 })).toThrow(/22 inches/);
  });
});

describe("Bullets and Numbering", () => {
  const inspect = (props: unknown) => ({ shape: { text: { paragraphs: [{ props: {} }, { props }] } } });

  it("starts from the first listed paragraph", () => {
    const s = bulletsSeed(inspect({ bullet: { kind: "char", char: "■" }, bulletSize: 0.8, bulletColor: { base: { kind: "scheme", slot: "accent2" } } }));
    expect(s).toMatchObject({ tab: "bulleted", char: "■", size: 80, color: "accent2" });
    const n = bulletsSeed(inspect({ bullet: { kind: "autoNum", scheme: "romanUcPeriod", start_at: 3 } }));
    expect(n).toMatchObject({ tab: "numbered", scheme: "romanUcPeriod", start: 3, size: 100 });
    expect(bulletsSeed(inspect({ bullet: { kind: "char", char: "•" } }), true).tab).toBe("numbered");
  });

  it("reads RGB colours", () => {
    expect(colorOf({ base: { kind: "rgb", rgb: "#ff8800ff" } })).toBe("#FF8800");
    expect(colorOf({ base: { kind: "rgb", rgb: [255, 136, 0, 255] } })).toBe("#FF8800");
    expect(colorOf(null)).toBe("");
  });

  it("builds format.bullets and format.numbering", () => {
    const b = { tab: "bulleted" as const, char: "★", scheme: "arabicPeriod", start: 1, size: 120, color: "" };
    expect(bulletsCommand(b)).toEqual(["format.bullets", { on: true, char: "★", size: 120 }]);
    expect(bulletsCommand({ ...b, color: "accent1", size: 10 })).toEqual(["format.bullets", { on: true, char: "★", size: 25, color: "accent1" }]);
    expect(bulletsCommand({ ...b, char: "none" })).toEqual(["format.bullets", { on: false }]);
    expect(bulletsCommand({ ...b, tab: "numbered", scheme: "alphaLcParenR", start: 4 })).toEqual(["format.numbering", { on: true, scheme: "alphaLcParenR", start: 4, size: 120 }]);
    expect(bulletsCommand({ ...b, tab: "numbered", scheme: "none" })).toEqual(["format.numbering", { on: false }]);
  });
});

describe("Action Settings", () => {
  const ids = [10, 11, 12];
  it("reads a shape's click and hover", () => {
    expect(actionFromShape({ action: { kind: "url", url: "https://x.org" }, highlightClick: false }, ids)).toMatchObject({ kind: "url", url: "https://x.org", highlight: false });
    expect(actionFromShape({ action: { kind: "slide", slide: 12 }, highlightClick: true }, ids)).toMatchObject({ kind: "slide", slide: 2 });
    expect(actionFromShape({ action: { kind: "nextSlide" } }, ids).kind).toBe("next");
    expect(actionFromShape(null, ids)).toMatchObject({ kind: "none", highlight: true });
  });
  it("builds shape.action for a tab", () => {
    const none = actionFromShape(null, ids);
    expect(actionParams("click", { ...none, kind: "slide", slide: 1 })).toEqual({ on: "click", action: "slide", highlight: true, slide: 1 });
    expect(actionParams("hover", { ...none, kind: "url", url: " https://k.app " })).toEqual({ on: "hover", action: "url", highlight: true, url: "https://k.app" });
    expect(actionParams("click", { ...none, kind: "customShow", show: "Short" })).toMatchObject({ show: "Short" });
    expect(actionParams("click", { ...none, kind: "program", path: "/bin/x" })).toMatchObject({ path: "/bin/x" });
    expect(() => actionParams("click", { ...none, kind: "url" })).toThrow();
    expect(sameAction(none, { ...none, url: "other" })).toBe(true);
    expect(sameAction(none, { ...none, kind: "next" })).toBe(false);
  });
});

describe("option dialogs", () => {
  it("sends what changed, or everything without a seed", () => {
    const m = mediaOptionsSeed({ options: { autoplay: false, loop: true, volume: 0.5 } });
    expect(m).toMatchObject({ autoplay: false, loop: true, volume: 0.5, rewind: false });
    expect(changedOnly(m, { ...m, autoplay: true })).toEqual({ autoplay: true });
    expect(changedOnly(m, m)).toBeNull();
    expect(changedOnly(null, { title: true })).toEqual({ title: true });
  });
  it("reads a chart's elements", () => {
    expect(chartElementsSeed({ shape: { kind: { type: "chart", title: "Sales", legend: "b", dataLabels: false, gridlines: true } } })).toEqual({ title: "Sales", legend: "b", dataLabels: false, gridlines: true });
    expect(chartElementsSeed({ shape: { kind: { title: null, legend: null } } })).toMatchObject({ title: null, legend: null });
  });
  it("names placeholder kinds as the dialogs do", () => {
    const k = placeholderKeys(["ctrTitle", "subTitle", "date", "footer", "slideNum"]);
    expect([...k].sort()).toEqual(["date", "footer", "footers", "pageNumber", "title"]);
    expect(placeholderKeys(["sldImg", "body", "hdr"]).has("footers")).toBe(false);
  });
  it("takes an engine request's params as the seed", () => {
    expect(seedOf({ kind: "dialog", id: "columns", params: { count: 2 } })).toEqual({ count: 2 });
    expect(seedOf({ name: "bullets", tab: "numbered" })).toMatchObject({ tab: "numbered" });
  });
});

describe("Spelling", () => {
  const issues = parseIssues([
    { slide: 0, shape: 3, para: 0, start: 4, end: 7, word: "teh", lang: "en-US", suggestions: ["the"] },
    { slide: 1, shape: 5, row: 1, col: 2, para: 0, start: 0, end: 4, word: "wierd", suggestions: [] },
    { slide: 1, notes: true, para: 1, start: 6, end: 9, word: "teh", suggestions: [] },
    { slide: 2, shape: 7, para: 0, start: 8, end: 11, word: "the", repeated: true, deleteFrom: 7, suggestions: [] },
  ]);

  it("puts the issues in reading order", () => {
    const list = parseIssues([
      { slide: 1, shape: 9, para: 0, start: 0, word: "b" },
      { slide: 0, notes: true, para: 0, start: 0, word: "n" },
      { slide: 0, shape: 3, para: 0, start: 12, word: "the", repeated: true },
      { slide: 0, shape: 3, para: 0, start: 4, word: "teh" },
      { slide: 0, shape: 2, para: 1, start: 0, word: "x" },
    ]);
    expect(orderIssues(list).map((i) => i.word)).toEqual(["teh", "the", "x", "n", "b"]);
  });

  it("walks the issues, skipping ignored ones and wrapping", () => {
    expect(nextIssue(issues, new Set())).toBe(0);
    expect(nextIssue(issues, new Set([issueKey(issues[1])]), 1)).toBe(2);
    expect(nextIssue(issues, new Set([issueKey(issues[3])]), 3)).toBe(0);
    expect(nextIssue(issues, new Set(issues.map(issueKey)))).toBe(-1);
    expect(nextIssue([], new Set())).toBe(-1);
  });

  it("changes one word in place, a table cell's in its cell, or all", () => {
    expect(spellingChangeParams(issues[0], "the")).toEqual({ shape: 3, word: "teh", to: "the", para: 0, start: 4 });
    expect(spellingChangeParams(issues[1], "weird")).toEqual({ shape: 5, word: "wierd", to: "weird", para: 0, start: 0, row: 1, col: 2 });
    expect(spellingChangeParams(issues[0], "the", true)).toEqual({ word: "teh", to: "the", all: true });
  });

  it("rewrites a line of the notes", () => {
    expect(replaceInNotes("first\nsays teh end", 1, 5, "teh", "the")).toBe("first\nsays the end");
    expect(replaceInNotes("first\nsays tea end", 1, 5, "teh", "the")).toBeNull();
    expect(replaceInNotes("a teh", 0, 2, "teh ", "")).toBeNull();
  });

  it("finds a repeated word's gap", () => {
    expect(repeatedGap(issues[3], "See the\tthe plan")).toBe("\tthe");
    expect(repeatedGap(issues[3])).toBe(" the");
    expect(repeatedGap(issues[3], "unrelated text here")).toBe(" the");
  });
});

describe("input dialogs", () => {
  it("opens a dialog for commands run without their input", () => {
    expect(formatInputDialog("shape.altText", {})).toBe("altText");
    expect(formatInputDialog("shape.altText", { text: "x" })).toBeNull();
    expect(formatInputDialog("font.replace", { from: "Arial" })).toBe("replaceFonts");
    expect(formatInputDialog("font.replace", { from: "Arial", to: "Aptos" })).toBeNull();
    expect(formatInputDialog("review.spelling", undefined)).toBe("spelling");
    expect(formatInputDialog("review.spelling", { ignore: ["x"] })).toBeNull();
    expect(formatInputDialog("review.accessibility", {})).toBe("accessibility");
    expect(formatInputDialog("shape.action", {})).toBe("action");
    expect(formatInputDialog("shape.action", { action: "next" })).toBeNull();
    expect(formatInputDialog("section.rename", { index: 0 })).toBe("renameSection");
    expect(formatInputDialog("shape.rename", { id: 4 })).toBe("renameShape");
    expect(formatInputDialog("master.renameLayout", {})).toBe("renameLayout");
    expect(formatInputDialog("picture.compress", {})).toBe("pictureCompress");
    expect(formatInputDialog("picture.compress", { ppi: 150 })).toBeNull();
    expect(formatInputDialog("chart.options", { id: 3 })).toBe("chartElements");
    expect(formatInputDialog("chart.options", { legend: "b" })).toBeNull();
    expect(formatInputDialog("media.options", { ids: [2] })).toBe("mediaOptions");
    expect(formatInputDialog("master.placeholders", {})).toBe("masterLayout");
    expect(formatInputDialog("handout.placeholders", {})).toBe("handoutPlaceholders");
    expect(formatInputDialog("notes.placeholders", { body: false })).toBeNull();
  });
  it("leaves engine-requested dialogs to the engine", () => {
    expect(formatInputDialog("shape.sizePosition", {})).toBeNull();
    expect(formatInputDialog("format.columns", {})).toBeNull();
  });
});
