// The discovery map's view model (roadmap L10): the network `library.source.network` answers,
// and the pure pieces the view draws it with: the year × citations scatter (citations on a log
// scale), a small seeded force layout that settles the same way every time, colour, size and
// filter by the library's own properties and tags, and each work's accessible name. The network
// itself (which works, which links, which are in the library) is Rust's; nothing here decides it.

export type Direction = "backward" | "forward" | "both";
export type Layout = "scatter" | "force";

/** One work of the network (key-store network.rs `Node`). */
export interface NetworkNode {
  /** The OpenAlex id, or `source:<id>` for a seed OpenAlex does not know. */
  id: string;
  /** The library source it is, when the library has it. */
  sourceId?: string | null;
  title: string;
  year?: number | null;
  authors: string[];
  doi?: string;
  journal?: string;
  citedBy?: number | null;
  /** One of the sources the map starts from. */
  seed: boolean;
  depth: number;
  links: number;
}
export interface NetworkEdge {
  /** `from` cites `to`. */
  from: string;
  to: string;
}
export interface Network {
  nodes: NetworkNode[];
  edges: NetworkEdge[];
  unresolved: string[];
  dropped: number;
}

/** What the library says of a work it has: its tags and the user's properties. */
export interface SourceDetails {
  tags: string[];
  properties: Record<string, unknown>;
}
export type Details = ReadonlyMap<string, SourceDetails>;

export type ColourBy = { kind: "none" } | { kind: "library" } | { kind: "property"; name: string } | { kind: "tag"; names: string[] };
export type SizeBy = { kind: "citations" } | { kind: "links" } | { kind: "property"; name: string };

export interface MapFilter {
  library: "all" | "in" | "out";
  yearFrom?: number | null;
  yearTo?: number | null;
  /** Only works with this tag (in the library). */
  tag?: string | null;
  /** Only works whose property has this value (in the library). */
  property?: { name: string; value: string } | null;
}
export const NO_FILTER: MapFilter = { library: "all" };

export interface Point {
  x: number;
  y: number;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
export const inLibrary = (node: NetworkNode) => !!node.sourceId;

/** "Title, 2019, 120 citations, in your library, a starting point": what a screen reader says. */
export function nodeName(node: NetworkNode): string {
  const parts = [node.title || "Untitled"];
  parts.push(node.year ? String(node.year) : "no year");
  parts.push(node.citedBy == null ? "citations unknown" : plural(node.citedBy, "citation"));
  parts.push(inLibrary(node) ? "in your library" : "not in your library");
  if (node.seed) parts.push("a starting point");
  return parts.join(", ");
}

/** The authors as a short line: "Ada Lovelace, Alan Turing and 3 more". */
export function authorLine(authors: readonly string[]): string {
  if (authors.length <= 2) return authors.join(" and ");
  return `${authors.slice(0, 2).join(", ")} and ${authors.length - 2} more`;
}

// ── Scatter: year across, citations up (log) ────────────────────────────────

export interface Frame {
  width: number;
  height: number;
  /** Room left for the axes' labels. */
  pad: number;
}

/** The years the scatter spans (a work without a year sits at the left edge, before them). */
export function yearRange(nodes: readonly NetworkNode[]): [number, number] {
  const years = nodes.map((n) => n.year).filter((y): y is number => typeof y === "number");
  if (!years.length) return [0, 1];
  const lo = Math.min(...years);
  const hi = Math.max(...years);
  return lo === hi ? [lo - 1, hi + 1] : [lo, hi];
}

/** Citations on a log scale: 0 at none, 1 at the most cited. */
export function logShare(citations: number | null | undefined, max: number): number {
  if (!citations || citations <= 0 || max <= 0) return 0;
  return Math.log10(1 + citations) / Math.log10(1 + max);
}

/** Each work's place in the scatter. */
export function scatterLayout(nodes: readonly NetworkNode[], frame: Frame): Map<string, Point> {
  const [lo, hi] = yearRange(nodes);
  const max = Math.max(0, ...nodes.map((n) => n.citedBy ?? 0));
  const left = frame.pad;
  const right = frame.width - frame.pad / 2;
  const top = frame.pad / 2;
  const bottom = frame.height - frame.pad;
  const out = new Map<string, Point>();
  for (const node of nodes) {
    const x = node.year == null ? left - frame.pad / 2 : left + ((node.year - lo) / (hi - lo)) * (right - left);
    const y = bottom - logShare(node.citedBy, max) * (bottom - top);
    out.set(node.id, { x, y });
  }
  return out;
}

/** Year ticks across (about `count`, on whole years) and citation ticks up (powers of ten). */
export function scatterTicks(nodes: readonly NetworkNode[], frame: Frame, count = 6) {
  const [lo, hi] = yearRange(nodes);
  const step = Math.max(1, Math.ceil((hi - lo) / count));
  const left = frame.pad;
  const right = frame.width - frame.pad / 2;
  const years: { value: number; x: number }[] = [];
  for (let y = Math.ceil(lo / step) * step; y <= hi; y += step) years.push({ value: y, x: left + ((y - lo) / (hi - lo)) * (right - left) });
  const max = Math.max(0, ...nodes.map((n) => n.citedBy ?? 0));
  const top = frame.pad / 2;
  const bottom = frame.height - frame.pad;
  const citations: { value: number; y: number }[] = [{ value: 0, y: bottom }];
  for (let v = 1; v <= max; v *= 10) if (v > 0) citations.push({ value: v, y: bottom - logShare(v, max) * (bottom - top) });
  return { years, citations };
}

// ── Force layout: seeded, settles the same way every time ───────────────────

/** A small seeded random number generator (mulberry32). */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface ForceOptions {
  width: number;
  height: number;
  seed?: number;
  /** Steps to settle (cooling to rest). */
  steps?: number;
}

/** A force simulation over the network: links pull, works push apart, a weak pull to the
 *  middle keeps them in the frame. `step(n)` runs n steps; `done` once it has cooled. */
export function forceSimulation(nodes: readonly NetworkNode[], edges: readonly NetworkEdge[], options: ForceOptions) {
  const { width, height } = options;
  const total = options.steps ?? 220;
  const random = seededRandom(options.seed ?? 1);
  const index = new Map(nodes.map((n, i) => [n.id, i]));
  const links = edges.map((e) => [index.get(e.from), index.get(e.to)] as const).filter((l): l is readonly [number, number] => l[0] !== undefined && l[1] !== undefined && l[0] !== l[1]);
  const n = nodes.length;
  const cx = width / 2;
  const cy = height / 2;
  const px = new Float64Array(n);
  const py = new Float64Array(n);
  const radius = Math.min(width, height) * 0.4;
  for (let i = 0; i < n; i++) {
    // Seeds start near the middle, the rest on a seeded disc.
    const r = (nodes[i].seed ? 0.15 : 0.35 + 0.65 * random()) * radius;
    const a = random() * Math.PI * 2;
    px[i] = cx + r * Math.cos(a);
    py[i] = cy + r * Math.sin(a);
  }
  const ideal = Math.max(18, Math.sqrt((width * height) / Math.max(1, n)) * 0.75);
  let done = 0;
  const step = (count = 1) => {
    for (let s = 0; s < count && done < total; s++, done++) {
      const heat = 1 - done / total;
      const dx = new Float64Array(n);
      const dy = new Float64Array(n);
      for (let i = 0; i < n; i++) {
        for (let j = i + 1; j < n; j++) {
          let x = px[i] - px[j];
          let y = py[i] - py[j];
          let d2 = x * x + y * y;
          if (d2 < 0.01) {
            x = (i - j) * 0.1;
            y = 0.1;
            d2 = x * x + y * y;
          }
          const f = (ideal * ideal) / d2;
          dx[i] += x * f;
          dy[i] += y * f;
          dx[j] -= x * f;
          dy[j] -= y * f;
        }
      }
      for (const [a, b] of links) {
        const x = px[b] - px[a];
        const y = py[b] - py[a];
        const d = Math.sqrt(x * x + y * y) || 0.01;
        const f = d / ideal;
        dx[a] += x * f;
        dy[a] += y * f;
        dx[b] -= x * f;
        dy[b] -= y * f;
      }
      const limit = ideal * heat + 0.5;
      for (let i = 0; i < n; i++) {
        dx[i] += (cx - px[i]) * 0.02;
        dy[i] += (cy - py[i]) * 0.02;
        const d = Math.sqrt(dx[i] * dx[i] + dy[i] * dy[i]);
        if (d > 0) {
          const move = Math.min(d, limit);
          px[i] += (dx[i] / d) * move;
          py[i] += (dy[i] / d) * move;
        }
        px[i] = Math.min(width - 12, Math.max(12, px[i]));
        py[i] = Math.min(height - 12, Math.max(12, py[i]));
      }
    }
    return done >= total;
  };
  const positions = () => new Map(nodes.map((node, i) => [node.id, { x: px[i], y: py[i] }]));
  return {
    step,
    positions,
    get done() {
      return done >= total;
    },
  };
}

/** The force layout settled at once (reduced motion, tests). */
export function forceLayout(nodes: readonly NetworkNode[], edges: readonly NetworkEdge[], options: ForceOptions): Map<string, Point> {
  const sim = forceSimulation(nodes, edges, options);
  sim.step(Number.MAX_SAFE_INTEGER);
  return sim.positions();
}

// ── Colour, size and filter by the library's own fields ─────────────────────

/** The series tokens categories take, in order (native.css `--kx-series-*`). */
export const SERIES = 6;
export const seriesColour = (i: number) => `var(--kx-series-${i % SERIES})`;

/** A property's value as text, for colour and filter ("" when it has none). */
export function valueText(value: unknown): string[] {
  if (value == null || value === "") return [];
  if (Array.isArray(value)) return value.flatMap(valueText);
  if (typeof value === "object") {
    const v = value as Record<string, unknown>;
    if ("error" in v) return [];
    if ("value" in v) return valueText(v.value);
    if ("name" in v) return valueText(v.name);
    return [];
  }
  return [String(value)];
}

/** The category a work falls in for this colouring (`null`: none, drawn plain). */
export function categoryOf(node: NetworkNode, details: Details, by: ColourBy): string | null {
  if (by.kind === "none") return null;
  if (by.kind === "library") return inLibrary(node) ? "In your library" : "Not in your library";
  const own = node.sourceId ? details.get(node.sourceId) : undefined;
  if (!own) return null;
  if (by.kind === "tag") return by.names.find((t) => own.tags.includes(t)) ?? null;
  return valueText(own.properties[by.name])[0] ?? null;
}

/** The categories in the legend, most works first (ties by name). */
export function categories(nodes: readonly NetworkNode[], details: Details, by: ColourBy): string[] {
  if (by.kind === "tag") return by.names.filter((t) => nodes.some((n) => categoryOf(n, details, by) === t));
  if (by.kind === "library") return ["In your library", "Not in your library"].filter((c) => nodes.some((n) => categoryOf(n, details, by) === c));
  const counts = new Map<string, number>();
  for (const node of nodes) {
    const c = categoryOf(node, details, by);
    if (c != null) counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([c]) => c);
}

/** A work's radius: by citations (log), its links in the map, or a number property. */
export function nodeRadius(node: NetworkNode, details: Details, by: SizeBy, scale: { maxCitations: number; maxLinks: number; maxProperty: number }): number {
  const min = 4;
  const max = 14;
  let share = 0;
  if (by.kind === "citations") share = logShare(node.citedBy, scale.maxCitations);
  else if (by.kind === "links") share = scale.maxLinks > 0 ? node.links / scale.maxLinks : 0;
  else {
    const v = Number(valueText(node.sourceId ? details.get(node.sourceId)?.properties[by.name] : undefined)[0]);
    share = Number.isFinite(v) && v > 0 && scale.maxProperty > 0 ? v / scale.maxProperty : 0;
  }
  return min + Math.sqrt(Math.max(0, Math.min(1, share))) * (max - min);
}

export function sizeScale(nodes: readonly NetworkNode[], details: Details, by: SizeBy) {
  const maxProperty =
    by.kind === "property" ? Math.max(0, ...nodes.map((n) => Number(valueText(n.sourceId ? details.get(n.sourceId)?.properties[by.name] : undefined)[0])).filter(Number.isFinite)) : 0;
  return { maxCitations: Math.max(0, ...nodes.map((n) => n.citedBy ?? 0)), maxLinks: Math.max(0, ...nodes.map((n) => n.links)), maxProperty };
}

/** The works the filter keeps (seeds always stay, so the map keeps its centre). */
export function applyFilter(nodes: readonly NetworkNode[], details: Details, filter: MapFilter): NetworkNode[] {
  return nodes.filter((node) => {
    if (node.seed) return true;
    if (filter.library === "in" && !inLibrary(node)) return false;
    if (filter.library === "out" && inLibrary(node)) return false;
    if (filter.yearFrom != null && (node.year == null || node.year < filter.yearFrom)) return false;
    if (filter.yearTo != null && (node.year == null || node.year > filter.yearTo)) return false;
    const own = node.sourceId ? details.get(node.sourceId) : undefined;
    if (filter.tag && !own?.tags.includes(filter.tag)) return false;
    if (filter.property && !valueText(own?.properties[filter.property.name]).includes(filter.property.value)) return false;
    return true;
  });
}

/** The works in reading order for the list: seeds, then most linked, then most cited. */
export function listOrder(nodes: readonly NetworkNode[]): NetworkNode[] {
  return [...nodes].sort((a, b) => Number(b.seed) - Number(a.seed) || b.links - a.links || (b.citedBy ?? 0) - (a.citedBy ?? 0) || a.title.localeCompare(b.title));
}

/** The OpenAlex ids a watch follows: the map's starting points OpenAlex knows. */
export function watchIds(network: Network | undefined): string[] {
  return (network?.nodes ?? []).filter((n) => n.seed && /^W\d+$/i.test(n.id)).map((n) => n.id.toUpperCase());
}

/** "3 works shown of 120 · 4 left out by the limit". */
export function summaryLine(shown: number, network: Network): string {
  const parts = [shown === network.nodes.length ? plural(network.nodes.length, "work") : `${shown.toLocaleString()} of ${plural(network.nodes.length, "work")} shown`];
  if (network.dropped) parts.push(`${network.dropped.toLocaleString()} more left out by the limit`);
  if (network.unresolved.length) parts.push(`${plural(network.unresolved.length, "source")} OpenAlex does not know`);
  return parts.join(" · ");
}
