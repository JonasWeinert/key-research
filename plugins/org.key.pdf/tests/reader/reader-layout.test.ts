import { describe, expect, it } from 'vitest';
import { readerHorizontalGeometry, readerPageWindow, fitPageZoom, fitWidthScale, placePageRows, spreadColumns } from '../../ui/reader/pdfjs/reader-layout';

describe('floating reader panel geometry', () => {
  it('adds reachable scroll range without moving or shrinking the page', () => {
    const closed = readerHorizontalGeometry(900, 700, 24, 0);
    const open = readerHorizontalGeometry(900, 700, 24, 338);

    expect(open.pageLeft(700)).toBe(closed.pageLeft(700));
    expect(open.baseContentWidth).toBe(closed.baseContentWidth);
    expect(open.contentWidth - closed.contentWidth).toBe(338);
    expect(open.contentWidth - 900).toBe(338);
  });

  it('keeps zoomed pages padded and adds the panel range after that width', () => {
    const geometry = readerHorizontalGeometry(900, 1200, 24, 338);

    expect(geometry.baseContentWidth).toBe(1248);
    expect(geometry.pageLeft(1200)).toBe(24);
    expect(geometry.contentWidth).toBe(1586);
  });
});

describe('large-document viewport selection', () => {
  it('matches intersection across variable-height pages, gaps and document edges', () => {
    let top = 24;
    const pages = Array.from({ length: 10_000 }, (_, index) => {
      const page = { top, height: 400 + index % 600 }; top += page.height + 16; return page;
    });
    for (const y of [-1000, 25, 500, 70123, top - 300, top + 500]) {
      const [start, end] = readerPageWindow(pages, y, y + 800);
      expect(pages.slice(start, end)).toEqual(pages.filter(p => p.top + p.height >= y && p.top <= y + 800));
    }
    expect(readerPageWindow([], 0, 100)).toEqual([0, 0]);
  });
});

describe('fit page', () => {
  it('zooms a portrait page so all of it fits under the toolbar', () => {
    // 1048 px wide view fits a 500-wide page at 2×; 840 px of height fits a 700-high page at 1.2×.
    expect(fitPageZoom(1048, 932, 500, 700, 24, 44)).toBeCloseTo(0.6);
  });
  it('stays within the reader zoom limits', () => {
    expect(fitPageZoom(4000, 200, 500, 700, 24, 0)).toBe(0.2);
    expect(fitPageZoom(300, 9000, 500, 100, 24, 0)).toBe(5);
  });
});

describe('two-page view', () => {
  it('lays pages out in pairs, each centred in its column, rows as tall as their tallest page', () => {
    const pages = [{ width: 100, height: 140 }, { width: 80, height: 120 }, { width: 100, height: 140 }];
    const { places, end } = placePageRows(pages, 2, 100, 10, 0, 16);
    expect(places).toEqual([{ left: 10, top: 0 }, { left: 136, top: 0 }, { left: 10, top: 156 }]);
    expect(end).toBe(312);
  });
  it('keeps one page per row exactly as before', () => {
    const { places } = placePageRows([{ width: 100, height: 140 }, { width: 60, height: 80 }], 1, 100, 50, 24, 16);
    expect(places).toEqual([{ left: 50, top: 24 }, { left: 70, top: 180 }]);
  });
  it('fits the width of two pages, and needs two pages to show two', () => {
    expect(fitWidthScale(1064, 500, 24, 2, 16)).toBe(1);
    expect(fitWidthScale(1048, 500, 24)).toBe(2);
    expect(spreadColumns('two', 1)).toBe(1);
    expect(spreadColumns('two', 5)).toBe(2);
  });
});
