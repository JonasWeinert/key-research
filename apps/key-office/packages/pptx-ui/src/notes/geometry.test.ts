import { describe, expect, it } from "vitest";
import type { ProofMark } from "../engine/protocol";
import { DOUBLE_CLICK_MS, PX_PER_PT, hexOf, inRects, markAt, markRect, needsRender, nextClicks, notesMarks, renderScale, scrollToShow, textWidthPt, toNotesPt } from "./geometry";
import { clampNotesHeight } from "./NotesPane";
import { notesEnd, placeOf } from "../citations";

const mark = (over: Partial<ProofMark> = {}): ProofMark => ({ id: "m1", kind: "spelling", word: "teh", message: "", lang: "en-US", notes: true, para: 0, start: 4, end: 7, lines: [[[30, 14], [50, 14]]], ...over });

describe("notes geometry", () => {
  it("reads the theme's ink as #rrggbb for the host", () => {
    expect(hexOf("rgb(242, 242, 244)")).toBe("#f2f2f4");
    expect(hexOf("rgb(29 29 31)")).toBe("#1d1d1f");
    expect(hexOf("rgba(0, 0, 0, 1)")).toBe("#000000");
    expect(hexOf("#ABCDEF")).toBe("#abcdef");
    expect(hexOf("rgba(0, 0, 0, 0.5)")).toBe("");
    expect(hexOf("rgb(0 0 0 / 40%)")).toBe("");
    expect(hexOf("color(srgb 1 1 1)")).toBe("");
  });

  it("measures the text width in half points", () => {
    expect(textWidthPt(400)).toBe(300);
    expect(textWidthPt(401)).toBe(301);
    expect(textWidthPt(0.1)).toBe(1);
  });

  it("draws at device pixels per point", () => {
    expect(renderScale(2)).toBeCloseTo(2 * PX_PER_PT, 4);
    expect(renderScale(0)).toBeCloseTo(PX_PER_PT, 4);
    expect(renderScale(40)).toBe(16);
  });

  it("puts the pointer in notes points, clamped to the text", () => {
    const o = { left: 100, top: 50 };
    const p = toNotesPt(100 + 40 * PX_PER_PT, 50 + 12 * PX_PER_PT, o, 300);
    expect(p.x).toBeCloseTo(40, 6);
    expect(p.y).toBeCloseTo(12, 6);
    expect(toNotesPt(0, 0, o, 300)).toEqual({ x: 0, y: 0 });
    expect(toNotesPt(5000, 60, o, 300).x).toBe(300);
  });

  it("counts double and triple clicks, then starts again", () => {
    let c = { count: 0, t: 0, x: 0, y: 0 };
    c = nextClicks(c, 1000, 10, 10, 0);
    expect(c.count).toBe(1);
    c = nextClicks(c, 1100, 11, 10, 0);
    expect(c.count).toBe(2);
    c = nextClicks(c, 1200, 11, 11, 0);
    expect(c.count).toBe(3);
    c = nextClicks(c, 1300, 11, 11, 0);
    expect(c.count).toBe(1);
    expect(nextClicks(c, 1300 + DOUBLE_CLICK_MS + 1, 11, 11, 0).count).toBe(1);
    expect(nextClicks(c, 1350, 40, 11, 0).count).toBe(1);
    expect(nextClicks(c, 1350, 11, 11, 2).count).toBe(1);
  });

  it("knows a right click in the selection", () => {
    const rects = [{ page: 0, x: 10, y: 0, w: 50, h: 15 }];
    expect(inRects(rects, 20, 5)).toBe(true);
    expect(inRects(rects, 70, 5)).toBe(false);
    expect(inRects(undefined, 20, 5)).toBe(false);
  });

  it("finds the squiggled word under the pointer", () => {
    const m = mark();
    expect(markAt([m], 40, 8)?.id).toBe("m1");
    expect(markAt([m], 40, 14)?.id).toBe("m1");
    expect(markAt([m], 80, 8)).toBeNull();
    expect(markAt([m], 40, 30)).toBeNull();
    const r = markRect(m, 2);
    expect(r.page).toBe(2);
    expect(r.x).toBe(30);
    expect(r.w).toBe(20);
    expect(r.y + r.h).toBeGreaterThan(14 - 2);
  });

  it("keeps the notes' marks only", () => {
    expect(notesMarks([mark(), mark({ id: "s", notes: false, shape: 3 }), mark({ id: "n", lines: [] })]).map((m) => m.id)).toEqual(["m1"]);
    expect(notesMarks(undefined)).toEqual([]);
  });

  it("draws again when the layout or the scale moved on", () => {
    expect(needsRender(null, { rev: 1 }, 2)).toBe(true);
    expect(needsRender({ rev: 1, scale: 2 }, { rev: 1 }, 2)).toBe(false);
    expect(needsRender({ rev: 1, scale: 2 }, { rev: 2 }, 2)).toBe(true);
    expect(needsRender({ rev: 3, scale: 2 }, { rev: 2 }, 2)).toBe(false);
    expect(needsRender({ rev: 1, scale: 2 }, { rev: 1 }, 3)).toBe(true);
    expect(needsRender(null, null, 2)).toBe(false);
  });

  it("scrolls only to bring the caret into view", () => {
    expect(scrollToShow(0, 100, 20, 16)).toBeNull();
    expect(scrollToShow(0, 100, 95, 16)).toBe(15);
    expect(scrollToShow(50, 100, 20, 16)).toBe(16);
  });

  it("keeps the pane between its minimum and 60 % of the window", () => {
    expect(clampNotesHeight(10, 1000)).toBe(48);
    expect(clampNotesHeight(900, 1000)).toBe(600);
    expect(clampNotesHeight(200, 1000)).toBe(200);
  });

  it("places the end of the notes for a citation", () => {
    expect(notesEnd("one\ntwo")).toEqual([1, 3]);
    expect(notesEnd("")).toEqual([0, 0]);
    expect(placeOf("a😀b\nc", 4)).toEqual([0, 3]);
  });
});
