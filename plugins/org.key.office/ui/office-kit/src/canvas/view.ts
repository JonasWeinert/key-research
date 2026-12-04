// The document canvas, imperative for speed: a scroller with a sized content box, page elements
// only for pages near the viewport, page tiles from the host (TileStore), and overlays (selection,
// find highlights, object handles, caret) in content space so native scrolling moves them
// without script. All DOM writes happen in one requestAnimationFrame pass.
import type { Handle, Hover, Modifiers, PageRect, PageSize, Patch } from "../engine/protocol";
import type { EditorController, EditorSnapshot } from "../state/editor";
import { CaretView, type CaretCause } from "./caret";
import { clampZoom, fitZoom, layoutPages, pageAt, pagesIn, revealScroll, TILE, tileOffset, tilesIn, toContent, toPage, type Arrangement, type Layout } from "./geometry";
import { InputQueue, type Op } from "./input-queue";
import { InputSink } from "./input-sink";
import { perf } from "./perf";
import { RulerView } from "./rulers";
import { rgbaImage, tileKey, TileStore, type TileEntry, type TileRequest, type TileSurface } from "./tiles";

/** How far beyond the viewport tiles are fetched ahead (fraction of the viewport). */
const PREFETCH = 0.75;
/** Page thumbnails kept (each up to 240 px wide: about 0.3 MB of pixels). They stand in while a
 *  page's tiles render; a page scrolled to again gets a new one at once. */
const MAX_THUMBS = 48;
/** Page elements kept around the visible ones. */
const PAGE_SLACK = 1;
const DOUBLE_CLICK_MS = 500;
const AUTOSCROLL_EDGE = 24;
/** A resize (or zoom) burst settles this long after its last step (as Key's PDF reader). */
const RESIZE_SETTLE_MS = 150;

interface PageEl {
  el: HTMLDivElement;
  /** Attached tile images by tile key. */
  tiles: Map<string, TileEntry>;
  layoutVersion: number;
}

export interface CanvasOptions {
  /** Dark page rendering (View › Switch Modes); paper is otherwise always white. */
  dark?: boolean;
  /** How tiles reach the screen (default images; see TileSurface). */
  tiles?: TileSurface;
  /** One page at a time (a slide on its pasteboard: `showPage` picks it), fit to the window
   *  (`fit`, default "slide") until the user zooms. Without it the pages are a scrolled list. */
  single?: { page: number; fit?: string; pad?: number };
  /** Tell the host the zoom a fit mode shows (`view.shownZoom`; default true). */
  reportZoom?: boolean;
  /** Called with the zoom shown (1 = 100 %) whenever a layout changes it. */
  onShownZoom?: (zoom: number) => void;
  /** Send the zoom with pointer calls (`zoom`, 1 = 100 %), so the host's hit tolerance is in screen px. */
  pointerZoom?: boolean;
}

const CURSORS: Record<string, string> = {
  text: "text",
  ibeam: "text",
  default: "default",
  arrow: "default",
  pointer: "pointer",
  pointinghand: "pointer",
  hand: "pointer",
  move: "move",
  grab: "grab",
  grabbing: "grabbing",
  crosshair: "crosshair",
  copy: "copy",
  notallowed: "not-allowed",
  resizehorizontal: "ew-resize",
  resizevertical: "ns-resize",
  resizecolumn: "col-resize",
  resizerow: "row-resize",
  resizenwse: "nwse-resize",
  resizenesw: "nesw-resize",
  resizeew: "ew-resize",
  resizens: "ns-resize",
  alias: "alias",
  verticaltext: "vertical-text",
  cell: "cell",
};
export const cssCursor = (c: string | undefined) => {
  if (!c) return "text";
  const k = c.replace(/[-_\s]/g, "").toLowerCase();
  return CURSORS[k] ?? c;
};

export const modsOf = (e: { shiftKey: boolean; altKey: boolean; ctrlKey: boolean; metaKey: boolean }): Modifiers => ({
  shift: e.shiftKey || undefined,
  alt: e.altKey || undefined,
  ctrl: e.ctrlKey || undefined,
  meta: e.metaKey || undefined,
});

/** Selections drawn as a frame with resize and rotate grips. */
const FRAMES = new Set(["picture", "shape", "textBox", "chart", "equation", "placeholder", "table", "group", "media", "smartArt", "ink", "object", "connector"]);

export class CanvasView {
  readonly root: HTMLElement;
  readonly scroller: HTMLDivElement;
  readonly content: HTMLDivElement;
  private pagesLayer: HTMLDivElement;
  private overlay: HTMLDivElement;
  private selLayer: HTMLDivElement;
  private findLayer: HTMLDivElement;
  private decoLayer: HTMLDivElement;
  private handleLayer: HTMLDivElement;
  private guide: HTMLDivElement;
  private preedit: HTMLDivElement;
  private preeditKey = "";
  private tooltip: HTMLDivElement;
  readonly caret: CaretView;
  readonly queue: InputQueue;
  readonly sink: InputSink;
  readonly rulers: RulerView;
  private store: TileStore;
  private pageEls = new Map<number, PageEl>();
  layout!: Layout;
  private layoutVersion = 0;
  private layoutKey = "";
  private state: EditorSnapshot;
  private frameId = 0;
  private dirty = { layout: true, overlay: true, caret: true, tiles: true };
  private caretCause: CaretCause = "view";
  private nextCause: CaretCause | null = null;
  private viewportW = 0;
  private viewportH = 0;
  private dpr = typeof devicePixelRatio === "number" ? devicePixelRatio : 1;
  private zoomOverride: { zoom: number; viewZoom: number; fit: unknown } | null = null;
  private gesture: { target: number; anchorX: number; anchorY: number; timer: number } | null = null;
  private pendingAnchor: { page: number; x: number; y: number; clientX: number; clientY: number } | null = null;
  private reportedShownZoom = 0;
  private pointer: { id: number; lastClientX: number; lastClientY: number; mods: Modifiers; buttons: number; page: number; autoscroll: number } | null = null;
  private clicks = { count: 0, t: 0, x: 0, y: 0 };
  private hover: Hover | null = null;
  /** Handles the pointer shows (a table's move and resize handles under it), from `pointer.move`. */
  private hoverHandles: Handle[] = [];
  private hoverTimer = 0;
  private overlayKey = "";
  private unsubs: (() => void)[] = [];
  private resizeObserver: ResizeObserver;
  private destroyed = false;
  focused = false;
  /** Tile revisions drawn: for keystroke → tile latency. */
  private lastFreshRev = -1;

  constructor(
    root: HTMLElement,
    readonly editor: EditorController,
    private options: CanvasOptions = {},
  ) {
    this.root = root;
    this.state = editor.state;
    root.classList.add("kdx-docview");
    root.setAttribute("data-kd-document", "");
    this.rulers = new RulerView(this, editor);
    this.scroller = el("div", "kdx-scroll", root);
    this.scroller.tabIndex = -1;
    this.content = el("div", "kdx-content", this.scroller);
    this.pagesLayer = el("div", "kdx-pages", this.content);
    this.overlay = el("div", "kdx-overlay", this.content);
    this.decoLayer = el("div", "kdx-decorations", this.overlay);
    this.findLayer = el("div", "kdx-find", this.overlay);
    this.selLayer = el("div", "kdx-selection", this.overlay);
    this.handleLayer = el("div", "kdx-handles", this.overlay);
    this.guide = el("div", "kdx-guide", this.overlay);
    this.preedit = el("div", "kdx-preedit", this.overlay);
    this.preedit.style.display = "none";
    this.guide.style.display = "none";
    this.caret = new CaretView(this.overlay);
    this.tooltip = el("div", "kdx-tooltip", root);
    this.tooltip.setAttribute("role", "tooltip");
    this.tooltip.style.display = "none";

    this.store = new TileStore(
      async ({ page, scale, tx, ty, size, prio }, signal) => {
        const { result, binary } = await editor.client.call("render.tile", { doc: this.state.doc, page, scale, tx, ty, size, dark: this.options.dark || undefined, prio }, undefined, { signal });
        return { ...result, binary };
      },
      (entry, replaced) => this.tileArrived(entry, replaced),
      {
        surface: options.tiles,
        cancel: (tiles) => void editor.client.run("render.cancel", { doc: this.state.doc, tiles }).catch(() => {}),
      },
    );
    this.queue = new InputQueue((patch, op) => this.applyFromInput(patch, op));
    this.sink = new InputSink(this, editor);
    this.unsubs.push(editor.registerInput(this.sink.el, (op) => this.send(op)));

    this.unsubs.push(editor.subscribe(() => this.stateChanged()));
    this.unsubs.push(editor.onPatch((p) => this.patched(p)));
    this.unsubs.push(
      editor.client.onEvent((e) => {
        if (e.event === "doc.patch" && e.patch.doc === this.state.doc) editor.apply(e.patch);
      }),
    );
    editor.setViewport({
      toClient: (r) => this.toClient(r),
      reveal: (r) => this.reveal(r),
      shownZoom: () => this.zoom,
    });
    editor.setFocusHandler(() => this.focus());

    this.scroller.addEventListener("scroll", this.onScroll, { passive: true });
    this.scroller.addEventListener("wheel", this.onWheel, { passive: false });
    this.scroller.addEventListener("pointerdown", this.onPointerDown);
    this.scroller.addEventListener("pointermove", this.onPointerMove);
    this.scroller.addEventListener("pointerup", this.onPointerUp);
    this.scroller.addEventListener("pointercancel", this.onPointerUp);
    this.scroller.addEventListener("pointerleave", this.onPointerLeave);
    this.scroller.addEventListener("contextmenu", this.onContextMenu);
    this.scroller.addEventListener("mousedown", (e) => e.preventDefault());
    // Safari's pinch (Electron/Chromium sends pinch as ctrl+wheel instead).
    this.scroller.addEventListener("gesturestart", (e) => e.preventDefault());
    this.resizeObserver = new ResizeObserver(() => this.resized());
    this.resizeObserver.observe(this.scroller);
    this.unsubs.push(
      perf.register({
        doc: this.state.doc,
        settled: () => this.isSettled(),
        stats: () => ({ ...this.store.stats, waiting: this.store.waiting, tiles: this.store.entries.size, bytes: this.store.residentBytes, budget: this.store.budget, ...this.store.working, pages: this.pageEls.size, thumbs: this.thumbs.size, zoom: this.zoom }),
      }),
    );
    this.watchDpr();
    this.schedule();
  }

  // ── public ──────────────────────────────────────────────────────────
  get zoom(): number {
    return this.layout?.s ? this.layout.s / (96 / 72) : 1;
  }
  get doc(): number {
    return this.state.doc;
  }

  focus(): void {
    this.sink.focus();
  }

  /** The cause of the next patch's caret move (InputSink/pointer set it before sending). */
  setCause(cause: CaretCause): void {
    this.nextCause = cause;
  }

  /** Sends an op through the ordered input queue. */
  send<R>(op: Op<R>): void {
    // Typing, clicking, dragging: the host's background work gives way (throttled by the host).
    this.editor.host.userBusy?.();
    this.queue.push(op);
  }

  /** Viewport-relative CSS px rect of a page rectangle. */
  toClient(r: PageRect): DOMRect | null {
    if (!this.layout) return null;
    const c = toContent(this.layout, r);
    if (!c) return null;
    const box = this.scroller.getBoundingClientRect();
    return new DOMRect(box.left + c.x - this.scroller.scrollLeft, box.top + c.y - this.scroller.scrollTop, c.w, c.h);
  }

  /** Content px rect of the caret (for the input sink's IME anchor). */
  caretContentRect(): { x: number; y: number; h: number } | null {
    const c = this.state.selection.caret;
    if (!c || !this.layout) return null;
    const r = toContent(this.layout, { page: c.page, x: c.x, y: c.y, w: 0, h: c.h });
    return r ? { x: r.x, y: r.y, h: r.h } : null;
  }

  scrollOffset(): { left: number; top: number } {
    return { left: this.scroller.scrollLeft, top: this.scroller.scrollTop };
  }

  reveal(r: PageRect, margin = 32): void {
    if (!this.layout) return;
    this.ensureLayout();
    const c = toContent(this.layout, r);
    if (!c) return;
    const view = { left: this.scroller.scrollLeft, top: this.scroller.scrollTop, width: this.scroller.clientWidth, height: this.scroller.clientHeight };
    const to = revealScroll(c, view, margin);
    if (Math.abs(to.top - view.top) > 0.5 || Math.abs(to.left - view.left) > 0.5) {
      this.scroller.scrollTo({ left: to.left, top: to.top, behavior: "instant" as ScrollBehavior });
    }
  }

  /** Zoom to `zoom` (1 = 100 %), keeping the point under (clientX, clientY) — default the centre — still. */
  zoomTo(zoom: number, clientX?: number, clientY?: number, commit = true): void {
    const target = clampZoom(zoom);
    this.autoZoom = false;
    this.anchorAt(clientX, clientY);
    this.zoomOverride = { zoom: target, viewZoom: this.state.view.zoom, fit: this.state.view.extra?.fit };
    this.dirty.layout = true;
    this.schedule();
    if (commit) void this.editor.run("view.zoom", { value: Math.round(target * 100) }).catch(() => {});
  }

  /** One page at a time (`options.single`): shows page `page` (a slide picked in the rail). */
  showPage(page: number): void {
    const single = this.options.single;
    if (!single || single.page === page) return;
    single.page = page;
    this.dirty.layout = this.dirty.tiles = this.dirty.overlay = this.dirty.caret = true;
    this.schedule();
  }
  /** The zoom fits the window again (Fit to Window, the status bar's fit button). */
  fitAgain(): void {
    this.autoZoom = true;
    this.zoomOverride = null;
    this.dirty.layout = true;
    this.schedule();
  }

  /** Shows a vertical guide line at page-x `x` (ruler drags); null hides it. */
  showGuide(page: number, x: number | null, vertical = true): void {
    if (x === null || !this.layout?.boxes[page]) {
      this.guide.style.display = "none";
      return;
    }
    const b = this.layout.boxes[page];
    this.guide.style.display = "";
    if (vertical) {
      this.guide.className = "kdx-guide kdx-guide-v";
      this.guide.style.transform = `translate(${b.x + x * this.layout.s}px, ${b.y}px)`;
      this.guide.style.height = `${b.h}px`;
      this.guide.style.width = "";
    } else {
      this.guide.className = "kdx-guide kdx-guide-h";
      this.guide.style.transform = `translate(${b.x}px, ${b.y + x * this.layout.s}px)`;
      this.guide.style.width = `${b.w}px`;
      this.guide.style.height = "";
    }
  }

  /** Puts the canvas away (its tab went to the background and out of the warm set): tiles,
   *  thumbnails and page elements go here, the host drops the document's cached tiles and
   *  waiting work. `resume` draws it again (the layout and the document stay). */
  suspend(): void {
    if (this.suspended || this.destroyed) return;
    this.suspended = true;
    cancelAnimationFrame(this.frameId);
    this.frameId = 0;
    this.store.suspend();
    for (const p of this.pageEls.values()) p.el.remove();
    this.pageEls.clear();
    for (const t of this.thumbs.values()) {
      t.img.remove();
      URL.revokeObjectURL(t.url);
    }
    this.thumbs.clear();
    void this.editor.client.run("render.release", { doc: this.state.doc }).catch(() => {});
  }

  resume(): void {
    if (!this.suspended || this.destroyed) return;
    this.suspended = false;
    this.store.resume();
    this.dirty.layout = this.dirty.tiles = this.dirty.overlay = this.dirty.caret = true;
    this.layoutVersion++;
    this.schedule();
  }
  private suspended = false;

  get isSuspended(): boolean {
    return this.suspended;
  }

  /** A drag is resizing the document area (a side pane's edge): until it ends, pages follow the
   *  width with the tiles they have (scaled on the compositor), and nothing is asked of the host:
   *  no tiles at each passing zoom, no shown-zoom reports. Ending it lays out and asks once. */
  setLiveResize(on: boolean): void {
    if (on) {
      clearTimeout(this.live?.timer);
      this.live = { explicit: true, timer: 0 };
      this.store.demand([], this.layout?.scale ?? 1);
      return;
    }
    if (!this.live) return;
    clearTimeout(this.live.timer);
    this.live = null;
    // Lay out again even at the same size: the shown zoom is reported and tiles asked for now.
    this.layoutKey = "";
    this.dirty.layout = this.dirty.tiles = true;
    this.schedule();
  }

  /** The scroller changed size. A single change lays out at once; a stream of them (a window or
   *  divider dragged) is a live resize that settles RESIZE_SETTLE_MS after the last one. */
  private resized(): void {
    const now = performance.now();
    if (!this.live && this.layout && now - this.lastResize < RESIZE_SETTLE_MS) {
      this.live = { explicit: false, timer: 0 };
      this.store.demand([], this.layout.scale);
    }
    this.lastResize = now;
    if (this.live && !this.live.explicit) {
      clearTimeout(this.live.timer);
      this.live.timer = window.setTimeout(() => this.setLiveResize(false), RESIZE_SETTLE_MS);
    }
    if (this.layout) this.anchorAt();
    this.dirty.layout = true;
    this.schedule();
  }
  private live: { explicit: boolean; timer: number } | null = null;
  private lastResize = -Infinity;

  setDark(dark: boolean): void {
    if (!!this.options.dark === dark) return;
    this.options.dark = dark;
    this.store.clear();
    for (const p of this.pageEls.values()) p.el.remove();
    this.pageEls.clear();
    this.dirty.tiles = true;
    this.schedule();
  }

  destroy(): void {
    this.destroyed = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.live?.timer);
    for (const u of this.unsubs) u();
    this.resizeObserver.disconnect();
    this.queue.close();
    this.store.destroy();
    this.sink.destroy();
    this.rulers.destroy();
    this.caret.destroy();
    this.dprQuery?.removeEventListener?.("change", this.onDprChange);
    this.dprQuery = null;
    this.editor.setViewport(null);
    this.editor.setFocusHandler(null);
    clearTimeout(this.hoverTimer);
    this.root.replaceChildren();
    this.root.classList.remove("kdx-docview");
  }

  // ── state ───────────────────────────────────────────────────────────
  private stateChanged(): void {
    const prev = this.state;
    const next = this.editor.state;
    this.state = next;
    if (next.pages !== prev.pages || next.view !== prev.view) {
      if (this.zoomOverride && next.view !== prev.view) {
        const fit = next.view.extra?.fit;
        if (Math.abs(next.view.zoom - this.zoomOverride.zoom) < 0.006 || next.view.zoom !== this.zoomOverride.viewZoom || fit !== this.zoomOverride.fit) {
          this.zoomOverride = null;
        }
      }
      if (next.pages.length < prev.pages.length) this.store.dropPagesFrom(next.pages.length);
      // Our own shown-zoom reports answer late during a resize: any recent one is not the user's.
      const zoomed = next.view.zoom !== prev.view.zoom && !this.reportedZooms.some((z) => Math.abs(next.view.zoom - z) <= 0.002);
      // A zoom the user chose (ribbon, status bar, fit commands) ends the automatic opening zoom.
      if (zoomed || next.view.extra?.fit !== prev.view.extra?.fit) this.autoZoom = false;
      if (next.view.zoom !== prev.view.zoom || next.view.extra?.fit !== prev.view.extra?.fit) this.anchorAt();
      this.dirty.layout = true;
    }
    if (next.pageRevs !== prev.pageRevs) {
      this.dirty.tiles = true;
      this.prevRevs = prev.pageRevs;
    }
    if (next.selection !== prev.selection || next.highlights !== prev.highlights || next.decorations !== prev.decorations) {
      this.dirty.overlay = true;
      this.dirty.caret = true;
    }
    this.schedule();
  }

  private patched(patch: Patch): void {
    this.caretCause = this.nextCause ?? "command";
    this.nextCause = null;
    this.dirty.caret = true;
    if (patch.reveal) {
      const r = patch.reveal;
      // Reveal after the layout this patch brings (pages may have been added).
      queueMicrotask(() => this.reveal(r));
    } else if (this.caretCause === "keys" && this.state.selection.caret) {
      const c = this.state.selection.caret;
      queueMicrotask(() => this.reveal({ page: c.page, x: c.x, y: c.y, w: 1, h: c.h }));
    }
    if (patch.changedRects && Array.isArray(patch.changedPages)) this.keepUntouchedTiles(patch);
    // Ask for changed tiles now rather than on the next frame: they are the slowest part.
    if (patch.changedPages || patch.pages) {
      this.ensureLayout();
      this.demandTiles();
    }
  }

  private prevRevs: number[] = [];

  /** Tiles of a changed page that no changed rect touches are still right: carry them to the new revision. */
  private keepUntouchedTiles(patch: Patch): void {
    const rects = patch.changedRects!;
    const byPage = new Map<number, PageRect[]>();
    for (const r of rects) byPage.set(r.page, [...(byPage.get(r.page) ?? []), r]);
    for (const page of patch.changedPages as number[]) {
      const list = byPage.get(page);
      const was = this.prevRevs[page];
      if (!list || was === undefined) continue;
      // Tiles start at the page's extent corner (a slide's pasteboard); rects are page points.
      const ext = this.state.pages[page]?.extent;
      const ox = ext?.x ?? 0;
      const oy = ext?.y ?? 0;
      for (const e of this.store.entriesOf(page)) {
        if (e.rev < was) continue;
        const x0 = ox + (e.tx * TILE) / e.scale;
        const y0 = oy + (e.ty * TILE) / e.scale;
        const x1 = x0 + e.w / e.scale;
        const y1 = y0 + e.h / e.scale;
        const touched = list.some((r) => r.x < x1 + 1 && r.x + r.w > x0 - 1 && r.y < y1 + 1 && r.y + r.h > y0 - 1);
        if (!touched) e.rev = Math.max(e.rev, patch.rev);
      }
    }
  }

  private applyFromInput(patch: Patch, op: Op): void {
    const cause: CaretCause = op.kind === "down" || op.kind === "move" || op.kind === "up" ? "pointer" : op.kind === "command" ? "command" : "keys";
    this.nextCause = cause;
    this.editor.apply(patch);
  }

  // ── frame ───────────────────────────────────────────────────────────
  schedule(): void {
    if (this.frameId || this.destroyed || this.suspended) return;
    this.frameId = requestAnimationFrame(() => {
      this.frameId = 0;
      this.frame();
    });
  }

  private frame(): void {
    const t0 = performance.now();
    const relaid = this.ensureLayout();
    if (relaid) this.dirty.tiles = this.dirty.overlay = this.dirty.caret = true;
    this.placePages();
    if (this.dirty.overlay) this.drawOverlays();
    if (this.dirty.caret) this.drawCaret();
    this.rulers.draw(this.layout, this.state);
    this.sink.place();
    this.dirty.tiles = this.dirty.overlay = this.dirty.caret = false;
    perf.frame.add(performance.now() - t0);
  }

  private arrangement(): { arrangement: Arrangement; singleColumn: boolean; minColumns?: number } {
    if (this.options.single) return { arrangement: "single", singleColumn: true };
    const v = this.state.view;
    const extra = (v.extra ?? {}) as Record<string, unknown>;
    // The engine's Side to Side is Multiple Pages (two or more pages a row, like egui's min_columns: 2).
    if (extra.fit === "multiplePages" || extra.multiPage) return { arrangement: "grid", singleColumn: false, minColumns: 2 };
    if (v.pageMovement === "sideToSide") return { arrangement: "sideToSide", singleColumn: false };
    return { arrangement: "vertical", singleColumn: !!extra.singleColumn || v.mode === "web" || v.mode === "draft" || v.mode === "outline" };
  }

  /** Recomputes the page layout when its inputs changed; true when it did. */
  private ensureLayout(): boolean {
    if (!this.dirty.layout && this.layout) return false;
    const vw = this.scroller.clientWidth;
    const vh = this.scroller.clientHeight;
    // Not shown (a background tab, display: none): lay out when it shows again, never at zero
    // width (a fit zoom of nothing would be reported to the host as the shown zoom).
    if ((!vw || !vh) && this.layout) return false;
    this.dirty.layout = false;
    const v = this.state.view;
    const single = this.options.single;
    const fit = (v.extra?.fit as string | undefined) ?? (single && this.autoZoom ? (single.fit ?? "slide") : "");
    const { arrangement, singleColumn, minColumns } = this.arrangement();
    const caretPage = this.state.selection.caret?.page ?? this.currentPage();
    // Opening zoom, until the user picks one: 100 %, or Page Width when 100 % is wider than the
    // document area (Word on a laptop). A zoom stored in the file is not used: it was chosen for
    // someone else's window. It follows the area as panes, the sidebar or the window change.
    const auto = this.autoZoom && !fit && !single ? Math.min(1, fitZoom("pageWidth", this.state.pages, caretPage, vw, vh) ?? 1) : null;
    let zoom = this.zoomOverride?.zoom ?? auto ?? (fit ? (fitZoom(fit, this.state.pages, caretPage, vw, vh) ?? v.zoom) : v.zoom);
    zoom = clampZoom(zoom || 1);
    const key = [vw, vh, this.dpr, zoom, arrangement, singleColumn, minColumns, v.mode, this.state.pages.length, this.state.pages, single?.page].join("|");
    if (key === this.layoutKey && this.layout && this.state.pages === this.lastPages) {
      this.pendingAnchor = null;
      return false;
    }
    this.lastPages = this.state.pages;
    this.layoutKey = key;
    this.viewportW = vw;
    this.viewportH = vh;
    const prev = this.layout;
    this.layout = layoutPages({ pages: this.state.pages, zoom, viewportW: vw, viewportH: vh, dpr: this.dpr, arrangement, singleColumn, minColumns, gapless: v.mode === "web", only: single?.page, pad: single?.pad });
    this.layoutVersion++;
    this.content.style.width = `${this.layout.width}px`;
    this.content.style.height = `${this.layout.height}px`;
    if (this.gesture) {
      this.content.style.transform = "";
      this.gesture = null;
    }
    this.restoreAnchor(prev);
    if (this.options.onShownZoom && Math.abs(zoom - this.lastShown) > 0.0005) {
      this.lastShown = zoom;
      this.options.onShownZoom(zoom);
    }
    if (this.options.reportZoom !== false && !this.live && (fit || auto !== null) && !this.zoomOverride && Math.abs(zoom - this.reportedShownZoom) > 0.004 && Math.abs(zoom - v.zoom) > 0.004) {
      this.reportedShownZoom = Math.round(zoom * 1000) / 1000;
      this.reportedZooms = [...this.reportedZooms.slice(-15), this.reportedShownZoom];
      perf.count("view.shownZoom");
      void this.editor.client
        .run("cmd.run", { doc: this.state.doc, id: "view.shownZoom", params: { value: Math.round(zoom * 1000) / 10 } })
        .then((r) => this.editor.apply(r.patch))
        .catch(() => {});
    }
    return true;
  }
  private lastPages: PageSize[] | null = null;
  private lastShown = 0;
  /** The opening zoom is automatic until the user zooms (see ensureLayout). */
  private autoZoom = true;
  private reportedZooms: number[] = [];

  /** Remembers the document point under (clientX, clientY) so the next layout keeps it there. */
  private anchorAt(clientX?: number, clientY?: number): void {
    if (!this.layout || this.pendingAnchor) return;
    const box = this.scroller.getBoundingClientRect();
    let cx = clientX ?? box.left + this.scroller.clientWidth / 2;
    let cy = clientY ?? box.top + this.scroller.clientHeight / 2;
    // Default: keep the caret where it is when it is on screen.
    if (clientX === undefined) {
      const caret = this.toClient(this.caretPageRect() ?? { page: -1, x: 0, y: 0, w: 0, h: 0 });
      if (caret && caret.top >= box.top && caret.bottom <= box.bottom) {
        cx = caret.left;
        cy = caret.top;
      }
    }
    const x = cx - box.left + this.scroller.scrollLeft;
    const y = cy - box.top + this.scroller.scrollTop;
    const page = pageAt(this.layout, x, y);
    if (page < 0) return;
    const pt = toPage(this.layout, page, x, y);
    this.pendingAnchor = { page, x: pt.x, y: pt.y, clientX: cx - box.left, clientY: cy - box.top };
  }

  private restoreAnchor(prev: Layout | undefined): void {
    const a = this.pendingAnchor;
    this.pendingAnchor = null;
    if (!a || !prev || !this.layout.boxes[a.page]) return;
    const b = this.layout.boxes[a.page];
    const x = b.x + a.x * this.layout.s - a.clientX;
    const y = b.y + a.y * this.layout.s - a.clientY;
    this.scroller.scrollLeft = Math.max(0, x);
    this.scroller.scrollTop = Math.max(0, y);
  }

  private caretPageRect(): PageRect | null {
    const c = this.state.selection.caret;
    return c ? { page: c.page, x: c.x, y: c.y, w: 1, h: c.h } : null;
  }

  /** The page most of the viewport shows. */
  currentPage(): number {
    if (!this.layout) return 0;
    const top = this.scroller.scrollTop;
    const left = this.scroller.scrollLeft;
    return Math.max(0, pageAt(this.layout, left + this.viewportW / 2, top + this.viewportH / 3));
  }

  private visibleRect(extra = 0) {
    const left = this.scroller.scrollLeft;
    const top = this.scroller.scrollTop;
    const w = this.scroller.clientWidth;
    const h = this.scroller.clientHeight;
    return { left: left - w * extra, top: top - h * extra, right: left + w * (1 + extra), bottom: top + h * (1 + extra), cx: left + w / 2, cy: top + h / 2 };
  }

  private placePages(): void {
    const layout = this.layout;
    const v = this.visibleRect();
    const visible = pagesIn(layout, v.left, v.top, v.right, v.bottom);
    const keep = new Set<number>();
    if (visible.length) {
      const lo = Math.max(0, visible[0] - PAGE_SLACK);
      const hi = Math.min(layout.boxes.length - 1, visible[visible.length - 1] + PAGE_SLACK);
      for (let i = lo; i <= hi; i++) if (layout.boxes[i]) keep.add(i);
    }
    for (const [i, p] of this.pageEls) {
      if (!keep.has(i)) {
        p.el.remove();
        this.pageEls.delete(i);
      }
    }
    // Rough pictures still waiting for pages scrolled away: cancelled, so the workers draw the
    // ones now in view.
    const gone = [...this.thumbsInFlight.keys()].filter((i) => !keep.has(i));
    if (gone.length) {
      for (const i of gone) this.thumbsInFlight.delete(i);
      void this.editor.client.run("render.cancel", { doc: this.state.doc, thumbs: gone }).catch(() => {});
    }
    for (const i of keep) {
      let p = this.pageEls.get(i);
      if (!p) {
        p = { el: el("div", "kdx-page"), tiles: new Map(), layoutVersion: -1 };
        p.el.dataset.page = String(i);
        p.el.dataset.kdPage = String(i);
        this.pagesLayer.appendChild(p.el);
        this.pageEls.set(i, p);
      }
      if (p.layoutVersion !== this.layoutVersion) {
        const b = layout.boxes[i];
        p.el.style.transform = `translate(${b.x}px, ${b.y}px)`;
        p.el.style.width = `${b.w}px`;
        p.el.style.height = `${b.h}px`;
        // A slide whose shapes reach off it: its tiles cover the pasteboard too, unclipped.
        const e = this.state.pages[i]?.extent;
        p.el.classList.toggle("has-extent", !!e && (e.x < 0 || e.y < 0 || e.w > this.state.pages[i].w + 0.5 || e.h > this.state.pages[i].h + 0.5));
        for (const t of p.tiles.values()) this.positionTile(t);
        p.layoutVersion = this.layoutVersion;
      }
      this.placeThumb(i, p);
    }
    this.placeTiles(visible);
  }

  // ── thumbnails: a page's rough picture under its tiles while they render (fast scrolling) ──
  private thumbs = new Map<number, { rev: number; img: HTMLImageElement; url: string }>();
  /** Pages whose rough picture is asked for, each with its request's token. */
  private thumbsInFlight = new Map<number, object>();

  private placeThumb(i: number, p: PageEl): void {
    const t = this.thumbs.get(i);
    if (t && t.img.parentElement !== p.el) {
      t.img.className = "kdx-thumb";
      p.el.prepend(t.img);
    }
    const need = this.state.pageRevs[i] ?? 0;
    if ((t && t.rev >= need) || this.thumbsInFlight.has(i) || this.thumbsInFlight.size >= 2) return;
    // Only pages that have no tiles yet: an edited page keeps its stale tiles instead.
    if (t && p.tiles.size) return;
    const doc = this.state.doc;
    const size = this.state.pages[i];
    if (!size) return;
    const token = {};
    this.thumbsInFlight.set(i, token);
    perf.count("render.thumb");
    const maxW = Math.round(Math.min(240, size.w * 0.4));
    void this.editor.client
      .call("render.thumb", { doc, page: i, maxW, maxH: Math.round((maxW * size.h) / size.w) })
      .then(async ({ result, binary }) => {
        if (this.destroyed || this.suspended || !binary || !result.w || !result.h) return;
        const { img, url } = await rgbaImage(binary, result.w, result.h);
        if (this.destroyed || this.suspended) return URL.revokeObjectURL(url);
        const old = this.thumbs.get(i);
        if (old) {
          old.img.remove();
          URL.revokeObjectURL(old.url);
        }
        this.thumbs.set(i, { rev: result.rev, img, url });
        if (this.thumbs.size > MAX_THUMBS) {
          const first = this.thumbs.keys().next().value as number;
          const t = this.thumbs.get(first)!;
          t.img.remove();
          URL.revokeObjectURL(t.url);
          this.thumbs.delete(first);
        }
        this.schedule();
      })
      .catch(() => {})
      .finally(() => {
        if (this.thumbsInFlight.get(i) === token) this.thumbsInFlight.delete(i);
      });
  }

  private positionTile(t: TileEntry): void {
    const s = this.layout.s;
    const st = t.el.style;
    const o = tileOffset(this.layout, this.state.pages[t.page]);
    if (t.scale.toFixed(4) === this.layout.scale.toFixed(4)) {
      const d = this.layout.dpr;
      st.left = `${o.x + (t.tx * TILE) / d}px`;
      st.top = `${o.y + (t.ty * TILE) / d}px`;
      st.width = `${t.w / d}px`;
      st.height = `${t.h / d}px`;
      st.zIndex = "1";
    } else {
      st.left = `${o.x + ((t.tx * TILE) / t.scale) * s}px`;
      st.top = `${o.y + ((t.ty * TILE) / t.scale) * s}px`;
      st.width = `${(t.w / t.scale) * s}px`;
      st.height = `${(t.h / t.scale) * s}px`;
      st.zIndex = "0";
    }
  }

  /** Attaches cached tiles for the visible area, keeps other-scale tiles until it is covered, requests the rest. */
  private placeTiles(visible: number[]): void {
    const layout = this.layout;
    const pages = this.state.pages;
    const revs = this.state.pageRevs;
    const v = this.visibleRect();
    const ahead = this.visibleRect(PREFETCH);
    let allFresh = true;
    for (const i of visible) {
      const p = this.pageEls.get(i);
      if (!p) continue;
      const need = revs[i] ?? 0;
      const keys = tilesIn(layout, pages, i, ahead, v);
      const shownKeys = new Set<string>();
      let covered = true;
      for (const k of keys) {
        const e = this.store.get(i, layout.scale, k.tx, k.ty);
        const inView = k.inView;
        if (e) {
          shownKeys.add(e.key);
          this.attach(p, e);
          if (inView && e.rev < need) allFresh = false;
        } else if (inView) {
          covered = false;
          allFresh = false;
        }
      }
      // Other-scale tiles stay underneath until the current scale covers the visible part.
      for (const [key, t] of p.tiles) {
        if (shownKeys.has(key)) continue;
        if (t.scale.toFixed(4) === layout.scale.toFixed(4) || covered) {
          t.el.remove();
          p.tiles.delete(key);
        }
      }
      if (!covered) {
        for (const e of this.store.entriesOf(i)) {
          if (p.tiles.has(e.key) || e.scale.toFixed(4) === layout.scale.toFixed(4)) continue;
          const o = tileOffset(layout, pages[i]);
          const x0 = layout.boxes[i].x + o.x + ((e.tx * TILE) / e.scale) * layout.s;
          const y0 = layout.boxes[i].y + o.y + ((e.ty * TILE) / e.scale) * layout.s;
          const x1 = x0 + (e.w / e.scale) * layout.s;
          const y1 = y0 + (e.h / e.scale) * layout.s;
          if (x1 < v.left || x0 > v.right || y1 < v.top || y0 > v.bottom) continue;
          this.attach(p, e);
        }
      }
    }
    this.allFresh = allFresh && visible.length > 0;
    if (allFresh && visible.length) {
      const rev = this.state.rev;
      if (rev !== this.lastFreshRev) {
        this.lastFreshRev = rev;
        perf.tilesFresh(rev);
      }
    }
    if (this.dirty.tiles || !allFresh) this.demandTiles();
  }

  private attach(p: PageEl, e: TileEntry): void {
    const have = p.tiles.get(e.key);
    if (have === e && e.el.parentElement === p.el) return;
    if (have && have.el !== e.el) {
      this.positionTile(e);
      e.el.className = "kdx-tile";
      if (have.el.parentElement === p.el) have.el.replaceWith(e.el);
      else p.el.appendChild(e.el);
    } else {
      e.el.className = "kdx-tile";
      this.positionTile(e);
      p.el.appendChild(e.el);
    }
    p.tiles.set(e.key, e);
  }

  /** Asks the store for visible tiles first, then the ones just outside, nearest first. */
  private demandTiles(): void {
    if (!this.layout || this.live) return;
    const layout = this.layout;
    const pages = this.state.pages;
    const revs = this.state.pageRevs;
    const v = this.visibleRect();
    const ahead = this.visibleRect(PREFETCH);
    const inView: TileRequest[] = [];
    const later: TileRequest[] = [];
    for (const i of pagesIn(layout, ahead.left, ahead.top, ahead.right, ahead.bottom)) {
      for (const k of tilesIn(layout, pages, i, ahead, v)) {
        if (k.inView) inView.push({ page: i, tx: k.tx, ty: k.ty, need: revs[i] ?? 0, prio: "visible" });
        else later.push({ page: i, tx: k.tx, ty: k.ty, need: revs[i] ?? 0, prio: "prefetch" });
      }
    }
    // The tiles around the caret first: that is where the user looks while typing.
    const c = this.caretContentRect();
    if (c && c.x >= v.left && c.x <= v.right && c.y >= v.top && c.y <= v.bottom) {
      const d = layout.dpr;
      const dist = (t: { page: number; tx: number; ty: number }) => {
        const b = layout.boxes[t.page];
        const o = tileOffset(layout, pages[t.page]);
        return (b.x + o.x + ((t.tx + 0.5) * TILE) / d - c.x) ** 2 + (b.y + o.y + ((t.ty + 0.5) * TILE) / d - c.y) ** 2;
      };
      inView.sort((a, b) => dist(a) - dist(b));
      if (inView[0]) inView[0].prio = "caret";
      const ct = layout.boxes[this.state.selection.caret!.page];
      const co = tileOffset(layout, pages[this.state.selection.caret!.page]);
      if (ct) this.caretTile = tileKey(this.state.selection.caret!.page, layout.scale, Math.floor(((c.x - ct.x - co.x) * d) / TILE), Math.floor(((c.y - ct.y - co.y) * d) / TILE));
    }
    this.store.demand([...inView, ...later], layout.scale);
  }

  private caretTile = "";
  private allFresh = false;

  /** Everything shown is drawn at the current scale and revision and nothing is waiting (benchmarks). */
  isSettled(): boolean {
    return !this.destroyed && this.allFresh && !this.frameId && this.store.waiting === 0;
  }

  private tileArrived(entry: TileEntry, replaced: TileEntry | undefined): void {
    if (entry.scale.toFixed(4) !== this.layout?.scale.toFixed(4)) return;
    if (entry.key === this.caretTile) perf.caretTileFresh(entry.rev);
    const p = this.pageEls.get(entry.page);
    if (p && replaced && p.tiles.get(replaced.key) === replaced) {
      // Swap in place now: a typed character shows without waiting for the next frame.
      this.attach(p, entry);
    }
    this.schedule();
  }

  // ── overlays ────────────────────────────────────────────────────────
  private drawOverlays(): void {
    const layout = this.layout;
    const sel = this.state.selection;
    const hl = this.state.highlights;
    const v = this.visibleRect(0.5);
    const visible = new Set(pagesIn(layout, v.left, v.top, v.right, v.bottom));
    const key = `${this.layoutVersion}|${[...visible].join(",")}`;
    const deco = this.state.decorations;
    const hovered = this.hoverHandles;
    if (key === this.overlayKey && this.lastSel === sel && this.lastHl === hl && this.lastDeco === deco && this.lastHoverHandles === hovered) return;
    this.lastHoverHandles = hovered;
    this.overlayKey = key;
    this.lastSel = sel;
    this.lastHl = hl;
    this.lastDeco = deco;
    const marks = Object.values(deco ?? {}).flat().filter((d) => visible.has(d.rect.page));
    fillRects(
      this.decoLayer,
      "kdx-deco",
      marks.map((d) => d.rect),
      layout,
      (node, n) => {
        const d = marks[n];
        const cls = `kdx-deco ${d.className}`;
        if (node.className !== cls) node.className = cls;
        if (d.line) {
          // A strip along the line, turned to its angle about its start.
          const b = layout.boxes[d.rect.page];
          const [[x1, y1], [x2, y2]] = d.line;
          const s = layout.s;
          const t = Math.max(1, d.thickness ?? d.rect.h * s);
          const len = Math.hypot(x2 - x1, y2 - y1) * s;
          const deg = (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI;
          node.style.transformOrigin = "0 50%";
          node.style.transform = `translate(${b.x + x1 * s}px, ${b.y + y1 * s - t / 2}px) rotate(${deg}deg)`;
          node.style.width = `${len}px`;
          node.style.height = `${t}px`;
        } else if (node.style.transformOrigin) node.style.transformOrigin = "";
      },
    );
    const selRects = sel.collapsed ? [] : sel.rects.filter((r) => visible.has(r.page));
    fillRects(this.selLayer, "kdx-sel", selRects, layout);
    const found = hl ? hl.rects.map((r, i) => ({ r, i })).filter(({ r }) => visible.has(r.page)) : [];
    fillRects(
      this.findLayer,
      "kdx-hit",
      found.map((f) => f.r),
      layout,
      // The host's highlights say which match each rect is of; the find UI's are rects.
      (node, n) => node.classList.toggle("kdx-hit-current", hl?.current != null && (hl.match ? hl.match[found[n].i] === hl.current : hl.current === found[n].i)),
    );
    const own = sel.handles ?? [];
    // A hovered table's handles, unless the selection shows that table's already.
    const extra = hovered.filter((h) => !own.some((o) => o.kind === h.kind && o.rect.page === h.rect.page && Math.abs(o.rect.x - h.rect.x) < 0.5 && Math.abs(o.rect.y - h.rect.y) < 0.5));
    this.drawHandles(extra.length ? [...own, ...extra] : own, visible);
  }
  private lastHoverHandles: Handle[] = [];
  private lastSel: unknown = null;
  private lastHl: unknown = null;
  private lastDeco: unknown = null;

  private drawHandles(handles: Handle[], visible: Set<number>): void {
    const layout = this.layout;
    const shown = handles.filter((h) => visible.has(h.rect.page));
    const layer = this.handleLayer;
    layer.replaceChildren();
    for (const h of shown) {
      const c = toContent(layout, h.rect);
      if (!c) continue;
      const frame = el("div", `kdx-handle kdx-handle-${h.kind}`, layer);
      frame.style.transform = `translate(${c.x}px, ${c.y}px)${h.rotation ? ` rotate(${h.rotation}deg)` : ""}`;
      frame.style.width = `${c.w}px`;
      frame.style.height = `${c.h}px`;
      if (h.kind === "guideV" || h.kind === "guideH") {
        frame.className = `kdx-guide kdx-guide-${h.kind === "guideV" ? "v" : "h"} kdx-guide-drag`;
        frame.style.width = h.kind === "guideV" ? "0" : `${c.w}px`;
        frame.style.height = h.kind === "guideV" ? `${c.h}px` : "0";
        continue;
      }
      if (h.editing) frame.classList.add("is-editing");
      if (h.locked) frame.classList.add("is-locked");
      if (h.ends?.length) {
        // A line: grips at its ends, no frame.
        frame.classList.add("is-line");
        for (const [x, y] of h.ends) {
          const g = el("span", "kdx-grip kdx-grip-end", frame);
          g.style.left = `${(x - h.rect.x) * layout.s}px`;
          g.style.top = `${(y - h.rect.y) * layout.s}px`;
        }
      } else if (FRAMES.has(h.kind)) {
        for (const pos of ["nw", "n", "ne", "e", "se", "s", "sw", "w"]) el("span", `kdx-grip kdx-grip-${pos}`, frame);
        if (h.kind !== "equation" && h.kind !== "chart" && h.kind !== "table" && !h.editing) el("span", "kdx-grip kdx-grip-rotate", frame);
      } else if (h.kind === "crop") {
        for (const pos of ["nw", "n", "ne", "e", "se", "s", "sw", "w"]) el("span", `kdx-crop kdx-crop-${pos}`, frame);
      } else if (h.kind === "tableMove") {
        el("span", "kdx-table-move", frame);
      } else if (h.kind === "tableResize") {
        el("span", "kdx-table-resize", frame);
      }
      for (const [x, y] of h.adjust ?? []) {
        const g = el("span", "kdx-grip kdx-grip-adjust", frame);
        g.style.left = `${(x - h.rect.x) * layout.s}px`;
        g.style.top = `${(y - h.rect.y) * layout.s}px`;
      }
    }
  }

  /** IME marked text: the host reports it (format.extra.composition) and the UI draws it at the caret, underlined. */
  private drawPreedit(): boolean {
    const comp = this.state.format.extra?.composition as { text?: string; cursor?: number; size?: number | null; baseline?: number | null; font?: string | null } | undefined;
    const c = this.state.selection.caret;
    const r = comp?.text && c ? toContent(this.layout, { page: c.page, x: c.x, y: c.y, w: 0, h: c.h }) : null;
    if (!comp?.text || !c || !r) {
      if (this.preeditKey) {
        this.preedit.style.display = "none";
        this.preedit.replaceChildren();
        this.preeditKey = "";
      }
      return false;
    }
    const s = this.layout.s;
    const size = (comp.size ?? c.h * 0.8) * s;
    const key = `${comp.text}|${comp.cursor}|${size}|${comp.font}|${r.x}|${r.y}|${r.h}`;
    if (key === this.preeditKey) return true;
    this.preeditKey = key;
    const chars = [...comp.text];
    const at = Math.min(chars.length, Math.max(0, comp.cursor ?? chars.length));
    const p = this.preedit;
    p.replaceChildren();
    el("span", "kdx-preedit-text", p).textContent = chars.slice(0, at).join("");
    const bar = el("span", "kdx-preedit-caret", p);
    bar.style.height = `${r.h}px`;
    el("span", "kdx-preedit-text", p).textContent = chars.slice(at).join("");
    p.style.display = "";
    p.style.transform = `translate(${r.x}px, ${r.y}px)`;
    p.style.height = `${r.h}px`;
    p.style.lineHeight = `${r.h}px`;
    p.style.fontSize = `${size}px`;
    p.style.fontFamily = comp.font ? `"${comp.font}", var(--kx-font)` : "var(--kx-font)";
    return true;
  }

  private drawCaret(): void {
    const sel = this.state.selection;
    const c = sel.caret;
    const composing = this.drawPreedit();
    // An object's frame stands for the caret; a table's handles, find marks and drag guides don't.
    const object = sel.handles?.some((h) => OBJECT_HANDLES.has(h.kind));
    const show = this.focused && sel.collapsed && !!c && !object && !composing;
    if (!show || !c) {
      this.caret.set(null, this.caretCause, this.viewRect());
      return;
    }
    const r = toContent(this.layout, { page: c.page, x: c.x, y: c.y, w: 0, h: c.h });
    if (!r) {
      this.caret.set(null, this.caretCause, this.viewRect());
      return;
    }
    const d = this.layout.dpr;
    const w = Math.max(1, Math.round(Math.max(1, this.zoom) * d)) / d;
    // The colour of the text typed there (a dark slide's white text), else the ink.
    const ink = c.color && /^#[0-9a-f]{6}$/i.test(c.color) ? c.color : "";
    if (this.caret.el.style.background !== ink) this.caret.el.style.background = ink;
    if (c.x2 !== undefined && c.y2 !== undefined && (Math.abs(c.x2 - c.x) > 0.01 || Math.abs(c.y2 - c.y - c.h) > 0.01)) {
      // Turned text: the bar stands on its foot (x2, y2) and turns to reach (x, y).
      const foot = toContent(this.layout, { page: c.page, x: c.x2, y: c.y2, w: 0, h: 0 });
      if (foot) {
        const len = Math.hypot(c.x2 - c.x, c.y2 - c.y) * this.layout.s;
        const turn = Math.atan2(c.y - c.y2, c.x - c.x2) + Math.PI / 2;
        this.caret.set({ x: foot.x - w / 2, y: foot.y - len, h: len, w, slant: 0, turn }, this.caretCause, this.viewRect());
        this.caret.el.classList.remove("kdx-caret-rtl");
        this.caretCause = "view";
        return;
      }
    }
    // A block caret (Key's Vim, normal mode) covers the character after it: its width, or half
    // the line's height past a line's end.
    const block = c.h > 0 ? ((c.next ?? c.h * 0.55) * r.h) / c.h : r.h * 0.55;
    this.caret.el.style.setProperty("--kdx-caret-next", `${Math.max(w, Math.round(block * d) / d)}px`);
    // Device-pixel aligned so the bar stays crisp.
    const x = Math.round((r.x - (c.rtl ? 0 : w / 2)) * d) / d;
    const y = Math.round(r.y * d) / d;
    this.caret.set({ x, y, h: Math.round(r.h * d) / d, w, slant: c.slant ?? 0 }, this.caretCause, this.viewRect());
    this.caret.el.classList.toggle("kdx-caret-rtl", !!c.rtl);
    this.caretCause = "view";
  }

  private viewRect() {
    return { left: this.scroller.scrollLeft, top: this.scroller.scrollTop, width: this.scroller.clientWidth, height: this.scroller.clientHeight };
  }

  setFocused(focused: boolean): void {
    if (this.focused === focused) return;
    this.focused = focused;
    this.root.classList.toggle("kdx-focused", focused);
    this.dirty.caret = true;
    this.caretCause = "view";
    this.schedule();
  }

  // ── scrolling and zoom ──────────────────────────────────────────────
  private onScroll = () => {
    this.editor.host.userBusy?.();
    this.dirty.overlay = true;
    this.hideTooltip();
    this.schedule();
  };

  private onDprChange = () => {
    this.dpr = devicePixelRatio;
    this.dirty.layout = true;
    this.schedule();
    this.watchDpr();
  };

  /** Redraws when the window moves to a screen of another resolution; let go in destroy (a
   *  media query's listener would keep a closed document's canvas alive). */
  private dprQuery: MediaQueryList | null = null;
  private watchDpr(): void {
    this.dprQuery?.removeEventListener?.("change", this.onDprChange);
    this.dprQuery = typeof matchMedia === "function" ? matchMedia(`(resolution: ${this.dpr}dppx)`) : null;
    this.dprQuery?.addEventListener?.("change", this.onDprChange, { once: true });
  }

  /** ⌘-scroll and pinch (ctrl+wheel in Chromium) zoom: scaled at once on the compositor, laid out when it settles. */
  private onWheel = (e: WheelEvent) => {
    this.editor.host.userBusy?.();
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    const current = this.gesture?.target ?? this.zoom;
    const factor = Math.exp(-e.deltaY * (e.ctrlKey && !e.metaKey ? 0.012 : 0.004));
    const target = clampZoom(current * factor);
    const box = this.scroller.getBoundingClientRect();
    if (!this.gesture) {
      this.gesture = { target, anchorX: e.clientX, anchorY: e.clientY, timer: 0 };
      const ox = this.scroller.scrollLeft + e.clientX - box.left;
      const oy = this.scroller.scrollTop + e.clientY - box.top;
      this.content.style.transformOrigin = `${ox}px ${oy}px`;
    }
    const g = this.gesture;
    g.target = target;
    this.content.style.transform = `scale(${target / this.zoom})`;
    clearTimeout(g.timer);
    g.timer = window.setTimeout(() => {
      if (this.gesture !== g) return;
      this.zoomTo(g.target, g.anchorX, g.anchorY);
    }, 140);
  };

  // ── pointer ─────────────────────────────────────────────────────────
  private pointerExtra(): { zoom?: number } {
    return this.options.pointerZoom ? { zoom: Math.round(this.zoom * 1000) / 1000 } : {};
  }
  private hit(clientX: number, clientY: number): { page: number; x: number; y: number } | null {
    if (!this.layout) return null;
    const box = this.scroller.getBoundingClientRect();
    const x = clientX - box.left + this.scroller.scrollLeft;
    const y = clientY - box.top + this.scroller.scrollTop;
    const page = pageAt(this.layout, x, y);
    if (page < 0) return null;
    const pt = toPage(this.layout, page, x, y);
    // Outside the page (between pages, beside them): the nearest point on it.
    const size = this.state.pages[page];
    if (size) return { page, x: Math.min(size.w, Math.max(0, pt.x)), y: Math.min(size.h, Math.max(0, pt.y)) };
    return { page, x: pt.x, y: pt.y };
  }

  private onScrollbar(e: PointerEvent): boolean {
    const box = this.scroller.getBoundingClientRect();
    return e.clientX - box.left >= this.scroller.clientWidth || e.clientY - box.top >= this.scroller.clientHeight;
  }

  private onPointerDown = (e: PointerEvent) => {
    if (e.pointerType === "touch" && !e.isPrimary) return;
    if (this.onScrollbar(e)) return;
    if (this.gesture) return;
    const at = this.hit(e.clientX, e.clientY);
    if (!at) return;
    this.editor.closeContextMenu();
    this.focus();
    const now = performance.now();
    const near = Math.abs(e.clientX - this.clicks.x) < 5 && Math.abs(e.clientY - this.clicks.y) < 5;
    this.clicks = { count: now - this.clicks.t < DOUBLE_CLICK_MS && near && e.button === 0 ? Math.min(this.clicks.count + 1, 4) : 1, t: now, x: e.clientX, y: e.clientY };
    const button = (e.button === 2 ? 2 : e.button === 1 ? 1 : 0) as 0 | 1 | 2;
    const mods = modsOf(e);
    // ⌘-click on a link follows it (unless an overlay, e.g. citations, takes the click).
    if (button === 0 && (e.metaKey || e.ctrlKey) && this.hover?.kind === "link" && this.hover.href) {
      const consumed = this.editor.notifyPointer({ type: "click", hover: this.hover, mods, clientX: e.clientX, clientY: e.clientY, clicks: 1 });
      if (!consumed) this.editor.host.openLink?.(this.hover.href);
      return;
    }
    this.hideTooltip();
    if (button !== 2) this.scroller.setPointerCapture(e.pointerId);
    this.pointer = { id: e.pointerId, lastClientX: e.clientX, lastClientY: e.clientY, mods, buttons: e.buttons, page: at.page, autoscroll: 0 };
    const doc = this.state.doc;
    const clicks = this.clicks.count;
    this.setCause("pointer");
    this.send({
      kind: "down",
      send: () => this.editor.client.run("pointer.down", { doc, page: at.page, x: at.x, y: at.y, clicks, button, mods, ...this.pointerExtra() }),
      patchOf: (r) => r.patch,
      then: (r) => {
        if (r.cursor) this.scroller.style.cursor = cssCursor(r.cursor);
      },
    });
  };

  private onPointerMove = (e: PointerEvent) => {
    if (this.gesture) return;
    const pressed = this.pointer && this.pointer.id === e.pointerId;
    if (pressed) {
      this.pointer!.lastClientX = e.clientX;
      this.pointer!.lastClientY = e.clientY;
      this.pointer!.mods = modsOf(e);
      this.pointer!.buttons = e.buttons;
      this.autoscroll();
    }
    this.sendMove(e.clientX, e.clientY, modsOf(e), pressed ? e.buttons : 0);
  };

  private sendMove(clientX: number, clientY: number, mods: Modifiers, buttons: number): void {
    const at = this.hit(clientX, clientY);
    if (!at) return;
    const doc = this.state.doc;
    this.send({
      kind: "move",
      hover: buttons === 0,
      send: () => this.editor.client.run("pointer.move", { doc, page: at.page, x: at.x, y: at.y, mods, buttons, ...this.pointerExtra() }),
      patchOf: (r) => r.patch,
      then: (r) => {
        this.scroller.style.cursor = cssCursor(r.cursor);
        if (buttons === 0) {
          this.setHover(r.hover ?? null, clientX, clientY);
          this.setHoverHandles(r.handles ?? []);
        }
      },
      failed: () => {},
    });
  }

  private onPointerUp = (e: PointerEvent) => {
    const p = this.pointer;
    if (!p || p.id !== e.pointerId) return;
    this.pointer = null;
    cancelAnimationFrame(p.autoscroll);
    if (this.scroller.hasPointerCapture(e.pointerId)) this.scroller.releasePointerCapture(e.pointerId);
    if (e.type === "pointercancel") return;
    const at = this.hit(e.clientX, e.clientY);
    if (!at) return;
    const doc = this.state.doc;
    const mods = modsOf(e);
    const clicks = this.clicks.count;
    const hover = this.hover;
    this.setCause("pointer");
    this.send({
      kind: "up",
      send: () => this.editor.client.run("pointer.up", { doc, page: at.page, x: at.x, y: at.y, mods, ...this.pointerExtra() }),
      patchOf: (r) => r.patch,
      then: () => {
        this.editor.notifyPointer({ type: "click", hover, mods, clientX: e.clientX, clientY: e.clientY, clicks });
      },
    });
  };

  private onPointerLeave = () => {
    if (!this.pointer) {
      this.setHover(null, 0, 0);
      this.setHoverHandles([]);
    }
  };

  private setHoverHandles(handles: Handle[]): void {
    const key = (l: Handle[]) => l.map((h) => `${h.kind}:${h.rect.page}:${h.rect.x.toFixed(1)}:${h.rect.y.toFixed(1)}`).join("|");
    if (key(handles) === key(this.hoverHandles)) return;
    this.hoverHandles = handles;
    this.dirty.overlay = true;
    this.schedule();
  }

  /** While drag-selecting past an edge, scrolls and extends the selection every frame. */
  private autoscroll(): void {
    const p = this.pointer;
    if (!p || p.autoscroll) return;
    const step = () => {
      const q = this.pointer;
      if (!q) return;
      const box = this.scroller.getBoundingClientRect();
      const dy = q.lastClientY < box.top + AUTOSCROLL_EDGE ? q.lastClientY - box.top - AUTOSCROLL_EDGE : q.lastClientY > box.bottom - AUTOSCROLL_EDGE ? q.lastClientY - box.bottom + AUTOSCROLL_EDGE : 0;
      const dx = q.lastClientX < box.left + AUTOSCROLL_EDGE ? q.lastClientX - box.left - AUTOSCROLL_EDGE : q.lastClientX > box.right - AUTOSCROLL_EDGE ? q.lastClientX - box.right + AUTOSCROLL_EDGE : 0;
      if (!dx && !dy) {
        q.autoscroll = 0;
        return;
      }
      const speed = (d: number) => Math.sign(d) * Math.min(40, (Math.abs(d) / 3) ** 1.3);
      this.scroller.scrollBy(speed(dx), speed(dy));
      this.sendMove(q.lastClientX, q.lastClientY, q.mods, q.buttons || 1);
      q.autoscroll = requestAnimationFrame(step);
    };
    p.autoscroll = requestAnimationFrame(step);
  }

  private onContextMenu = (e: MouseEvent) => {
    e.preventDefault();
    const at = this.hit(e.clientX, e.clientY);
    const hover = this.hover;
    // After the right button's pointer.down (which moves the caret when outside the selection).
    this.send({
      kind: "command",
      send: async () => undefined,
      then: () => this.editor.openContextMenu({ clientX: e.clientX, clientY: e.clientY, hover, at }),
    });
  };

  // ── hover ───────────────────────────────────────────────────────────
  private setHover(hover: Hover | null, clientX: number, clientY: number): void {
    const same = (a: Hover | null, b: Hover | null) => a === b || (!!a && !!b && a.kind === b.kind && a.href === b.href && a.text === b.text && a.citationId === b.citationId);
    const changed = !same(this.hover, hover);
    this.hover = hover;
    this.editor.notifyPointer({ type: "hover", hover, clientX, clientY });
    if (!changed) return;
    this.hideTooltip();
    if (!hover || hover.kind === "citation") return;
    this.hoverTimer = window.setTimeout(() => this.showTooltip(hover), 450);
  }

  private showTooltip(hover: Hover): void {
    const r = this.toClient(hover.rect);
    if (!r) return;
    const t = this.tooltip;
    t.replaceChildren();
    if (!fillTooltip(t, hover)) return;
    const root = this.root.getBoundingClientRect();
    t.style.display = "";
    const below = r.bottom + 6 - root.top;
    t.style.transform = `translate(${Math.max(8, Math.min(r.left - root.left, root.width - t.offsetWidth - 8))}px, ${below + t.offsetHeight > root.height ? r.top - root.top - t.offsetHeight - 6 : below}px)`;
  }

  private hideTooltip(): void {
    clearTimeout(this.hoverTimer);
    this.tooltip.style.display = "none";
  }
}

/** Handle kinds that are a selected object's frame: the caret hides while one shows. */
const OBJECT_HANDLES = new Set<Handle["kind"]>(["picture", "shape", "textBox", "chart", "equation", "crop"]);

/** A date as Word's ScreenTips show it (local, date and time), or the text as it came. */
export function tipDate(iso: string | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

/** The ScreenTip's lines for a hover, as Word words them: title (who, when, where to) and body. */
export function tooltipLines(hover: Hover, mac: boolean): { title: string; body?: string; hint?: string } | null {
  const who = [hover.author, tipDate(hover.date)].filter(Boolean).join(", ");
  switch (hover.kind) {
    case "link":
      return { title: hover.href ?? hover.text ?? "", hint: mac ? "⌘-click to follow link" : "Ctrl+click to follow link" };
    case "revision":
      return { title: who || "Tracked change", body: `${hover.action ?? "Changed"}${hover.text ? `: ${hover.text}` : ""}` };
    case "comment":
      return hover.text ? { title: who || "Comment", body: hover.text } : null;
    case "footnote":
      return hover.text ? { title: hover.note === "endnote" ? "Endnote" : "Footnote", body: hover.text } : null;
    case "field":
      return hover.text ? { title: `Field: ${hover.field ?? "field"}`, body: hover.text, hint: mac ? "⌥F9 shows every field's code" : "Alt+F9 shows every field's code" } : null;
    default:
      return hover.text ? { title: hover.text } : null;
  }
}

function fillTooltip(t: HTMLElement, hover: Hover): boolean {
  const lines = tooltipLines(hover, typeof navigator !== "undefined" && navigator.platform.startsWith("Mac"));
  if (!lines || !lines.title) return false;
  t.dataset.kind = hover.kind;
  el("div", "kdx-tooltip-title", t).textContent = lines.title;
  if (lines.body) el("div", "kdx-tooltip-body", t).textContent = lines.body;
  if (lines.hint) el("div", "kdx-tooltip-hint", t).textContent = lines.hint;
  return true;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, parent?: HTMLElement): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  n.className = className;
  parent?.appendChild(n);
  return n;
}

/** Fills `layer` with one positioned div per rect, reusing the divs already there. */
function fillRects(layer: HTMLElement, cls: string, rects: PageRect[], layout: Layout, each?: (node: HTMLElement, i: number) => void): void {
  const kids = layer.children;
  let n = 0;
  for (const r of rects) {
    const c = toContent(layout, r);
    if (!c) continue;
    let node = kids[n] as HTMLElement | undefined;
    if (!node) {
      node = document.createElement("div");
      node.className = cls;
      layer.appendChild(node);
    }
    node.style.transform = `translate(${c.x}px, ${c.y}px)`;
    node.style.width = `${c.w}px`;
    node.style.height = `${c.h}px`;
    each?.(node, n);
    n++;
  }
  while (kids.length > n) kids[kids.length - 1].remove();
}

