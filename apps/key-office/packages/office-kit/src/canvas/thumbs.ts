// Page thumbnails for lists of pages (PPTX's slide rail and sorter): `render.thumb` at background
// priority, one image per page at the page's revision, a few requests at a time, the least
// recently shown dropped first. A page whose revision moved on keeps its old image until the new
// one arrives.
import type { EngineClient } from "../engine/client";
import type { DocId } from "../engine/protocol";
import { rgbaImage } from "./tiles";

interface Thumb {
  rev: number;
  url: string;
  w: number;
  h: number;
}

export class ThumbStore {
  private thumbs = new Map<number, Thumb>();
  private wanted = new Map<number, number>();
  private inFlight = new Set<number>();
  private listeners = new Set<() => void>();
  private destroyed = false;
  version = 0;

  constructor(
    private readonly client: EngineClient,
    private readonly doc: DocId,
    /** Longest side, device px. */
    private readonly size = 320,
    private readonly max = 400,
    private readonly parallel = 3,
  ) {}

  subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };

  /** The image to show for `page` now (maybe an older revision's), asking for `rev` if needed. */
  get(page: number, rev: number, aspect: number): Thumb | undefined {
    const t = this.thumbs.get(page);
    if (t) {
      // Most recently shown last.
      this.thumbs.delete(page);
      this.thumbs.set(page, t);
    }
    if ((!t || t.rev < rev) && (this.wanted.get(page) ?? -1) < rev) {
      this.wanted.set(page, rev);
      this.pump(aspect);
    }
    return t;
  }

  /** Pages from `count` on are gone (slides deleted). */
  truncate(count: number): void {
    for (const [p, t] of this.thumbs)
      if (p >= count) {
        URL.revokeObjectURL(t.url);
        this.thumbs.delete(p);
      }
  }

  private aspect = 0.5625;
  private pump(aspect?: number): void {
    if (aspect) this.aspect = aspect;
    for (const [page, rev] of this.wanted) {
      if (this.inFlight.size >= this.parallel) return;
      if (this.inFlight.has(page)) continue;
      this.wanted.delete(page);
      this.inFlight.add(page);
      const maxW = this.aspect <= 1 ? this.size : Math.round(this.size / this.aspect);
      const maxH = this.aspect <= 1 ? Math.round(this.size * this.aspect) : this.size;
      void this.client
        .call("render.thumb", { doc: this.doc, page, maxW, maxH, prio: "background" })
        .then(async ({ result, binary }) => {
          if (this.destroyed || !binary || !result.w || !result.h) return;
          const { url } = await rgbaImage(binary, result.w, result.h);
          if (this.destroyed) return URL.revokeObjectURL(url);
          const old = this.thumbs.get(page);
          if (old) URL.revokeObjectURL(old.url);
          this.thumbs.set(page, { rev: Math.max(rev, result.rev), url, w: result.w, h: result.h });
          while (this.thumbs.size > this.max) {
            const [first, t] = this.thumbs.entries().next().value as [number, Thumb];
            URL.revokeObjectURL(t.url);
            this.thumbs.delete(first);
          }
          this.version++;
          for (const l of this.listeners) l();
        })
        .catch(() => {})
        .finally(() => {
          this.inFlight.delete(page);
          this.pump();
        });
    }
  }

  destroy(): void {
    this.destroyed = true;
    for (const t of this.thumbs.values()) URL.revokeObjectURL(t.url);
    this.thumbs.clear();
    this.listeners.clear();
  }
}
