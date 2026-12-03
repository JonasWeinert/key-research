// Page thumbnails for lists of pages (PPTX's slide rail and sorter): `render.thumb` at background
// priority, one image per page at the page's revision, a few requests at a time, the least
// recently shown dropped first. A page whose revision moved on keeps its old image until the new
// one arrives. Images are kept by a key the caller gives (a slide's id, so moving slides keeps
// their pictures; the page index by default). A picture nobody shows any more (scrolled out of a
// virtualised list, `hide`) is no longer asked for, and one still waiting in the host's render
// queue is cancelled there, so the workers draw what is on screen.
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
  /** key → the page asked for. */
  private inFlight = new Map<string, number>();
  /** key → how many places show it now (`show`/`hide`). */
  private shown = new Map<string, number>();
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

  /** A place shows `key`'s picture (a mounted slide); `hide` when it no longer does. */
  show(key: string): void {
    this.shown.set(key, (this.shown.get(key) ?? 0) + 1);
  }

  /** No place shows `key` any more: it isn't drawn, and a request still waiting is cancelled. */
  hide(key: string): void {
    const n = (this.shown.get(key) ?? 0) - 1;
    if (n > 0) return void this.shown.set(key, n);
    this.shown.delete(key);
    this.wanted.delete(key);
    const page = this.inFlight.get(key);
    if (page === undefined || this.destroyed) return;
    // Its slot goes to a picture someone shows; the answer, if it was drawn already, is kept.
    this.inFlight.delete(key);
    void this.client.run("render.cancel", { doc: this.doc, thumbs: [page] }).catch(() => {});
    this.pump();
  }

  private aspect = 0.5625;
  private pump(aspect?: number): void {
    if (aspect) this.aspect = aspect;
    for (const [key, { page, rev }] of this.wanted) {
      if (this.inFlight.size >= this.parallel) return;
      if (this.inFlight.has(key)) continue;
      this.wanted.delete(key);
      this.inFlight.set(key, page);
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
          if (this.inFlight.get(key) === page) this.inFlight.delete(key);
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
