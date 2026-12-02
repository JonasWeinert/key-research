// Path builders for the editor's icon set, in Key's glyph grid: 16 units, live area 1..15,
// outer frames on quarter positions so they land on device pixels at 2x (see Key's
// `ui/glyphs.ts`, which these follow).

export type P = [number, number];
const n = (v: number) => String(Math.round(v * 100) / 100);
const pt = ([x, y]: P) => `${n(x)} ${n(y)}`;

/** Rounded rectangle. */
export const rr = (x: number, y: number, w: number, h: number, r: number) =>
  `M${n(x + r)} ${n(y)}H${n(x + w - r)}A${n(r)} ${n(r)} 0 0 1 ${n(x + w)} ${n(y + r)}V${n(y + h - r)}A${n(r)} ${n(r)} 0 0 1 ${n(x + w - r)} ${n(y + h)}H${n(x + r)}A${n(r)} ${n(r)} 0 0 1 ${n(x)} ${n(y + h - r)}V${n(y + r)}A${n(r)} ${n(r)} 0 0 1 ${n(x + r)} ${n(y)}Z`;
/** Circle. */
export const ci = (cx: number, cy: number, r: number) =>
  `M${n(cx - r)} ${n(cy)}A${n(r)} ${n(r)} 0 1 0 ${n(cx + r)} ${n(cy)}A${n(r)} ${n(r)} 0 1 0 ${n(cx - r)} ${n(cy)}Z`;
/** Ellipse. */
export const el = (cx: number, cy: number, rx: number, ry: number) =>
  `M${n(cx - rx)} ${n(cy)}A${n(rx)} ${n(ry)} 0 1 0 ${n(cx + rx)} ${n(cy)}A${n(rx)} ${n(ry)} 0 1 0 ${n(cx - rx)} ${n(cy)}Z`;
/** Horizontal line. */
export const h = (x1: number, x2: number, y: number) => `M${n(x1)} ${n(y)}H${n(x2)}`;
/** Vertical line. */
export const v = (x: number, y1: number, y2: number) => `M${n(x)} ${n(y1)}V${n(y2)}`;
/** Open or closed polyline through points. */
export const line = (pts: P[], closed = false) => `M${pts.map(pt).join("L")}${closed ? "Z" : ""}`;
/** Polygon with every corner rounded by `r`. */
export const poly = (pts: P[], r: number, closed = true) => {
  const out: string[] = [];
  const len = pts.length;
  const corner = (i: number) => {
    const p = pts[i];
    const a = pts[(i - 1 + len) % len];
    const b = pts[(i + 1) % len];
    const da = Math.hypot(a[0] - p[0], a[1] - p[1]);
    const db = Math.hypot(b[0] - p[0], b[1] - p[1]);
    const ta = Math.min(r / da, 0.5);
    const tb = Math.min(r / db, 0.5);
    return {
      in: [p[0] + (a[0] - p[0]) * ta, p[1] + (a[1] - p[1]) * ta] as P,
      out: [p[0] + (b[0] - p[0]) * tb, p[1] + (b[1] - p[1]) * tb] as P,
      p,
    };
  };
  if (!closed) {
    out.push(`M${pt(pts[0])}`);
    for (let i = 1; i < len - 1; i++) {
      const c = corner(i);
      out.push(`L${pt(c.in)}Q${pt(c.p)} ${pt(c.out)}`);
    }
    out.push(`L${pt(pts[len - 1])}`);
    return out.join("");
  }
  const first = corner(0);
  out.push(`M${pt(first.out)}`);
  for (let i = 1; i <= len; i++) {
    const c = corner(i % len);
    out.push(`L${pt(c.in)}Q${pt(c.p)} ${pt(c.out)}`);
  }
  return out.join("") + "Z";
};
/** Star with `k` points. */
export const star = (cx: number, cy: number, ro: number, ri: number, k: number, r: number) =>
  poly(
    Array.from({ length: k * 2 }, (_, i): P => {
      const a = -Math.PI / 2 + (i * Math.PI) / k;
      const rad = i % 2 ? ri : ro;
      return [cx + rad * Math.cos(a), cy + rad * Math.sin(a)];
    }),
    r,
  );
/** Arrow head pointing along (dx, dy) with its tip at (x, y). */
export const head = (x: number, y: number, dx: number, dy: number, s = 2.25) => {
  const l = Math.hypot(dx, dy) || 1;
  const ux = dx / l;
  const uy = dy / l;
  const bx = x - ux * s;
  const by = y - uy * s;
  return `M${n(bx - uy * s)} ${n(by + ux * s)}L${n(x)} ${n(y)}L${n(bx + uy * s)} ${n(by - ux * s)}`;
};
/** Arrow from a to b with a head at b. */
export const arrow = (a: P, b: P, s = 2.25) => `M${pt(a)}L${pt(b)}` + head(b[0], b[1], b[0] - a[0], b[1] - a[1], s);
/** Circular arc (degrees, 0 = right, clockwise in screen space). */
export const arc = (cx: number, cy: number, r: number, from: number, to: number) => {
  const a0 = (from * Math.PI) / 180;
  const a1 = (to * Math.PI) / 180;
  const large = Math.abs(to - from) > 180 ? 1 : 0;
  const sweep = to > from ? 1 : 0;
  return `M${n(cx + r * Math.cos(a0))} ${n(cy + r * Math.sin(a0))}A${n(r)} ${n(r)} 0 ${large} ${sweep} ${n(cx + r * Math.cos(a1))} ${n(cy + r * Math.sin(a1))}`;
};
/** Point on a circle. */
export const on = (cx: number, cy: number, r: number, deg: number): P => [cx + r * Math.cos((deg * Math.PI) / 180), cy + r * Math.sin((deg * Math.PI) / 180)];

// Shared bodies.
export const PAGE = "M4.75 1.75H9.5L12.75 5V12.75C12.75 13.58 12.08 14.25 11.25 14.25H4.75C3.92 14.25 3.25 13.58 3.25 12.75V3.25C3.25 2.42 3.92 1.75 4.75 1.75Z";
export const FOLD = "M9.25 1.75V4.25C9.25 4.8 9.7 5.25 10.25 5.25H12.75";
/** A plain page (no fold) for layout icons. */
export const SHEET = rr(3.25, 1.75, 9.5, 12.5, 1.5);
export const WIDE_SHEET = rr(1.75, 3.25, 12.5, 9.5, 1.5);
export const WINDOW = rr(1.75, 2.75, 12.5, 10.5, 2.25);
export const LENS = ci(7, 7, 4.5) + "M10.3 10.3 13.5 13.5";
export const BUBBLE = "M3.75 2.75H12.25C13.08 2.75 13.75 3.42 13.75 4.25V10.25C13.75 11.08 13.08 11.75 12.25 11.75H7.75L4.75 14V11.75H3.75C2.92 11.75 2.25 11.08 2.25 10.25V4.25C2.25 3.42 2.92 2.75 3.75 2.75Z";
export const PEN = "M10.4 2.85C11.07 2.18 12.15 2.18 12.82 2.85L13.15 3.18C13.82 3.85 13.82 4.93 13.15 5.6L5.6 13.15 2.25 13.75 2.85 10.4ZM9.25 4 12 6.75";
export const BOOKMARK = "M4.25 3.5C4.25 2.81 4.81 2.25 5.5 2.25H10.5C11.19 2.25 11.75 2.81 11.75 3.5V13.75L8 11 4.25 13.75Z";
export const TABLE = rr(2.25, 2.75, 11.5, 10.5, 1.75) + h(2.25, 13.75, 6.25) + h(2.25, 13.75, 9.75) + v(6.25, 6.25, 13.25) + v(9.75, 6.25, 13.25);
export const GRID3 = rr(2.25, 2.25, 11.5, 11.5, 1.75) + h(2.25, 13.75, 6.08) + h(2.25, 13.75, 9.92) + v(6.08, 2.25, 13.75) + v(9.92, 2.25, 13.75);
export const IMAGE = rr(2.25, 2.75, 11.5, 10.5, 1.75) + "M2.5 11.4 5.6 8.3 8.5 11.2 10.2 9.5 13.5 12.6";
export const LINK = "M6.6 9.4 9.4 6.6M7.3 4.5 8.4 3.4A2.6 2.6 0 0 1 12.6 7.6L11.5 8.7M8.7 11.5 7.6 12.6A2.6 2.6 0 0 1 3.4 8.4L4.5 7.3";
export const CHAIN_BROKEN = "M7.3 4.5 8.4 3.4A2.6 2.6 0 0 1 12.6 7.6L11.5 8.7M8.7 11.5 7.6 12.6A2.6 2.6 0 0 1 3.4 8.4L4.5 7.3M3 3 4.5 4.5M13 13 11.5 11.5";
export const RING = ci(8, 8, 5.75);
export const ENVELOPE = rr(1.75, 3.25, 12.5, 9.5, 1.75) + "M2.25 4.25 8 8.75 13.75 4.25";
export const MIC = rr(5.75, 1.75, 4.5, 7.75, 2.25) + "M3.5 7.75A4.5 4.5 0 0 0 12.5 7.75M8 12.25V14.25M5.75 14.25H10.25";
export const SPEAKER = poly([[2.25, 6], [4.75, 6], [8, 3], [8, 13], [4.75, 10], [2.25, 10]], 0.6);
export const EYE = "M1.75 8C3.2 5.25 5.4 3.75 8 3.75S12.8 5.25 14.25 8C12.8 10.75 10.6 12.25 8 12.25S3.2 10.75 1.75 8Z" + ci(8, 8, 2);
export const PERSON = ci(8, 5.25, 2.6) + "M3.1 13.1C3.1 10.95 5.25 9.5 8 9.5S12.9 10.95 12.9 13.1C12.9 13.47 12.62 13.75 12.25 13.75H3.75C3.38 13.75 3.1 13.47 3.1 13.1Z";
export const LOCK = rr(3.25, 7, 9.5, 6.75, 1.75) + "M5.5 7V5A2.5 2.5 0 0 1 10.5 5V7M8 9.6V11.1";
export const CHECK = "M3.25 8.4 6.4 11.5 12.75 4.6";
export const GLOBE = RING + "M2.25 8H13.75M8 2.25C6.4 3.75 5.5 5.75 5.5 8S6.4 12.25 8 13.75C9.6 12.25 10.5 10.25 10.5 8S9.6 3.75 8 2.25Z";
/** Lines of text inside a box from x1 to x2, starting at y, `count` lines `gap` apart, the last shorter. */
export const textLines = (x1: number, x2: number, y: number, count: number, gap: number, lastShort = true) =>
  Array.from({ length: count }, (_, i) => h(x1, i === count - 1 && lastShort ? x1 + (x2 - x1) * 0.6 : x2, y + i * gap)).join("");
/** A capital A (font, colour, case icons), its legs from y top to bottom. */
export const LETTER_A = (x: number, top: number, w: number, bottom: number) =>
  `M${n(x)} ${n(bottom)}L${n(x + w / 2)} ${n(top)}L${n(x + w)} ${n(bottom)}M${n(x + w * 0.2)} ${n(top + (bottom - top) * 0.62)}H${n(x + w * 0.8)}`;
