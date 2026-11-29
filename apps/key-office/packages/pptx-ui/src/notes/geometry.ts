// The notes pane's arithmetic, free of the DOM: points to pixels, the pointer's place in the notes
// area, click counting, what a right click is over, and when the notes picture is stale.
import type { ProofMark, PageRect } from "../engine/protocol";

/** CSS px per point at the notes' 100 % (the kit's: 1 pt = 96/72 px). */
export const PX_PER_PT = 96 / 72;
/** Two presses this close in time and place make a double (then triple) click. */
export const DOUBLE_CLICK_MS = 500;
const CLICK_SLOP = 5;

/** The notes' text width in points for a text area `px` CSS px wide (half points, at least 1). */
export function textWidthPt(px: number, zoom = 1): number {
  const pt = px / (PX_PER_PT * zoom);
  return Math.max(1, Math.round(pt * 2) / 2);
}

/** Device pixels per point for `notes.render`. */
export function renderScale(dpr: number, zoom = 1): number {
  const s = (Number.isFinite(dpr) && dpr > 0 ? dpr : 1) * PX_PER_PT * zoom;
  return Math.min(16, Math.round(s * 10000) / 10000);
}

/** A client point in the notes area's points, `origin` the client px of the text's top left;
 *  clamped to the text's width and below its top (the host finds the nearest place). */
export function toNotesPt(clientX: number, clientY: number, origin: { left: number; top: number }, widthPt: number, zoom = 1): { x: number; y: number } {
  const k = PX_PER_PT * zoom;
  const x = (clientX - origin.left) / k;
  const y = (clientY - origin.top) / k;
  return { x: Math.min(Math.max(0, x), Math.max(0, widthPt)), y: Math.max(0, y) };
}

export interface ClickState {
  count: number;
  t: number;
  x: number;
  y: number;
}

/** The click count of a press at `now` (1, 2, 3; a fourth starts again at 1 as text editors do). */
export function nextClicks(prev: ClickState, now: number, x: number, y: number, button: number): ClickState {
  const near = Math.abs(x - prev.x) < CLICK_SLOP && Math.abs(y - prev.y) < CLICK_SLOP;
  const again = button === 0 && near && now - prev.t < DOUBLE_CLICK_MS && prev.count < 3;
  return { count: again ? prev.count + 1 : 1, t: now, x, y };
}

/** Whether a point (notes points) is inside one of the selection's rectangles. */
export function inRects(rects: readonly PageRect[] | undefined, x: number, y: number): boolean {
  return !!rects?.some((r) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h);
}

/** Height above a squiggle that still counts as its word (points: a 12 pt line and some). */
const WORD_ABOVE = 15;
const WORD_BELOW = 4;

/** The notes' spelling or grammar mark under a point (notes points), if any. */
export function markAt(marks: readonly ProofMark[], x: number, y: number): ProofMark | null {
  for (const m of marks) {
    for (const [a, b] of m.lines) {
      const [x0, x1] = a[0] <= b[0] ? [a[0], b[0]] : [b[0], a[0]];
      const ly = (a[1] + b[1]) / 2;
      if (x >= x0 - 1 && x <= x1 + 1 && y >= ly - WORD_ABOVE && y <= ly + WORD_BELOW) return m;
    }
  }
  return null;
}

/** The marks the notes pane draws: the notes' own (the slide's are the canvas's). */
export function notesMarks(marks: readonly ProofMark[] | undefined): ProofMark[] {
  return (marks ?? []).filter((m) => m.notes && m.lines?.length);
}

/** The box a mark's word covers, in notes points (for the context menu's `hover.rect`). */
export function markRect(m: ProofMark, page: number): PageRect {
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (const [a, b] of m.lines) {
    x0 = Math.min(x0, a[0], b[0]);
    x1 = Math.max(x1, a[0], b[0]);
    y0 = Math.min(y0, a[1], b[1]);
    y1 = Math.max(y1, a[1], b[1]);
  }
  if (!Number.isFinite(x0)) return { page, x: 0, y: 0, w: 0, h: 0 };
  return { page, x: x0, y: y0 - WORD_ABOVE + 2, w: x1 - x0, h: WORD_ABOVE };
}

/** What the picture needs: drawn at `rev` and `scale`, the layout at `want` and `scale` now. */
export function needsRender(drawn: { rev: number; scale: number } | null, want: { rev: number } | null, scale: number): boolean {
  if (!want) return false;
  return !drawn || drawn.rev < want.rev || Math.abs(drawn.scale - scale) > 1e-4;
}

/** The scroll position that keeps a caret (`top`..`top + h`, content px) in a viewport `height`
 *  tall scrolled to `scrollTop`, with `pad` px of air; null when it is visible already. */
export function scrollToShow(scrollTop: number, height: number, top: number, h: number, pad = 4): number | null {
  if (top - pad < scrollTop) return Math.max(0, top - pad);
  if (top + h + pad > scrollTop + height) return Math.max(0, top + h + pad - height);
  return null;
}

/** A computed `rgb(r, g, b)` / `rgba(…)` / `#rrggbb` colour as `#rrggbb` (opaque only); "" otherwise. */
export function hexOf(color: string): string {
  const c = color.trim();
  if (/^#[0-9a-f]{6}$/i.test(c)) return c.toLowerCase();
  const m = /^rgba?\(\s*(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)\s*(?:[,/]\s*([\d.]+%?)\s*)?\)$/i.exec(c);
  if (!m) return "";
  if (m[4] !== undefined && (m[4].endsWith("%") ? parseFloat(m[4]) < 100 : parseFloat(m[4]) < 1)) return "";
  return `#${[m[1], m[2], m[3]].map((v) => Math.max(0, Math.min(255, Math.round(Number(v)))).toString(16).padStart(2, "0")).join("")}`;
}
