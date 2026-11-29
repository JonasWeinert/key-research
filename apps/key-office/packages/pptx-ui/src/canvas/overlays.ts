// What the slide canvas draws over the tiles besides the kit's caret, selection and handles, from
// what the PPTX host sends: exact selection quads on turned text, input-method underlines, drag
// feedback (smart guides, marquee, the shape or freeform being drawn, connection sites, ink), the
// gridlines at the host's spacing and the drawing guides. All are kit decorations (rectangles, or
// strips along a line) in slide points.
import type { Decoration } from "@key/office-kit/state/editor";
import type { PageSize } from "@key/office-kit/engine/protocol";

type Pt = [number, number];
type Line = [Pt, Pt];

export interface OverlayInput {
  page: number;
  /** Px per slide point on screen (zoom × 96/72): strips this many px thick become points. */
  scale: number;
  quads?: [Pt, Pt, Pt, Pt][];
  composition?: { from: Pt; to: Pt; thick: boolean }[];
  feedback?: {
    guides?: { vertical: boolean; pos: number; from: number; to: number }[];
    marquee?: { page: number; x: number; y: number; w: number; h: number };
    preview?: { rect: { page: number; x: number; y: number; w: number; h: number }; preset: string; ends?: [Pt, Pt] };
    path?: Pt[];
    sites?: Pt[];
    glue?: Pt;
    ink?: [number, number, number][];
    guideDrag?: [number, number];
  } | null;
  /** Gridlines every `spacing` points over the slide (`size`), when shown. */
  grid?: { spacing: number; size: PageSize } | null;
  /** Drawing guides (shown with View › Guides). */
  guides?: { vertical: boolean; pos: number }[] | null;
  size?: PageSize;
}

const bounds = (page: number, [a, b]: Line, thick: number) => ({ page, x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]) - thick / 2, w: Math.abs(b[0] - a[0]), h: thick });
const strip = (page: number, line: Line, px: number, scale: number, className: string): Decoration => {
  const thick = px / Math.max(0.01, scale);
  return { className, rect: { ...bounds(page, line, thick), h: thick }, line };
};

/** A quad (top-left, top-right, bottom-right, bottom-left) as a strip through its middle, as tall as it. */
export function quadStrip(page: number, q: [Pt, Pt, Pt, Pt], className: string): Decoration {
  const [tl, tr, br, bl] = q;
  const a: Pt = [(tl[0] + bl[0]) / 2, (tl[1] + bl[1]) / 2];
  const b: Pt = [(tr[0] + br[0]) / 2, (tr[1] + br[1]) / 2];
  const h = Math.hypot(bl[0] - tl[0], bl[1] - tl[1]);
  return { className, rect: { ...bounds(page, [a, b], h), h }, line: [a, b] };
}

/** At most `max` lines a step of `spacing` over `length` (a multiple of it when finer). */
export function gridSteps(spacing: number, length: number, max = 160): number[] {
  if (!(spacing > 0) || !(length > 0)) return [];
  const step = spacing * Math.max(1, Math.ceil(length / spacing / max));
  const out: number[] = [];
  for (let v = step; v < length - 0.01; v += step) out.push(v);
  return out;
}

export function slideOverlays(o: OverlayInput): Record<string, Decoration[]> {
  const { page, scale } = o;
  const out: Record<string, Decoration[]> = {};
  out["pptx.quads"] = (o.quads ?? []).map((q) => quadStrip(page, q, "kpx-sel-quad"));
  out["pptx.composition"] = (o.composition ?? []).map((u) => strip(page, [u.from, u.to], u.thick ? 2 : 1, scale, `kpx-ime${u.thick ? " is-thick" : ""}`));

  const f = o.feedback;
  const fb: Decoration[] = [];
  for (const g of f?.guides ?? [])
    fb.push({ className: "kpx-smart-guide", rect: g.vertical ? { page, x: g.pos, y: Math.min(g.from, g.to), w: 0.01, h: Math.abs(g.to - g.from) } : { page, x: Math.min(g.from, g.to), y: g.pos, w: Math.abs(g.to - g.from), h: 0.01 } });
  if (f?.marquee) fb.push({ className: "kpx-marquee", rect: f.marquee });
  if (f?.preview) {
    const ends = f.preview.ends;
    if (ends) fb.push(strip(page, ends, 1.5, scale, "kpx-draw-line"));
    else fb.push({ className: `kpx-draw-box${f.preview.preset === "ellipse" ? " is-ellipse" : ""}`, rect: { ...f.preview.rect, page } });
  }
  const path = f?.path ?? [];
  for (let i = 1; i < path.length; i++) fb.push(strip(page, [path[i - 1], path[i]], 1.5, scale, "kpx-draw-line"));
  const ink = f?.ink ?? [];
  for (let i = 1; i < ink.length; i++) {
    const [x0, y0] = ink[i - 1];
    const [x1, y1, p] = ink[i];
    fb.push(strip(page, [[x0, y0], [x1, y1]], Math.max(1, 3 * (p || 0.5)), scale, "kpx-ink"));
  }
  const dot = 7 / Math.max(0.01, scale);
  for (const [x, y] of f?.sites ?? []) fb.push({ className: "kpx-site", rect: { page, x: x - dot / 2, y: y - dot / 2, w: dot, h: dot } });
  if (f?.glue) fb.push({ className: "kpx-site is-glue", rect: { page, x: f.glue[0] - dot / 2, y: f.glue[1] - dot / 2, w: dot, h: dot } });
  out["pptx.feedback"] = fb;

  const size = o.size;
  const grid: Decoration[] = [];
  if (o.grid && size) {
    const hair = 1 / Math.max(0.01, scale);
    for (const x of gridSteps(o.grid.spacing, size.w)) grid.push({ className: "kpx-gridline", rect: { page, x, y: 0, w: hair, h: size.h } });
    for (const y of gridSteps(o.grid.spacing, size.h)) grid.push({ className: "kpx-gridline", rect: { page, x: 0, y, w: size.w, h: hair } });
  }
  out["pptx.grid"] = grid;

  const guides: Decoration[] = [];
  if (o.guides && size) {
    const ext = size.extent ?? { x: 0, y: 0, w: size.w, h: size.h };
    const hair = 1 / Math.max(0.01, scale);
    o.guides.forEach((g, i) => {
      const pos = f?.guideDrag && f.guideDrag[0] === i ? f.guideDrag[1] : g.pos;
      guides.push({ className: g.vertical ? "kpx-guide is-v" : "kpx-guide is-h", rect: g.vertical ? { page, x: pos, y: ext.y, w: hair, h: ext.h } : { page, x: ext.x, y: pos, w: ext.w, h: hair } });
    });
  }
  out["pptx.guides"] = guides;
  return out;
}
