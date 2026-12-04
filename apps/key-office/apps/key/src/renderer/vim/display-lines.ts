// Vim's `j`/`k` by drawn line in a note: a paragraph wraps into several lines on screen, and
// moving through them is what a writer expects (Vim's `gj`/`gk`; `gj`/`gk` here go by
// paragraph). The editor's layout says where each column is drawn (`coords`); this walks the
// columns of the core's lines from the caret, so it needs nothing on screen (a line scrolled
// out of view is measured like any other).
import type { Pos } from "./core";

export interface DrawnRect { top: number; bottom: number; left: number }
/** Where column `ch` of core line `line` is drawn, or null when it isn't (no layout). */
export type ColumnCoords = (line: number, ch: number) => DrawnRect | null;

/** The drawn line `count` lines below (`down`) or above `from` in `lines` (each a core line's
 *  length), keeping the column `goal` (px; the caret's own when undefined). `from` when there
 *  is no line that way; undefined without a layout. */
export function displayLineTarget(lengths: readonly number[], coords: ColumnCoords, from: Pos, down: boolean, count: number, goal?: number): { to: Pos; goal: number } | undefined {
  const start = coords(from.line, from.ch);
  if (!start || (start.top === 0 && start.bottom === 0 && start.left === 0)) return undefined;
  const x = goal ?? start.left;
  // Two columns are on one drawn line when their boxes overlap by more than half a line.
  const same = (a: DrawnRect, b: DrawnRect) => Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > Math.max(1, (a.bottom - a.top) / 2);
  /** The column of the drawn line that holds `(line, at)` nearest to `x`. */
  const nearest = (line: number, at: number): Pos => {
    const row = coords(line, at);
    if (!row) return { line, ch: at };
    let best = at, dist = Math.abs(row.left - x);
    for (const step of [-1, 1]) {
      for (let ch = at + step; ch >= 0 && ch <= lengths[line]; ch += step) {
        const r = coords(line, ch);
        if (!r || !same(r, row)) break;
        const d = Math.abs(r.left - x);
        if (d < dist) { best = ch; dist = d; }
      }
    }
    return { line, ch: best };
  };
  let at = from;
  for (let n = 0; n < count; n++) {
    const here = coords(at.line, at.ch);
    if (!here) break;
    let next: Pos | null = null;
    if (down) {
      for (let ch = at.ch + 1; ch <= lengths[at.line]; ch++) {
        const r = coords(at.line, ch);
        if (r && !same(r, here) && r.top > here.top) { next = nearest(at.line, ch); break; }
      }
      if (!next && at.line + 1 < lengths.length) next = nearest(at.line + 1, 0);
    } else {
      // The start of the caret's drawn line, then the line before it.
      let rowStart = at.ch;
      while (rowStart > 0) { const r = coords(at.line, rowStart - 1); if (!r || !same(r, here)) break; rowStart--; }
      if (rowStart > 0) next = nearest(at.line, rowStart - 1);
      else if (at.line > 0) next = nearest(at.line - 1, lengths[at.line - 1]);
    }
    if (!next) break;
    at = next;
  }
  return { to: at, goal: x };
}
