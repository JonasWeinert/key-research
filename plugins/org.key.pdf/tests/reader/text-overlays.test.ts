import { describe, expect, it } from 'vitest';
import type { NativeTextPage } from '../../ui/reader/engines/types';
import { characterIndexAtPoint, linkOverlayClass } from '../../ui/reader/pdfjs/text-overlays';

const page: NativeTextPage = {
  page: 0,
  text: 'Wide',
  characters: [
    { value: 'W', bounds: { left: 0.1, top: 0.2, right: 0.18, bottom: 0.24 } },
    { value: 'i', bounds: { left: 0.18, top: 0.2, right: 0.2, bottom: 0.24 } },
    { value: 'd', bounds: { left: 0.2, top: 0.2, right: 0.24, bottom: 0.24 } },
    { value: 'e', bounds: { left: 0.24, top: 0.2, right: 0.28, bottom: 0.24 } },
  ],
};

describe('backend character hit testing', () => {
  it('uses the PDF character boxes rather than assumed browser glyph widths', () => {
    expect(characterIndexAtPoint(page, 0.19, 0.22, 1_000, 1_400)).toBe(1);
    expect(characterIndexAtPoint(page, 0.215, 0.22, 1_000, 1_400)).toBe(2);
  });

  it('chooses the closest character at a boundary or small text gap', () => {
    expect(characterIndexAtPoint(page, 0.199, 0.22, 1_000, 1_400)).toBe(1);
    expect(characterIndexAtPoint(page, 0.201, 0.22, 1_000, 1_400)).toBe(2);
  });

  it('does not snap a pointer far outside the text to an unrelated character', () => {
    expect(characterIndexAtPoint(page, 0.8, 0.8, 1_000, 1_400)).toBeNull();
  });
});

describe('visible text layer demand', () => {
  it('stops an older load loop once a newer view asks for its pages', async () => {
    const { PdfJsTextOverlayManager } = await import('../../ui/reader/pdfjs/text-overlays');
    const manager = Object.create(PdfJsTextOverlayManager.prototype) as {
      destroyed: boolean;
      visibleDemand: number;
      ensurePage: (page: number) => Promise<void>;
      ensureVisiblePages: (pages: Iterable<number>) => Promise<void>;
    };
    manager.destroyed = false;
    manager.visibleDemand = 0;
    const loaded: number[] = [];
    const gates = new Map<number, () => void>();
    manager.ensurePage = (page: number) =>
      new Promise<void>(resolve => {
        loaded.push(page);
        gates.set(page, resolve);
      });
    const first = manager.ensureVisiblePages([1, 2, 3]);
    const second = manager.ensureVisiblePages([9, 10]);
    // Page 1 was under way when the view moved on; the old loop stops after it.
    gates.get(1)!();
    gates.get(9)!();
    await new Promise(resolve => setTimeout(resolve, 0));
    gates.get(10)!();
    await Promise.all([first, second]);
    expect(loaded).toEqual([1, 9, 10]);
  });
});

describe('link marks setting', () => {
  it('keeps link and citation boxes to click but drops their marks when turned off', () => {
    expect(linkOverlayClass(false, true)).toBe('pdfjs-link-overlay');
    expect(linkOverlayClass(true, true)).toBe('pdfjs-link-overlay citation');
    expect(linkOverlayClass(true, false)).toBe('pdfjs-link-overlay citation unmarked');
  });
});
