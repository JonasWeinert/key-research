// Tile cache and request scheduler. Tiles are keyed (page, scale, tx, ty) and carry the revision
// they were drawn at; a tile older than its page's revision stays on screen while its
// replacement renders (stale-while-refresh). Only tiles the view asks for are requested, nearest
// first, a few at a time; a newer demand drops queued requests the view no longer needs.
import type { RenderPrio } from "../engine/protocol";
import { TILE, type TileKey } from "./geometry";
import { perf } from "./perf";

export interface TileEntry {
  key: string;
  page: number;
  tx: number;
  ty: number;
  scale: number;
  rev: number;
  w: number;
  h: number;
  /** The tile: an image (painted content, the default) or a canvas (its own compositor layer). */
  el: HTMLImageElement | HTMLCanvasElement;
  /** An image's blob URL, revoked when the tile goes. */
  url?: string;
  used: number;
}

export interface TileRequest extends TileKey {
  /** The page revision the tile must be drawn at, at least. */
  need: number;
  /** Visible tiles first (the one under the caret before them), prefetch after. */
  prio?: RenderPrio;
}

export type TileFetcher = (
  req: { page: number; scale: number; tx: number; ty: number; size: number; prio: RenderPrio },
  signal: AbortSignal,
) => Promise<{ rev: number; w: number; h: number; binary?: Uint8Array }>;

/** Wraps straight RGBA8 pixels in an uncompressed 32-bit BMP (BITMAPV4HEADER with RGBA channel
 *  masks, top-down): no encoding work, and the browser decodes it off the main thread. */
export function rgbaBmp(pixels: Uint8Array, w: number, h: number): Blob {
  const header = new ArrayBuffer(14 + 108);
  const v = new DataView(header);
  const size = w * h * 4;
  v.setUint8(0, 0x42); // "BM"
  v.setUint8(1, 0x4d);
  v.setUint32(2, 14 + 108 + size, true);
  v.setUint32(10, 14 + 108, true); // pixel data offset
  v.setUint32(14, 108, true); // BITMAPV4HEADER
  v.setInt32(18, w, true);
  v.setInt32(22, -h, true); // negative: rows top-down
  v.setUint16(26, 1, true); // planes
  v.setUint16(28, 32, true); // bits per pixel
  v.setUint32(30, 3, true); // BI_BITFIELDS
  v.setUint32(34, size, true);
  v.setInt32(38, 2835, true); // 72 dpi
  v.setInt32(42, 2835, true);
  v.setUint32(54, 0x000000ff, true); // red mask: byte 0
  v.setUint32(58, 0x0000ff00, true); // green
  v.setUint32(62, 0x00ff0000, true); // blue
  v.setUint32(66, 0xff000000, true); // alpha
  v.setUint32(70, 0x73524742, true); // LCS_sRGB
  return new Blob([header, pixels.subarray(0, size) as Uint8Array<ArrayBuffer>], { type: "image/bmp" });
}

/** An <img> showing RGBA pixels, loaded before it resolves (so swapping it in never flashes). */
export async function rgbaImage(pixels: Uint8Array, w: number, h: number): Promise<{ img: HTMLImageElement; url: string }> {
  const url = URL.createObjectURL(rgbaBmp(pixels, w, h));
  const img = new Image(w, h);
  img.decoding = "async";
  img.draggable = false;
  img.alt = "";
  // Loaded (not decoded): the compositor decodes it while rastering, off the main thread.
  await new Promise<void>((resolve) => {
    img.onload = img.onerror = () => resolve();
    img.src = url;
  });
  return { img, url };
}

export const scaleKey = (scale: number) => scale.toFixed(4);
export const tileKey = (page: number, scale: number, tx: number, ty: number) => `${page}/${scaleKey(scale)}/${tx}/${ty}`;

const revoke = (url: string | undefined) => url && URL.revokeObjectURL(url);

/** A canvas showing RGBA pixels (decoded off the main thread, handed over without a copy). */
export async function rgbaCanvas(pixels: Uint8Array, w: number, h: number): Promise<HTMLCanvasElement> {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const data = new ImageData(new Uint8ClampedArray(pixels.buffer as ArrayBuffer, pixels.byteOffset, w * h * 4), w, h);
  try {
    const bitmap = await createImageBitmap(data);
    const ctx = canvas.getContext("bitmaprenderer");
    if (ctx) {
      ctx.transferFromImageBitmap(bitmap);
      return canvas;
    }
    bitmap.close();
  } catch {
    /* fall through */
  }
  const fallback = document.createElement("canvas");
  fallback.width = w;
  fallback.height = h;
  fallback.getContext("2d")?.putImageData(data, 0, 0);
  return fallback;
}

/** How tiles reach the screen: images (painted into the document's layer; overlays can never be
 *  drawn under them) or canvases (one compositor layer each; a few ms faster to show). */
export type TileSurface = "image" | "canvas";

export interface TileStoreOptions {
  surface?: TileSurface;
  /** Concurrent render.tile requests. */
  maxInFlight?: number;
  /** Requests sent that the view no longer wants: the host drops them if they still wait. */
  cancel?(tiles: { page: number; scale: number; tx: number; ty: number }[]): void;
}

const TILE_BYTES = TILE * TILE * 4;
/** Every document canvas of this page shares one budget for tile pixels, as Key's PDF readers do
 *  (`MAX_RENDER_BYTES` in its PDF tile controller): split between the canvases that are not
 *  suspended, never below what one of them shows. The host app may set it (setTileBudget). */
export const DEFAULT_TILE_BUDGET = 96 * 1024 * 1024;
let sharedBudget = DEFAULT_TILE_BUDGET;
const stores = new Set<TileStore>();

/** Sets the bytes of tile pixels every document canvas of this page shares. */
export function setTileBudget(bytes: number): void {
  if (!(bytes > 0)) return;
  sharedBudget = bytes;
  TileStore.rebalance();
}

interface Asked {
  need: number;
  ctrl: AbortController;
  scale: number;
  req: TileRequest;
}

export class TileStore {
  readonly entries = new Map<string, TileEntry>();
  /** key → requests sent that are not answered yet. */
  private inflight = new Map<string, Asked[]>();
  private queue: { key: string; req: TileRequest; scale: number }[] = [];
  /** The keys the view asked for last (kept over others when evicting). */
  private desired = new Set<string>();
  private clock = 0;
  private readonly maxInFlight: number;
  private readonly surface: TileSurface;
  private inflightCount = 0;
  private destroyed = false;
  private suspended = false;
  private bytes = 0;
  /** This store's share of the page's budget. */
  budget = DEFAULT_TILE_BUDGET;
  /** Bytes of the view's working set (what it asked for last): the budget never goes below it. */
  private floor = 0;
  /** Statistics for the dev harness and benchmarks. */
  stats = { requested: 0, received: 0, failed: 0, cancelled: 0, evicted: 0, decodeMs: 0 };

  static rebalance(): void {
    const active = [...stores].filter((s) => !s.suspended);
    for (const s of active) {
      s.budget = Math.max(sharedBudget / Math.max(1, active.length), s.floor);
      s.evict();
    }
  }

  constructor(
    private readonly fetch: TileFetcher,
    private readonly onTile: (entry: TileEntry, replaced: TileEntry | undefined) => void,
    private readonly options: TileStoreOptions = {},
  ) {
    this.surface = options.surface ?? "canvas";
    this.maxInFlight = options.maxInFlight ?? 6;
    stores.add(this);
    TileStore.rebalance();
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

  /** Replaces the wanted set: requests, in order, the tiles that are missing or older than `need`.
   *  Requests sent for tiles no longer wanted are cancelled (Key's PDF rule: a new viewport
   *  replaces queued demand, it does not append to it). */
  demand(requests: TileRequest[], scale: number): void {
    if (this.suspended || this.destroyed) return;
    const queue: typeof this.queue = [];
    const desired = new Set<string>();
    for (const req of requests) {
      const key = tileKey(req.page, scale, req.tx, req.ty);
      desired.add(key);
      const e = this.entries.get(key);
      if (e) e.used = ++this.clock;
      if (e && e.rev >= req.need) continue;
      const asked = this.inflight.get(key);
      if (asked && asked.some((a) => a.need >= req.need && !a.ctrl.signal.aborted)) continue;
      queue.push({ key, req, scale });
    }
    this.desired = desired;
    this.queue = queue;
    const floor = desired.size * TILE_BYTES;
    if (floor > this.budget || Math.abs(floor - this.floor) > 8 * TILE_BYTES) {
      this.floor = floor;
      TileStore.rebalance();
    }
    this.cancelUnwanted();
    this.pump();
  }

  /** Requests still waiting to be sent or answered (0 = everything asked for is done). */
  get waiting(): number {
    return this.queue.length + this.inflightCount;
  }

  /** Tiles the view asked for last, and of those held, how many are on screen. */
  get working(): { desired: number; attached: number } {
    let attached = 0;
    for (const e of this.entries.values()) if (e.el.isConnected) attached++;
    return { desired: this.desired.size, attached };
  }

  /** Pixel bytes of the tiles held. */
  get residentBytes(): number {
    return this.bytes;
  }

  /** Forget tiles of other scales than `keep` that aren't shown (after a zoom settles). */
  dropScale(keep: number, shown: Set<string>): void {
    const k = scaleKey(keep);
    for (const [key, e] of this.entries) if (scaleKey(e.scale) !== k && !shown.has(key)) this.drop(e);
  }

  /** Pages removed (page count went down). */
  dropPagesFrom(count: number): void {
    for (const e of [...this.entries.values()]) if (e.page >= count) this.drop(e);
  }

  clear(): void {
    for (const e of this.entries.values()) revoke(e.url);
    this.entries.clear();
    this.bytes = 0;
    this.queue = [];
    this.desired.clear();
  }

  /** Put away (a background tab): nothing more is asked for, what was asked is cancelled and the
   *  tiles go; its share of the budget goes to the other canvases. `resume` undoes it. */
  suspend(): void {
    if (this.suspended) return;
    this.suspended = true;
    this.desired.clear();
    this.queue = [];
    this.cancelUnwanted();
    this.clear();
    this.floor = 0;
    TileStore.rebalance();
  }

  resume(): void {
    if (!this.suspended || this.destroyed) return;
    this.suspended = false;
    TileStore.rebalance();
  }

  get isSuspended(): boolean {
    return this.suspended;
  }

  destroy(): void {
    this.destroyed = true;
    this.queue = [];
    this.desired.clear();
    this.cancelUnwanted();
    this.clear();
    stores.delete(this);
    TileStore.rebalance();
  }

  /** Aborts the requests sent for tiles no longer wanted and tells the host which. */
  private cancelUnwanted(): void {
    const gone: { page: number; scale: number; tx: number; ty: number }[] = [];
    for (const [key, list] of this.inflight) {
      if (this.desired.has(key)) continue;
      for (const a of list) {
        if (a.ctrl.signal.aborted) continue;
        a.ctrl.abort();
        gone.push({ page: a.req.page, scale: a.scale, tx: a.req.tx, ty: a.req.ty });
      }
    }
    if (gone.length) {
      this.stats.cancelled += gone.length;
      this.options.cancel?.(gone);
    }
  }

  private pump(): void {
    while (this.inflightCount < this.maxInFlight && this.queue.length) {
      const { key, req, scale } = this.queue.shift()!;
      const asked = this.inflight.get(key) ?? [];
      if (asked.some((a) => a.need >= req.need && !a.ctrl.signal.aborted)) continue;
      const entry: Asked = { need: req.need, ctrl: new AbortController(), scale, req };
      asked.push(entry);
      this.inflight.set(key, asked);
      this.inflightCount++;
      this.stats.requested++;
      perf.count("render.tile");
      this.fetch({ page: req.page, scale, tx: req.tx, ty: req.ty, size: TILE, prio: req.prio ?? "visible" }, entry.ctrl.signal)
        .then((reply) => this.receive(key, req, scale, reply))
        .catch(() => {
          if (!entry.ctrl.signal.aborted) this.stats.failed++;
        })
        .finally(() => {
          const list = this.inflight.get(key);
          if (list) {
            const i = list.indexOf(entry);
            if (i >= 0) list.splice(i, 1);
            if (!list.length) this.inflight.delete(key);
          }
          this.inflightCount--;
          if (!this.destroyed) this.pump();
        });
    }
  }

  private async receive(key: string, req: TileRequest, scale: number, reply: { rev: number; w: number; h: number; binary?: Uint8Array }): Promise<void> {
    if (this.destroyed || this.suspended) return;
    const { w, h, binary, rev } = reply;
    const have = this.entries.get(key);
    if (have && have.rev > rev) return;
    if (!binary || w <= 0 || h <= 0 || binary.byteLength < w * h * 4) return;
    const t0 = performance.now();
    let el: HTMLImageElement | HTMLCanvasElement;
    let url: string | undefined;
    if (this.surface === "image") {
      // An <img>, not a <canvas>: every canvas is its own compositor layer, and a hundred tile layers
      // appearing under a popover let macOS draw page pixels over it. Images are painted into the
      // document's layer, so whatever sits above the page (bubbles, menus, cards) stays above it.
      ({ img: el, url } = await rgbaImage(binary, w, h));
    } else {
      el = await rgbaCanvas(binary, w, h);
    }
    if (this.destroyed || this.suspended) {
      revoke(url);
      if (el instanceof HTMLCanvasElement) el.width = el.height = 0;
      return;
    }
    this.store({ key, page: req.page, tx: req.tx, ty: req.ty, scale, rev, w, h, el, url, used: ++this.clock }, t0);
  }

  private store(entry: TileEntry, t0: number): void {
    const now = this.entries.get(entry.key);
    if (now && now.rev > entry.rev) {
      revoke(entry.url);
      return;
    }
    this.entries.set(entry.key, entry);
    this.bytes += entry.w * entry.h * 4 - (now ? now.w * now.h * 4 : 0);
    this.stats.received++;
    this.stats.decodeMs += performance.now() - t0;
    this.onTile(entry, now);
    // The view swapped the old image out (or never showed it): its blob can go.
    if (now && !now.el.isConnected) release(now);
    this.evict();
  }

  /** Over budget: tiles neither on screen nor asked for go, least recently used first. What the
   *  view shows or asked for last is never evicted, whatever the budget says (Key's PDF rule:
   *  evicting the working set only asks for it again). */
  private evict(): void {
    if (this.bytes <= this.budget) return;
    const list = [...this.entries.values()].filter((e) => !e.el.isConnected && !this.desired.has(e.key)).sort((a, b) => a.used - b.used);
    for (const e of list) {
      if (this.bytes <= this.budget) break;
      this.drop(e);
      this.stats.evicted++;
    }
  }

  private drop(e: TileEntry): void {
    if (this.entries.get(e.key) === e) {
      this.entries.delete(e.key);
      this.bytes -= e.w * e.h * 4;
    }
    release(e);
  }
}

/** Lets a tile's pixels go now (a canvas keeps its backing store until resized or collected). */
function release(e: TileEntry): void {
  revoke(e.url);
  if (e.el instanceof HTMLCanvasElement && !e.el.isConnected) {
    e.el.width = 0;
    e.el.height = 0;
  }
}
