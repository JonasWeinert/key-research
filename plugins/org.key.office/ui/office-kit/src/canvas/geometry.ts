// Page arrangement and tile maths: pure functions, no DOM. Units: page points (pt) from the host,
// CSS px on screen ("content px" = from the scrolled content's top left), device px for tiles.
import type { PageRect, PageSize } from "../engine/protocol";

/** CSS px per point at 100 % zoom: 96 dpi, as Word and Key's PDF reader show pages. */
export const PX_PER_PT = 96 / 72;
/** Tile edge, device px. */
export const TILE = 512;
export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 5;
/** Room around the pages (CSS px) and between them. */
export const PAD = 24;
export const GAP = 16;

/** `single`: one page (a slide) centred on a pasteboard, the others not laid out. */
export type Arrangement = "vertical" | "grid" | "sideToSide" | "single";

export interface LayoutInput {
  pages: PageSize[];
  zoom: number;
  viewportW: number;
  viewportH: number;
  dpr: number;
  arrangement: Arrangement;
  /** One page per row whatever the zoom (View › One Page, Page Width). */
  singleColumn: boolean;
  /** Web layout: pages touch, no room around them. */
  gapless?: boolean;
  /** At least this many pages per row (Multiple Pages / the engine's side to side: 2). */
  minColumns?: number;
  /** `single`: the page shown. */
  only?: number;
  /** Room around the pages (CSS px); default PAD. */
  pad?: number;
}

export interface PageBox {
  /** Content px, device-pixel aligned. */
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Layout {
  /** CSS px per point. */
  s: number;
  /** Device px per point (the tile scale). */
  scale: number;
  dpr: number;
  boxes: PageBox[];
  /** Rows of page indices (one row per page when vertical, one row in all when side to side). */
  rows: { top: number; bottom: number; first: number; last: number }[];
  width: number;
  height: number;
  horizontal: boolean;
}

export const clampZoom = (z: number): number => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Number.isFinite(z) ? z : 1));

const snap = (v: number, dpr: number) => Math.round(v * dpr) / dpr;

export function layoutPages(input: LayoutInput): Layout {
  const { pages, dpr, viewportW, viewportH } = input;
  const s = clampZoom(input.zoom) * PX_PER_PT;
  const scale = s * dpr;
  const gap = input.gapless ? 0 : GAP;
  const pad = input.gapless ? 0 : PAD;
  const boxes: PageBox[] = new Array(pages.length);
  const rows: Layout["rows"] = [];
  if (input.arrangement === "single") {
    // One page centred in the viewport (or with `pad` around it when larger); the other pages
    // have no box, so nothing is drawn, hit or fetched for them.
    const i = Math.min(Math.max(input.only ?? 0, 0), pages.length - 1);
    const p = pages[i];
    const room = input.pad ?? PAD;
    const w = p ? p.w * s : 0;
    const h = p ? p.h * s : 0;
    const width = Math.max(viewportW, w + 2 * room);
    const height = Math.max(viewportH, h + 2 * room);
    if (p) {
      boxes[i] = { x: snap((width - w) / 2, dpr), y: snap((height - h) / 2, dpr), w, h };
      rows.push({ top: boxes[i].y, bottom: boxes[i].y + h, first: i, last: i });
    }
    return { s, scale, dpr, boxes, rows, width, height, horizontal: false };
  }
  if (input.arrangement === "sideToSide") {
    let x = pad;
    let maxH = 0;
    for (const p of pages) maxH = Math.max(maxH, p.h * s);
    const height = Math.max(viewportH, maxH + 2 * pad);
    pages.forEach((p, i) => {
      const h = p.h * s;
      boxes[i] = { x: snap(x, dpr), y: snap((height - h) / 2, dpr), w: p.w * s, h };
      x += p.w * s + gap;
    });
    const width = Math.max(viewportW, x - gap + pad);
    if (pages.length) rows.push({ top: 0, bottom: height, first: 0, last: pages.length - 1 });
    return { s, scale, dpr, boxes, rows, width, height, horizontal: true };
  }
  let widest = 0;
  for (const p of pages) widest = Math.max(widest, p.w * s);
  const width = Math.max(viewportW, widest + 2 * pad);
  const room = width - 2 * pad;
  let y = pad;
  let i = 0;
  while (i < pages.length) {
    // Fill a row with as many pages as fit (always one when single column / vertical at high zoom).
    let rowW = pages[i].w * s;
    let j = i + 1;
    if (!input.singleColumn) {
      while (j < pages.length && (j - i < (input.minColumns ?? 1) || rowW + gap + pages[j].w * s <= room)) {
        rowW += gap + pages[j].w * s;
        j++;
      }
    }
    let x = (width - rowW) / 2;
    let rowH = 0;
    for (let k = i; k < j; k++) {
      const w = pages[k].w * s;
      const h = pages[k].h * s;
      boxes[k] = { x: snap(x, dpr), y: snap(y, dpr), w, h };
      x += w + gap;
      rowH = Math.max(rowH, h);
    }
    rows.push({ top: y, bottom: y + rowH, first: i, last: j - 1 });
    y += rowH + gap;
    i = j;
  }
  const height = Math.max(viewportH, (pages.length ? y - gap : 0) + pad);
  return { s, scale, dpr, boxes, rows, width, height, horizontal: false };
}

/** Indices of pages intersecting the content-px rectangle (binary search over rows). */
export function pagesIn(layout: Layout, left: number, top: number, right: number, bottom: number): number[] {
  const out: number[] = [];
  const { rows, boxes } = layout;
  if (layout.horizontal) {
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i];
      if (b.x + b.w >= left && b.x <= right && b.y + b.h >= top && b.y <= bottom) out.push(i);
    }
    return out;
  }
  let lo = 0;
  let hi = rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (rows[mid].bottom < top) lo = mid + 1;
    else hi = mid;
  }
  for (let r = lo; r < rows.length && rows[r].top <= bottom; r++) {
    for (let i = rows[r].first; i <= rows[r].last; i++) {
      const b = boxes[i];
      if (b.x + b.w >= left && b.x <= right) out.push(i);
    }
  }
  return out;
}

/** The page under a content-px point, or the nearest one (pointer between pages or beside them). */
export function pageAt(layout: Layout, x: number, y: number): number {
  const { boxes } = layout;
  if (!boxes.length) return -1;
  let best = 0;
  let bestD = Infinity;
  const candidates = layout.horizontal ? boxes.map((_, i) => i) : rowCandidates(layout, y);
  for (const i of candidates) {
    const b = boxes[i];
    const dx = x < b.x ? b.x - x : x > b.x + b.w ? x - b.x - b.w : 0;
    const dy = y < b.y ? b.y - y : y > b.y + b.h ? y - b.y - b.h : 0;
    const d = dx * dx + dy * dy;
    if (d < bestD) {
      bestD = d;
      best = i;
      if (d === 0) break;
    }
  }
  return best;
}

function rowCandidates(layout: Layout, y: number): number[] {
  const { rows } = layout;
  let lo = 0;
  let hi = rows.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    // The boundary between row mid and mid+1 is the middle of the gap.
    const edge = (rows[mid].bottom + (rows[mid + 1]?.top ?? rows[mid].bottom)) / 2;
    if (y > edge) lo = mid + 1;
    else hi = mid;
  }
  const r = rows[Math.max(0, lo)];
  const out: number[] = [];
  for (let i = r.first; i <= r.last; i++) out.push(i);
  return out;
}

/** Content-px rect of a page rectangle. */
export function toContent(layout: Layout, r: { page: number; x: number; y: number; w: number; h: number }): PageBox | null {
  const b = layout.boxes[r.page];
  if (!b) return null;
  return { x: b.x + r.x * layout.s, y: b.y + r.y * layout.s, w: r.w * layout.s, h: r.h * layout.s };
}

/** Page points of a content-px point on page `page`. */
export function toPage(layout: Layout, page: number, x: number, y: number): { x: number; y: number } {
  const b = layout.boxes[page];
  return { x: (x - b.x) / layout.s, y: (y - b.y) / layout.s };
}

export interface TileKey {
  page: number;
  tx: number;
  ty: number;
}

/** Device-px size of a page at `scale` (what the host renders tiles of). */
export function pagePixels(size: PageSize, scale: number): { w: number; h: number } {
  return { w: Math.ceil(size.w * scale), h: Math.ceil(size.h * scale) };
}

export interface Area {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Where a page's tiles start, content px from the page's box (its `extent`'s origin; 0 without one). */
export function tileOffset(layout: Layout, size: PageSize | undefined): { x: number; y: number } {
  const e = size?.extent;
  return e ? { x: e.x * layout.s, y: e.y * layout.s } : { x: 0, y: 0 };
}

/** Tiles of `page` intersecting `area` (content px), flagged when they intersect `view`, nearest
 *  the view's centre first. */
export function tilesIn(layout: Layout, pages: PageSize[], page: number, area: Area, view: Area): (TileKey & { inView: boolean })[] {
  const box = layout.boxes[page];
  const size = pages[page];
  if (!box || !size) return [];
  const d = layout.dpr;
  // Tiles cover the page, or its extent (onto the pasteboard), from the extent's origin.
  const o = tileOffset(layout, size);
  const b = o.x || o.y ? { ...box, x: box.x + o.x, y: box.y + o.y } : box;
  const { w: pw, h: ph } = pagePixels(size.extent ?? size, layout.scale);
  const x0 = Math.max(0, (area.left - b.x) * d);
  const y0 = Math.max(0, (area.top - b.y) * d);
  const x1 = Math.min(pw, (area.right - b.x) * d);
  const y1 = Math.min(ph, (area.bottom - b.y) * d);
  if (x1 <= x0 || y1 <= y0) return [];
  const cx = (view.left + view.right) / 2;
  const cy = (view.top + view.bottom) / 2;
  const out: (TileKey & { inView: boolean; dist: number })[] = [];
  for (let ty = Math.floor(y0 / TILE); ty * TILE < y1; ty++) {
    for (let tx = Math.floor(x0 / TILE); tx * TILE < x1; tx++) {
      const l = b.x + (tx * TILE) / d;
      const t = b.y + (ty * TILE) / d;
      const r = Math.min(l + TILE / d, b.x + pw / d);
      const bt = Math.min(t + TILE / d, b.y + ph / d);
      const inView = r > view.left && l < view.right && bt > view.top && t < view.bottom;
      out.push({ page, tx, ty, inView, dist: ((l + r) / 2 - cx) ** 2 + ((t + bt) / 2 - cy) ** 2 });
    }
  }
  out.sort((p, q) => Number(q.inView) - Number(p.inView) || p.dist - q.dist);
  return out.map(({ dist: _d, ...k }) => k);
}

/** Zoom for a fit mode in a viewport (CSS px). `page` is the page to fit (One Page). */
export function fitZoom(fit: string, pages: PageSize[], page: number, viewportW: number, viewportH: number): number | null {
  if (!pages.length) return null;
  const p = pages[Math.min(Math.max(page, 0), pages.length - 1)];
  const widest = pages.reduce((m, q) => Math.max(m, q.w), 0);
  const w = viewportW - 2 * PAD;
  const h = viewportH - 2 * PAD;
  switch (fit) {
    case "pageWidth":
      return clampZoom(w / (widest * PX_PER_PT));
    case "textWidth":
      return clampZoom(w / (widest * 0.8 * PX_PER_PT));
    case "onePage":
      return clampZoom(Math.min(w / (p.w * PX_PER_PT), h / (p.h * PX_PER_PT)));
    case "slide": {
      // PowerPoint's Fit to Window: the slide with a pasteboard margin around it.
      const m = Math.max(PAD, Math.min(viewportW, viewportH) * 0.05);
      return clampZoom(Math.min((viewportW - 2 * m) / (p.w * PX_PER_PT), (viewportH - 2 * m) / (p.h * PX_PER_PT)));
    }
    case "multiplePages":
      return clampZoom(Math.min((w - GAP) / (2 * p.w * PX_PER_PT), h / (p.h * PX_PER_PT)));
    default:
      return null;
  }
}

/** The smallest scroll change that brings `r` (content px) into the viewport with `margin`. */
export function revealScroll(r: PageBox, view: { left: number; top: number; width: number; height: number }, margin = 32): { left: number; top: number } {
  let { left, top } = view;
  const m = Math.min(margin, view.height / 4);
  if (r.y < top + m) top = r.y - m;
  else if (r.y + r.h > top + view.height - m) top = r.y + r.h - view.height + m;
  const mx = Math.min(margin, view.width / 4);
  if (r.x < left + mx) left = r.x - mx;
  else if (r.x + r.w > left + view.width - mx) left = r.x + r.w - view.width + mx;
  return { left: Math.max(0, left), top: Math.max(0, top) };
}

export const rectKey = (r: PageRect) => `${r.page}:${r.x}:${r.y}:${r.w}:${r.h}`;
