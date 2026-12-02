// Page thumbnails for lists of pages (PPTX's slide rail and sorter): `render.thumb` at background
// priority, one image per page at the page's revision, a few requests at a time, the least
// recently shown dropped first. A page whose revision moved on keeps its old image until the new
// one arrives. Images are kept by a key the caller gives (a slide's id, so moving slides keeps
// their pictures; the page index by default).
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
  private thumbs = new Map<string, Thumb>();
  /** key → the page to draw and the revision wanted. */
  private wanted = new Map<string, { page: number; rev: number }>();
  private inFlight = new Set<string>();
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
  get(page: number, rev: number, aspect: number, key: string = String(page)): Thumb | undefined {
    const t = this.thumbs.get(key);
    if (t) {
      // Most recently shown last.
      this.thumbs.delete(key);
      this.thumbs.set(key, t);
    }
    const want = this.wanted.get(key);
    if ((!t || t.rev < rev) && (!want || want.rev < rev || want.page !== page)) {
      this.wanted.set(key, { page, rev });
      this.pump(aspect);
    }
    return t;
  }

  private aspect = 0.5625;
  private pump(aspect?: number): void {
    if (aspect) this.aspect = aspect;
    for (const [key, { page, rev }] of this.wanted) {
      if (this.inFlight.size >= this.parallel) return;
      if (this.inFlight.has(key)) continue;
      this.wanted.delete(key);
      this.inFlight.add(key);
      const maxW = this.aspect <= 1 ? this.size : Math.round(this.size / this.aspect);
      const maxH = this.aspect <= 1 ? Math.round(this.size * this.aspect) : this.size;
      void this.client
        .call("render.thumb", { doc: this.doc, page, maxW, maxH, prio: "background" })
        .then(async ({ result, binary }) => {
          if (this.destroyed || !binary || !result.w || !result.h) return;
          const { url } = await rgbaImage(binary, result.w, result.h);
          if (this.destroyed) return URL.revokeObjectURL(url);
          const old = this.thumbs.get(key);
          if (old) URL.revokeObjectURL(old.url);
          this.thumbs.set(key, { rev, url, w: result.w, h: result.h });
          while (this.thumbs.size > this.max) {
            const [first, t] = this.thumbs.entries().next().value as [string, Thumb];
            URL.revokeObjectURL(t.url);
            this.thumbs.delete(first);
          }
          this.version++;
          for (const l of this.listeners) l();
        })
        .catch(() => {})
        .finally(() => {
          this.inFlight.delete(key);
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
