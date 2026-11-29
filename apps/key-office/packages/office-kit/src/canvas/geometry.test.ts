import { describe, expect, it } from "vitest";
import { fitZoom, GAP, layoutPages, PAD, pageAt, pagesIn, PX_PER_PT, revealScroll, TILE, tilesIn } from "./geometry";

const letter = { w: 612, h: 792 };
const pages = (n: number) => Array.from({ length: n }, () => ({ ...letter }));
const base = { zoom: 1, viewportW: 1200, viewportH: 800, dpr: 2, arrangement: "vertical" as const, singleColumn: false };

describe("layoutPages", () => {
  it("stacks pages vertically, centred, device-pixel aligned", () => {
    const l = layoutPages({ ...base, pages: pages(3) });
    expect(l.s).toBeCloseTo(PX_PER_PT);
    expect(l.scale).toBeCloseTo(PX_PER_PT * 2);
    expect(l.rows).toHaveLength(3);
    expect(l.boxes[0].y).toBe(PAD);
    expect(l.boxes[1].y).toBeCloseTo(PAD + 792 * PX_PER_PT + GAP, 0);
    expect(l.boxes[0].x).toBeCloseTo((1200 - 612 * PX_PER_PT) / 2, 0);
    for (const b of l.boxes) expect((b.x * 2) % 1).toBe(0);
    expect(l.height).toBeCloseTo(PAD * 2 + 3 * 792 * PX_PER_PT + 2 * GAP, 0);
  });

  it("puts several pages in a row when they fit, unless single column", () => {
    const small = layoutPages({ ...base, zoom: 0.3, pages: pages(10) });
    expect(small.rows[0].last - small.rows[0].first + 1).toBeGreaterThan(1);
    const single = layoutPages({ ...base, zoom: 0.3, pages: pages(10), singleColumn: true });
    expect(single.rows).toHaveLength(10);
  });

  it("lays pages side by side in one row", () => {
    const l = layoutPages({ ...base, pages: pages(4), arrangement: "sideToSide" });
    expect(l.horizontal).toBe(true);
    expect(l.boxes[1].x).toBeGreaterThan(l.boxes[0].x + l.boxes[0].w);
    expect(new Set(l.boxes.map((b) => b.y)).size).toBe(1);
  });
});

describe("hit testing", () => {
  const l = layoutPages({ ...base, pages: pages(100) });
  it("finds the pages in a band by binary search", () => {
    const b = l.boxes[50];
    expect(pagesIn(l, 0, b.y + 10, 1200, b.y + 20)).toEqual([50]);
    expect(pagesIn(l, 0, b.y - GAP / 2, 1200, b.y + 1)).toEqual([50]);
    expect(pagesIn(l, 0, l.boxes[49].y, 1200, b.y + 1)).toEqual([49, 50]);
  });
  it("maps points between and beside pages to the nearest page", () => {
    const b = l.boxes[10];
    expect(pageAt(l, b.x + 5, b.y + 5)).toBe(10);
    expect(pageAt(l, 2, b.y + 5)).toBe(10);
    expect(pageAt(l, b.x + 5, b.y - GAP / 2 + 1)).toBe(10);
    expect(pageAt(l, b.x + 5, b.y - GAP / 2 - 1)).toBe(9);
  });
});

describe("tiles", () => {
  it("covers the visible part of a page, visible tiles first", () => {
    const l = layoutPages({ ...base, pages: pages(2) });
    const b = l.boxes[0];
    const view = { left: 0, top: 0, right: 1200, bottom: 800 };
    const area = { left: 0, top: -400, right: 1200, bottom: 1600 };
    const tiles = tilesIn(l, pages(2), 0, area, view);
    const pw = Math.ceil(612 * l.scale);
    const cols = Math.ceil(pw / TILE);
    expect(new Set(tiles.map((t) => t.tx)).size).toBe(cols);
    const firstHidden = tiles.findIndex((t) => !t.inView);
    expect(tiles.slice(firstHidden).every((t) => !t.inView)).toBe(true);
    // A tile row straddling the viewport's bottom is in view.
    const bottomRow = Math.floor(((800 - b.y) * 2) / TILE);
    expect(tiles.some((t) => t.ty === bottomRow && t.inView)).toBe(true);
  });
  it("asks for nothing off the page", () => {
    const l = layoutPages({ ...base, pages: pages(1) });
    expect(tilesIn(l, pages(1), 0, { left: 0, top: 5000, right: 10, bottom: 6000 }, { left: 0, top: 5000, right: 10, bottom: 6000 })).toEqual([]);
  });
});

describe("fit and reveal", () => {
  it("fits page width and one page", () => {
    const w = fitZoom("pageWidth", pages(1), 0, 1000, 800)!;
    expect(612 * PX_PER_PT * w).toBeCloseTo(1000 - 2 * PAD);
    const one = fitZoom("onePage", pages(1), 0, 1000, 800)!;
    expect(792 * PX_PER_PT * one).toBeCloseTo(800 - 2 * PAD);
    expect(fitZoom("", pages(1), 0, 1000, 800)).toBeNull();
  });
  it("scrolls the least to reveal a rect", () => {
    const view = { left: 0, top: 1000, width: 800, height: 600 };
    expect(revealScroll({ x: 10, y: 1100, w: 1, h: 20 }, view)).toEqual({ left: 0, top: 1000 });
    expect(revealScroll({ x: 10, y: 1700, w: 1, h: 20 }, view).top).toBe(1700 + 20 - 600 + 32);
    expect(revealScroll({ x: 10, y: 900, w: 1, h: 20 }, view).top).toBe(900 - 32);
  });
});
