// Tile cache and request scheduler. Tiles are keyed (page, scale, tx, ty) and carry the revision
// they were drawn at; a tile older than its page's revision stays on screen while its
// replacement renders (stale-while-refresh). Only tiles the view asks for are requested, nearest
// first, a few at a time; a newer demand drops queued requests the view no longer needs.
import { TILE, type TileKey } from "./geometry";

export interface TileEntry {
  key: string;
  page: number;
  tx: number;
  ty: number;
  scale: number;
  rev: number;
  w: number;
  h: number;
  canvas: HTMLCanvasElement;
  used: number;
}

export interface TileRequest extends TileKey {
  /** The page revision the tile must be drawn at, at least. */
  need: number;
}

export type TileFetcher = (req: { page: number; scale: number; tx: number; ty: number; size: number }) => Promise<{ rev: number; w: number; h: number; binary?: Uint8Array }>;

export const scaleKey = (scale: number) => scale.toFixed(4);
export const tileKey = (page: number, scale: number, tx: number, ty: number) => `${page}/${scaleKey(scale)}/${tx}/${ty}`;

export interface TileStoreOptions {
  /** Concurrent render.tile requests. */
  maxInFlight?: number;
  /** Tiles kept (each up to 1 MiB of pixels). */
  maxTiles?: number;
}

export class TileStore {
  readonly entries = new Map<string, TileEntry>();
  /** key → page revisions asked for that are not answered yet. */
  private inflight = new Map<string, number[]>();
  private queue: { key: string; req: TileRequest; scale: number }[] = [];
  private clock = 0;
  private readonly maxInFlight: number;
  private readonly maxTiles: number;
  private inflightCount = 0;
  private destroyed = false;
  /** Statistics for the dev harness. */
  stats = { requested: 0, received: 0, failed: 0, decodeMs: 0 };

  constructor(
    private readonly fetch: TileFetcher,
    private readonly onTile: (entry: TileEntry, replaced: TileEntry | undefined) => void,
    options: TileStoreOptions = {},
  ) {
    this.maxInFlight = options.maxInFlight ?? 6;
    this.maxTiles = options.maxTiles ?? 192;
  }

  get(page: number, scale: number, tx: number, ty: number): TileEntry | undefined {
    const e = this.entries.get(tileKey(page, scale, tx, ty));
    if (e) e.used = ++this.clock;
    return e;
  }

  /** The best tile on hand of `page` at another scale covering the same area (fallback while zooming). */
  entriesOf(page: number): TileEntry[] {
    const out: TileEntry[] = [];
    for (const e of this.entries.values()) if (e.page === page) out.push(e);
    return out;
  }

  /** Replaces the wanted set: requests, in order, the tiles that are missing or older than `need`. */
  demand(requests: TileRequest[], scale: number): void {
    const queue: typeof this.queue = [];
    for (const req of requests) {
      const key = tileKey(req.page, scale, req.tx, req.ty);
      const e = this.entries.get(key);
      if (e) e.used = ++this.clock;
      if (e && e.rev >= req.need) continue;
      const asked = this.inflight.get(key);
      if (asked && asked.some((r) => r >= req.need)) continue;
      queue.push({ key, req, scale });
    }
    this.queue = queue;
    this.pump();
  }

  /** Requests still waiting to be sent (0 = everything asked for is in flight or done). */
  get waiting(): number {
    return this.queue.length + this.inflightCount;
  }

  /** Forget tiles of other scales than `keep` that aren't shown (after a zoom settles). */
  dropScale(keep: number, shown: Set<string>): void {
    const k = scaleKey(keep);
    for (const [key, e] of this.entries) if (scaleKey(e.scale) !== k && !shown.has(key)) this.entries.delete(key);
  }

  /** Pages removed (page count went down). */
  dropPagesFrom(count: number): void {
    for (const [key, e] of this.entries) if (e.page >= count) this.entries.delete(key);
  }

  clear(): void {
    this.entries.clear();
    this.queue = [];
  }

  destroy(): void {
    this.destroyed = true;
    this.clear();
  }

  private pump(): void {
    while (this.inflightCount < this.maxInFlight && this.queue.length) {
      const { key, req, scale } = this.queue.shift()!;
      const asked = this.inflight.get(key) ?? [];
      if (asked.some((r) => r >= req.need)) continue;
      asked.push(req.need);
      this.inflight.set(key, asked);
      this.inflightCount++;
      this.stats.requested++;
      this.fetch({ page: req.page, scale, tx: req.tx, ty: req.ty, size: TILE })
        .then((reply) => this.receive(key, req, scale, reply))
        .catch(() => {
          this.stats.failed++;
        })
        .finally(() => {
          const list = this.inflight.get(key);
          if (list) {
            const i = list.indexOf(req.need);
            if (i >= 0) list.splice(i, 1);
            if (!list.length) this.inflight.delete(key);
          }
          this.inflightCount--;
          if (!this.destroyed) this.pump();
        });
    }
  }

  private async receive(key: string, req: TileRequest, scale: number, reply: { rev: number; w: number; h: number; binary?: Uint8Array }): Promise<void> {
    if (this.destroyed) return;
    const { w, h, binary, rev } = reply;
    const have = this.entries.get(key);
    if (have && have.rev > rev) return;
    if (!binary || w <= 0 || h <= 0 || binary.byteLength < w * h * 4) return;
    const t0 = performance.now();
    // Always a fresh canvas: the shown one keeps its picture until the view swaps the new one in.
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const pixels = new ImageData(new Uint8ClampedArray(binary.buffer as ArrayBuffer, binary.byteOffset, w * h * 4), w, h);
    let drawn = false;
    if (typeof createImageBitmap === "function") {
      try {
        // Decode off the main thread, then hand the bitmap to the canvas without a copy.
        const bitmap = await createImageBitmap(pixels);
        if (this.destroyed) return;
        const ctx = canvas.getContext("bitmaprenderer");
        if (ctx) {
          ctx.transferFromImageBitmap(bitmap);
          drawn = true;
        } else bitmap.close();
      } catch {
        drawn = false;
      }
    }
    let target = canvas;
    if (!drawn) {
      target = document.createElement("canvas");
      target.width = w;
      target.height = h;
      target.getContext("2d")?.putImageData(pixels, 0, 0);
    }
    this.store({ key, page: req.page, tx: req.tx, ty: req.ty, scale, rev, w, h, canvas: target, used: ++this.clock }, t0);
  }

  private store(entry: TileEntry, t0: number): void {
    const now = this.entries.get(entry.key);
    if (now && now.rev > entry.rev) return;
    this.entries.set(entry.key, entry);
    this.stats.received++;
    this.stats.decodeMs += performance.now() - t0;
    this.onTile(entry, now);
    this.evict();
  }

  private evict(): void {
    if (this.entries.size <= this.maxTiles) return;
    const list = [...this.entries.values()].filter((e) => !e.canvas.isConnected).sort((a, b) => a.used - b.used);
    for (const e of list) {
      if (this.entries.size <= this.maxTiles) break;
      this.entries.delete(e.key);
    }
  }
}
