// Spelling and grammar marks on the slide, the pure parts: the squiggles the canvas draws from
// `patch.proofing` (a strip along each from–to line, so marks under turned text follow it), the
// mark under a right-click, and the context menu's proofing rows.
import type { Decoration } from "@key/office-kit/state/editor";
import type { Caret, ProofMark, Proofing } from "../engine/protocol";

/** Squiggle thickness in CSS pixels at any zoom (the strip the CSS draws the wave or double line
 *  in), as Word and PowerPoint keep it. */
export const SQUIGGLE_PX = 3.5;
/** The strip's height in slide points for its bounds (hit tests, what is visible). */
export const SQUIGGLE = 2.6;

/** The slide marks of `proofing` as line decorations on page `page` (notes marks are the notes pane's). */
export function squiggles(proofing: Proofing | null, page: number): Decoration[] {
  if (!proofing || proofing.surface !== page) return [];
  const out: Decoration[] = [];
  for (const m of proofing.marks) {
    if (m.notes) continue;
    const className = m.kind === "grammar" ? "kpx-proof kpx-proof-grammar" : "kpx-proof kpx-proof-spelling";
    for (const [[x1, y1], [x2, y2]] of m.lines) {
      if (![x1, y1, x2, y2].every(Number.isFinite) || Math.hypot(x2 - x1, y2 - y1) < 0.5) continue;
      out.push({
        className,
        rect: { page, x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.max(Math.abs(x2 - x1), 0.5), h: SQUIGGLE },
        line: [[x1, y1], [x2, y2]],
        thickness: SQUIGGLE_PX,
      });
    }
  }
  return out;
}

/** How far point `p` is along line `a`→`b` (0..1 between them) and above it (points; the side
 *  the text is on: left of the line's direction, which is up for text that isn't turned). */
export function alongAndAbove(p: [number, number], a: [number, number], b: [number, number]): { t: number; up: number; len: number } {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = Math.hypot(dx, dy) || 1;
  const px = p[0] - a[0];
  const py = p[1] - a[1];
  const t = (px * dx + py * dy) / (len * len);
  // The left normal in y-down coordinates: (dy, -dx) / len.
  const up = (px * dy - py * dx) / len;
  return { t, up, len };
}

/** The text height a mark's word likely has: about two average character widths per em. */
function emOf(m: ProofMark, len: number): number {
  const chars = Math.max(1, m.end - m.start);
  return Math.max(8, Math.min(200, (2 * len) / chars));
}

/** The slide mark whose word is under `at` (slide points), the nearest when several are. */
export function markAt(marks: ProofMark[], at: { x: number; y: number } | null | undefined): ProofMark | null {
  if (!at) return null;
  let best: ProofMark | null = null;
  let bestScore = Infinity;
  for (const m of marks) {
    if (m.notes) continue;
    for (const [a, b] of m.lines) {
      const { t, up, len } = alongAndAbove([at.x, at.y], a, b);
      const em = emOf(m, len);
      const slack = 1.5 / len;
      if (t < -slack || t > 1 + slack) continue;
      // From a little under the squiggle to the top of the word.
      if (up < -0.4 * em || up > 1.15 * em) continue;
      const score = Math.abs(up - 0.4 * em);
      if (score < bestScore) {
        bestScore = score;
        best = m;
      }
    }
  }
  return best;
}

/** The mark the caret is in (its foot on the squiggle's span), when nothing was clicked. */
export function markAtCaret(marks: ProofMark[], caret: Caret | null | undefined): ProofMark | null {
  if (!caret) return null;
  const foot: [number, number] = caret.x2 !== undefined && caret.y2 !== undefined ? [caret.x2, caret.y2] : [caret.x, caret.y + caret.h];
  for (const m of marks) {
    if (m.notes) continue;
    for (const [a, b] of m.lines) {
      const { t, up } = alongAndAbove(foot, a, b);
      if (t >= -0.01 && t <= 1.01 && Math.abs(up) <= Math.max(4, caret.h * 0.5)) return m;
    }
  }
  return null;
}

/** What the right-click was over: the notes pane's own mark (`hover: {kind: "proofing", mark}`),
 *  else the slide mark under the click, else the one at the caret. */
export function contextMark(request: { hover?: unknown; at?: { page: number; x: number; y: number } | null } | null, proofing: Proofing | null, caret?: Caret | null): ProofMark | null {
  if (!request) return null;
  const hover = request.hover as { kind?: string; mark?: ProofMark } | null | undefined;
  if (hover?.kind === "proofing" && hover.mark && typeof hover.mark.id === "string") return hover.mark;
  if (!proofing) return null;
  if (request.at) return request.at.page === proofing.surface ? markAt(proofing.marks, request.at) : null;
  return caret && caret.page === proofing.surface ? markAtCaret(proofing.marks, caret) : null;
}

/** The state the context menu shows for a mark: its corrections still coming, known, or failed. */
export type Suggestions = string[] | "checking";

/** The proofing rows' content, before they become menu items (tested without the kit's menus). */
export interface ProofRows {
  heading: string;
  suggestions: Suggestions;
  /** Ignore All and Add to Dictionary (spelling only, as Word and PowerPoint offer them). */
  dictionary: boolean;
}

export function proofRows(mark: ProofMark, suggestions: Suggestions): ProofRows {
  const spelling = mark.kind !== "grammar";
  const own = !spelling && mark.suggestions?.length ? mark.suggestions : null;
  return {
    heading: spelling ? "Possible spelling mistake" : mark.message || "Possible grammar issue",
    suggestions: own ?? (suggestions === "checking" ? "checking" : suggestions.slice(0, 6)),
    dictionary: spelling,
  };
}
