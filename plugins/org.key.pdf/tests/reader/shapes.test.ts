import { describe, expect, it } from 'vitest';
import { newInk, newRegion, shapeBox, simplifyStroke, splitAnnotations, type ReaderShape } from '../../ui/reader/pdfjs/reader-model';
import { strokePath } from '../../ui/reader/pdfjs/shape-layer';

describe('drawings on PDF pages (R14)', () => {
  it('makes an area from two corners in either order and ignores a click', () => {
    const area = newRegion('doc', 2, [0.6, 0.5], [0.2, 0.1], 'green')!;
    expect(area).toMatchObject({ kind: 'region', documentId: 'doc', color: 'green', anchor: { kind: 'region', page: 2, x: 0.2, y: 0.1 } });
    expect(area.anchor.kind === 'region' && [area.anchor.width, area.anchor.height].map(n => +n.toFixed(6))).toEqual([0.4, 0.4]);
    expect(newRegion('doc', 0, [0.5, 0.5], [0.502, 0.6], 'green')).toBeNull();
    // Kept on the page.
    const off = newRegion('doc', 0, [-0.2, 0.5], [0.3, 1.4], 'green')!;
    expect(shapeBox(off)).toEqual({ x: 0, y: 0.5, width: 0.3, height: 0.5 });
  });

  it('keeps pen strokes small: close points dropped, the last point kept, rounded on the page', () => {
    const points: Array<[number, number]> = [[0.1, 0.1], [0.1005, 0.1], [0.101, 0.1001], [0.2, 0.2], [0.20004, 0.20004]];
    expect(simplifyStroke(points)).toEqual([[0.1, 0.1], [0.2, 0.2]]);
    expect(simplifyStroke([[1.2, -0.1]])).toEqual([[1, 0]]);
    const ink = newInk('doc', 1, [points, []], 'blue')!;
    expect(ink.anchor).toMatchObject({ kind: 'ink', page: 1, strokes: [{ points: [[0.1, 0.1], [0.2, 0.2]] }] });
    expect(newInk('doc', 1, [[]], 'blue')).toBeNull();
    expect(shapeBox(ink)).toEqual({ x: 0.1, y: 0.1, width: 0.1, height: 0.1 });
  });

  it('reads drawings apart from text marks and bookmarks, and leaves malformed ones out', () => {
    const area = newRegion('doc', 0, [0.1, 0.1], [0.5, 0.5], 'orange') as ReaderShape;
    const ink = newInk('doc', 3, [[[0.1, 0.1], [0.4, 0.4]]], 'orange') as ReaderShape;
    const broken = { ...ink, id: 'b', anchor: { kind: 'ink', page: 3 } } as unknown as ReaderShape;
    const { marks, bookmarks, shapes } = splitAnnotations([area, ink, broken]);
    expect(marks).toEqual([]);
    expect(bookmarks).toEqual([]);
    expect(shapes.map(s => s.id)).toEqual([area.id, ink.id]);
  });

  it('draws a stroke in page units, a single point as a dot', () => {
    expect(strokePath([[0, 0], [0.5, 1]], 200, 100)).toBe('M0.00 0.00L100.00 100.00');
    expect(strokePath([[0.5, 0.5]], 200, 100)).toBe('M100.00 50.00l0.01 0');
  });
});
