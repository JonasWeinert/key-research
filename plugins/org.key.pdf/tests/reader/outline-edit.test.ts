import { describe, expect, it } from 'vitest';
import { insertHeading, relevel, removeHeading, type OutlineEntry } from '../../ui/reader/pdfjs/OutlinePanel';

const outline: OutlineEntry[] = [
  { title: 'Introduction', page: 0, depth: 0 },
  { title: 'Method', page: 2, depth: 0, destinationY: 0.1 },
  { title: 'Sample', page: 2, depth: 1, destinationY: 0.5 },
  { title: 'Measures', page: 3, depth: 1 },
  { title: 'Results', page: 5, depth: 0 },
];

describe('editing the outline (R12)', () => {
  it('adds a heading in page order at the level of the one before it', () => {
    const added = insertHeading(outline, { title: 'Page 3', page: 2, depth: 0, destinationY: 0.7 });
    expect(added.map(e => e.title)).toEqual(['Introduction', 'Method', 'Sample', 'Page 3', 'Measures', 'Results']);
    expect(added[3].depth).toBe(1);
    expect(insertHeading([], { title: 'First', page: 4, depth: 3 })[0].depth).toBe(0);
  });

  it('moves a heading a level in or out and keeps the ones under it below it', () => {
    const out = relevel(outline, 1, 1);
    expect(out.map(e => e.depth)).toEqual([0, 1, 2, 2, 0]);
    expect(relevel(out, 1, -1).map(e => e.depth)).toEqual([0, 0, 1, 1, 0]);
    // Never more than one below the heading before it, never above the top.
    expect(relevel(outline, 2, 1)[2].depth).toBe(1);
    expect(relevel(outline, 0, -1)[0].depth).toBe(0);
  });

  it('removes a heading and lifts the ones that would hang too deep', () => {
    const removed = removeHeading(outline, 1);
    expect(removed.map(e => [e.title, e.depth])).toEqual([
      ['Introduction', 0],
      ['Sample', 1],
      ['Measures', 1],
      ['Results', 0],
    ]);
    expect(removeHeading(outline, 0)[0]).toMatchObject({ title: 'Method', depth: 0 });
  });
});
