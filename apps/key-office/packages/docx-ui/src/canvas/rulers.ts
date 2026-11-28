// The rulers (View › Ruler), after crates/ui-egui/src/canvas/rulers.rs: a horizontal ruler over
// the caret's page with its margins, the caret paragraph's indents and tab stops, and a vertical
// ruler with the top and bottom margins (Print Layout only). Markers drag: the document previews
// each step (cmd.preview) and the release runs the command once (one undo step).
// Data comes from the host's `query {name: "ruler"}`; without it only the page and ticks show.
import type { EditorController, EditorSnapshot } from "../state/editor";
import type { Layout } from "./geometry";
import type { CanvasView } from "./view";

export const RULER = 20;
const INDENT_SNAP = 4.5;
const MIN_INDENT_ROOM = 18;

export interface RulerData {
  page: number;
  margins: { top: number; bottom: number; left: number; right: number };
  column: { x: number; w: number };
  rtl?: boolean;
  indents: { left: number; firstLine: number; right: number };
  tabs: { pos: number; align: string; leader?: string }[];
  gutter?: number;
  columns?: [number, number][];
  tableBorders?: number[];
}

type Grab =
  | { kind: "firstLine" | "hanging" | "left" | "right" }
  | { kind: "tab"; index: number }
  | { kind: "marginLeft" | "marginRight" | "marginTop" | "marginBottom" }
  | { kind: "newTab" };

interface Drag {
  grab: Grab;
  data: RulerData;
  pointerId: number;
  startX: number;
  startY: number;
  moved: boolean;
  last: { id: string; params: unknown } | null;
  previewing: boolean;
  pendingPreview: { id: string; params: unknown } | null;
}

const usesInches = () => typeof navigator !== "undefined" && /^en-(US|LR|MM)/.test(navigator.language);

export class RulerView {
  readonly h: HTMLCanvasElement;
  readonly v: HTMLCanvasElement;
  private corner: HTMLDivElement;
  private data: RulerData | null = null;
  private unsupported = false;
  private fetching = false;
  private fetchKey = "";
  private wantKey = "";
  private drag: Drag | null = null;
  private shown = { h: false, v: false };
  private layout: Layout | null = null;
  private state: EditorSnapshot | null = null;
  private colors: Record<string, string> = {};
  private colorsAt = -Infinity;

  constructor(
    private readonly view: CanvasView,
    private readonly editor: EditorController,
  ) {
    this.corner = document.createElement("div");
    this.corner.className = "kdx-ruler-corner";
    this.h = document.createElement("canvas");
    this.h.className = "kdx-ruler kdx-ruler-h";
    this.v = document.createElement("canvas");
    this.v.className = "kdx-ruler kdx-ruler-v";
    view.root.append(this.corner, this.h, this.v);
    for (const c of [this.h, this.v]) {
      c.addEventListener("pointerdown", this.onDown);
      c.addEventListener("pointermove", this.onMove);
      c.addEventListener("pointerup", this.onUp);
      c.addEventListener("pointercancel", this.onCancel);
      c.addEventListener("dblclick", () => void this.editor.run("para.tabs", {}).catch(() => {}));
    }
  }

  destroy(): void {
    this.corner.remove();
    this.h.remove();
    this.v.remove();
  }

  /** Called every canvas frame. */
  draw(layout: Layout, state: EditorSnapshot): void {
    this.layout = layout;
    this.state = state;
    const mode = state.view.mode;
    const showH = state.view.rulers && (mode === "print" || mode === "web" || mode === "draft");
    const showV = state.view.rulers && mode === "print" && !layout.horizontal;
    if (showH !== this.shown.h || showV !== this.shown.v) {
      this.shown = { h: showH, v: showV };
      this.view.root.classList.toggle("kdx-has-hruler", showH);
      this.view.root.classList.toggle("kdx-has-vruler", showV);
    }
    if (!showH && !showV) return;
    this.refresh(state);
    if (performance.now() - this.colorsAt > 1000) this.readColors();
    const page = this.data?.page ?? state.selection.caret?.page ?? this.view.currentPage();
    if (showH) this.drawH(layout, state, page);
    if (showV) this.drawV(layout, state, page);
  }

  private refresh(state: EditorSnapshot): void {
    if (this.unsupported || this.drag) return;
    const c = state.selection.caret;
    this.wantKey = `${state.doc}|${state.rev}|${c?.page}|${c?.y}`;
    if (this.fetching || this.wantKey === this.fetchKey) return;
    const key = this.wantKey;
    this.fetching = true;
    this.editor.client
      .run("query", { doc: state.doc, name: "ruler" })
      .then((r) => {
        this.data = (r as RulerData | null) ?? null;
        this.fetchKey = key;
      })
      .catch(() => {
        this.unsupported = true;
        this.data = null;
      })
      .finally(() => {
        this.fetching = false;
        this.view.schedule();
      });
  }

  private readColors(): void {
    const cs = getComputedStyle(this.view.root);
    const get = (n: string) => cs.getPropertyValue(n).trim();
    this.colors = {
      bg: get("--kx-bg-sunken"),
      text: get("--kx-bg-raised"),
      margin: get("--kx-fill-2"),
      tick: get("--kx-text-3"),
      label: get("--kx-text-2"),
      marker: get("--kx-text-2"),
      markerFill: get("--kx-bg-raised"),
      line: get("--kx-line-strong"),
      accent: get("--kx-accent"),
      font: get("--kx-font"),
    };
    this.colorsAt = performance.now();
  }

  private prepare(c: HTMLCanvasElement): CanvasRenderingContext2D | null {
    const d = devicePixelRatio || 1;
    const w = c.clientWidth;
    const h = c.clientHeight;
    if (!w || !h) return null;
    if (c.width !== Math.round(w * d) || c.height !== Math.round(h * d)) {
      c.width = Math.round(w * d);
      c.height = Math.round(h * d);
    }
    const ctx = c.getContext("2d");
    if (!ctx) return null;
    ctx.setTransform(d, 0, 0, d, 0, 0);
    ctx.clearRect(0, 0, w, h);
    return ctx;
  }

  /** Ruler px of a page-x in points. */
  private xs(layout: Layout, page: number, pt: number): number {
    const b = layout.boxes[page];
    return b ? b.x + pt * layout.s - this.view.scroller.scrollLeft : 0;
  }
  private ys(layout: Layout, page: number, pt: number): number {
    const b = layout.boxes[page];
    return b ? b.y + pt * layout.s - this.view.scroller.scrollTop : 0;
  }

  private drawH(layout: Layout, state: EditorSnapshot, page: number): void {
    const ctx = this.prepare(this.h);
    const size = state.pages[page];
    if (!ctx || !size) return;
    const c = this.colors;
    const W = this.h.clientWidth;
    const H = this.h.clientHeight;
    const d = this.liveData();
    const x0 = this.xs(layout, page, 0);
    const x1 = this.xs(layout, page, size.w);
    const ml = d?.margins.left ?? 0;
    const mr = d ? size.w - d.margins.right : size.w;
    ctx.fillStyle = c.margin;
    ctx.fillRect(x0, 3, x1 - x0, H - 6);
    ctx.fillStyle = c.text;
    const tl = this.xs(layout, page, ml);
    const tr = this.xs(layout, page, mr);
    ctx.fillRect(tl, 3, tr - tl, H - 6);
    this.ticks(ctx, layout, (pt) => this.xs(layout, page, pt), ml, 0, size.w, W, H, true);
    if (!d) return;
    const col = d.column;
    const left = d.indents.left;
    const first = left + d.indents.firstLine;
    const right = col.w - d.indents.right;
    const at = (pt: number) => this.xs(layout, page, col.x + pt);
    ctx.strokeStyle = c.marker;
    ctx.fillStyle = c.markerFill;
    ctx.lineWidth = 1;
    // First line: ▼ at the top.
    tri(ctx, at(first), 3, 5, true);
    // Hanging: ▲ at the bottom; left: □ under it.
    tri(ctx, at(left), H - 8, 5, false);
    ctx.fillRect(at(left) - 4.5, H - 6.5, 9, 4);
    ctx.strokeRect(at(left) - 4.5 + 0.5, H - 6.5 + 0.5, 8, 3);
    // Right: ▲ at the bottom.
    tri(ctx, at(right), H - 8, 5, false);
    // Tabs.
    ctx.strokeStyle = c.label;
    ctx.lineWidth = 1.5;
    for (const t of d.tabs) {
      if (t.align === "clear" || t.align === "bar") continue;
      const x = Math.round(at(t.pos)) + 0.5;
      const y = H - 6;
      ctx.beginPath();
      if (t.align === "right" || t.align === "end") {
        ctx.moveTo(x, y - 5);
        ctx.lineTo(x, y);
        ctx.lineTo(x - 5, y);
      } else if (t.align === "center") {
        ctx.moveTo(x, y - 5);
        ctx.lineTo(x, y);
        ctx.moveTo(x - 4, y);
        ctx.lineTo(x + 4, y);
      } else if (t.align === "decimal") {
        ctx.moveTo(x, y - 5);
        ctx.lineTo(x, y);
        ctx.moveTo(x - 4, y);
        ctx.lineTo(x + 4, y);
        ctx.moveTo(x + 2.5, y - 3);
        ctx.arc(x + 2.5, y - 3, 0.6, 0, Math.PI * 2);
      } else {
        ctx.moveTo(x, y - 5);
        ctx.lineTo(x, y);
        ctx.lineTo(x + 5, y);
      }
      ctx.stroke();
    }
  }

  private drawV(layout: Layout, state: EditorSnapshot, page: number): void {
    const ctx = this.prepare(this.v);
    const size = state.pages[page];
    if (!ctx || !size) return;
    const c = this.colors;
    const W = this.v.clientWidth;
    const H = this.v.clientHeight;
    const d = this.liveData();
    const y0 = this.ys(layout, page, 0);
    const y1 = this.ys(layout, page, size.h);
    ctx.fillStyle = c.margin;
    ctx.fillRect(3, y0, W - 6, y1 - y0);
    const mt = d?.margins.top ?? 0;
    const mb = d ? size.h - d.margins.bottom : size.h;
    ctx.fillStyle = c.text;
    ctx.fillRect(3, this.ys(layout, page, mt), W - 6, this.ys(layout, page, mb) - this.ys(layout, page, mt));
    this.ticks(ctx, layout, (pt) => this.ys(layout, page, pt), mt, 0, size.h, H, W, false);
  }

  /** Ticks and numbers counted from the margin (`origin`), like Word. */
  private ticks(ctx: CanvasRenderingContext2D, layout: Layout, pos: (pt: number) => number, origin: number, from: number, to: number, length: number, thick: number, horizontal: boolean): void {
    const c = this.colors;
    const inch = usesInches();
    const unit = inch ? 72 : 72 / 2.54;
    const sub = inch ? 8 : 4;
    const step = unit / sub;
    const pxPerUnit = unit * layout.s;
    const labelEvery = pxPerUnit < 18 ? Math.ceil(18 / pxPerUnit) : 1;
    ctx.fillStyle = c.tick;
    ctx.font = `9px ${c.font || "system-ui"}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const n0 = Math.ceil((from - origin) / step);
    const n1 = Math.floor((to - origin) / step);
    for (let n = n0; n <= n1; n++) {
      const p = pos(origin + n * step);
      if (p < -10 || p > length + 10) continue;
      const mid = thick / 2;
      if (n % sub === 0) {
        const k = n / sub;
        if (k !== 0 && k % labelEvery === 0) {
          ctx.fillStyle = c.label;
          const label = String(Math.abs(k));
          if (horizontal) ctx.fillText(label, p, mid + 0.5);
          else {
            ctx.save();
            ctx.translate(mid, p);
            ctx.rotate(-Math.PI / 2);
            ctx.fillText(label, 0, 0.5);
            ctx.restore();
          }
          ctx.fillStyle = c.tick;
        }
        continue;
      }
      const half = n % (sub / 2) === 0;
      if (pxPerUnit / sub < 3 && !half) continue;
      const len = half ? 4 : 2;
      if (horizontal) ctx.fillRect(Math.round(p), mid - len / 2, 1, len);
      else ctx.fillRect(mid - len / 2, Math.round(p), len, 1);
    }
  }

  // ── dragging ────────────────────────────────────────────────────────
  /** The data with the drag applied (markers follow the pointer before the host answers). */
  private liveData(): RulerData | null {
    const d = this.drag?.moved ? this.dragData : null;
    return d ?? this.data;
  }
  private dragData: RulerData | null = null;

  private pointPt(e: PointerEvent, horizontal: boolean): number {
    const layout = this.layout!;
    const page = this.data?.page ?? 0;
    const b = layout.boxes[page];
    const r = (horizontal ? this.h : this.v).getBoundingClientRect();
    return horizontal ? (e.clientX - r.left + this.view.scroller.scrollLeft - b.x) / layout.s : (e.clientY - r.top + this.view.scroller.scrollTop - b.y) / layout.s;
  }

  private grabAt(e: PointerEvent): Grab | null {
    const d = this.data;
    const layout = this.layout;
    if (!d || !layout || !this.state) return null;
    const size = this.state.pages[d.page];
    if (!size) return null;
    if (e.currentTarget === this.v) {
      const r = this.v.getBoundingClientRect();
      const y = e.clientY - r.top;
      if (Math.abs(y - this.ys(layout, d.page, d.margins.top)) < 5) return { kind: "marginTop" };
      if (Math.abs(y - this.ys(layout, d.page, size.h - d.margins.bottom)) < 5) return { kind: "marginBottom" };
      return null;
    }
    const r = this.h.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    const H = r.height;
    const at = (pt: number) => this.xs(layout, d.page, d.column.x + pt);
    const near = (pt: number) => Math.abs(x - at(pt)) <= 5;
    const left = d.indents.left;
    if (y < H / 2 && near(left + d.indents.firstLine)) return { kind: "firstLine" };
    if (y >= H / 2 && near(left)) return { kind: y > H - 7 ? "left" : "hanging" };
    if (y >= H / 2 && near(d.column.w - d.indents.right)) return { kind: "right" };
    const tab = d.tabs.findIndex((t) => near(t.pos));
    if (tab >= 0) return { kind: "tab", index: tab };
    if (Math.abs(x - this.xs(layout, d.page, d.margins.left)) < 4) return { kind: "marginLeft" };
    if (Math.abs(x - this.xs(layout, d.page, size.w - d.margins.right)) < 4) return { kind: "marginRight" };
    const pt = this.pointPt(e, true) - d.column.x;
    if (pt > 0 && pt < d.column.w) return { kind: "newTab" };
    return null;
  }

  private onDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    const grab = this.grabAt(e);
    if (!grab || !this.data) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    this.drag = { grab, data: this.data, pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, moved: false, last: null, previewing: false, pendingPreview: null };
    this.dragData = structuredClone(this.data);
  };

  private onMove = (e: PointerEvent) => {
    const drag = this.drag;
    if (!drag) {
      const g = this.grabAt(e);
      (e.currentTarget as HTMLElement).style.cursor = !g ? "" : g.kind.startsWith("margin") ? (e.currentTarget === this.v ? "ns-resize" : "ew-resize") : g.kind === "newTab" ? "" : "ew-resize";
      return;
    }
    if (e.pointerId !== drag.pointerId) return;
    if (!drag.moved && Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < 3) return;
    drag.moved = true;
    const step = this.step(drag, e);
    if (!step) return;
    drag.last = step.command;
    this.dragData = step.data;
    this.view.showGuide(drag.data.page, step.guide, e.currentTarget === this.h);
    this.preview(drag, step.command);
    this.view.schedule();
  };

  private onUp = (e: PointerEvent) => {
    const drag = this.drag;
    if (!drag || e.pointerId !== drag.pointerId) return;
    this.drag = null;
    this.dragData = null;
    this.view.showGuide(0, null);
    const d = drag.data;
    let command = drag.last;
    if (!drag.moved && drag.grab.kind === "newTab") {
      const pos = snap(this.pointPt(e, true) - d.column.x, e.altKey);
      command = { id: "para.tabs", params: { set: [{ pos, align: "left", leader: "none" }] } };
    }
    const finish = async () => {
      if (drag.previewing || drag.last) await this.editor.preview(null).catch(() => {});
      if (command) await this.editor.run(command.id, command.params).catch((err) => this.editor.host.notify?.(String(err?.message ?? err), "error"));
      this.fetchKey = "";
      this.editor.focus();
    };
    void finish();
  };

  private onCancel = () => {
    if (!this.drag) return;
    this.drag = null;
    this.dragData = null;
    this.view.showGuide(0, null);
    void this.editor.preview(null).catch(() => {});
  };

  private preview(drag: Drag, command: { id: string; params: unknown }): void {
    if (drag.previewing) {
      drag.pendingPreview = command;
      return;
    }
    drag.previewing = true;
    void this.editor
      .preview(command.id, command.params)
      .catch(() => {})
      .finally(() => {
        drag.previewing = false;
        const next = drag.pendingPreview;
        drag.pendingPreview = null;
        if (next && this.drag === drag) this.preview(drag, next);
      });
  }

  /** One drag step: the command it means, the data to draw and where the guide goes (page pt). */
  private step(drag: Drag, e: PointerEvent): { command: { id: string; params: unknown }; data: RulerData; guide: number } | null {
    const d = drag.data;
    const size = this.state?.pages[d.page];
    if (!size) return null;
    const horizontal = e.currentTarget === this.h;
    const pt = this.pointPt(e, horizontal);
    const free = e.altKey;
    const data: RulerData = structuredClone(d);
    const g = drag.grab;
    const colPt = pt - d.column.x;
    const most = d.column.w - MIN_INDENT_ROOM;
    switch (g.kind) {
      case "firstLine": {
        const firstLine = snap(colPt, free) - d.indents.left;
        data.indents.firstLine = firstLine;
        return { command: { id: "para.indents", params: { firstLine } }, data, guide: d.column.x + d.indents.left + firstLine };
      }
      case "hanging": {
        const left = Math.min(most, Math.max(-d.column.x, snap(colPt, free)));
        const firstLine = d.indents.left + d.indents.firstLine - left;
        data.indents.left = left;
        data.indents.firstLine = firstLine;
        return { command: { id: "para.indents", params: { left, firstLine } }, data, guide: d.column.x + left };
      }
      case "left": {
        const left = Math.min(most, Math.max(-d.column.x, snap(colPt, free)));
        data.indents.left = left;
        return { command: { id: "para.indents", params: { left } }, data, guide: d.column.x + left };
      }
      case "right": {
        const right = snap(d.column.w - colPt, free);
        data.indents.right = right;
        return { command: { id: "para.indents", params: { right } }, data, guide: d.column.x + d.column.w - right };
      }
      case "tab": {
        const t = d.tabs[g.index];
        const off = Math.abs(e.clientY - drag.startY) > 24;
        if (off) {
          data.tabs.splice(g.index, 1);
          return { command: { id: "para.tabs", params: { clear: [t.pos] } }, data, guide: d.column.x + t.pos };
        }
        const pos = Math.max(0, snap(colPt, free));
        data.tabs[g.index] = { ...t, pos };
        return { command: { id: "para.tabs", params: { clear: [t.pos], set: [{ pos, align: t.align, leader: t.leader ?? "none" }] } }, data, guide: d.column.x + pos };
      }
      case "marginLeft": {
        const left = Math.max(0, Math.min(size.w - d.margins.right - MIN_INDENT_ROOM, snap(pt, free)));
        data.column = { x: d.column.x + (left - d.margins.left), w: d.column.w - (left - d.margins.left) };
        data.margins.left = left;
        return { command: { id: "layout.margins", params: { left } }, data, guide: left };
      }
      case "marginRight": {
        const right = Math.max(0, Math.min(size.w - d.margins.left - MIN_INDENT_ROOM, snap(size.w - pt, free)));
        data.column = { x: d.column.x, w: d.column.w - (right - d.margins.right) };
        data.margins.right = right;
        return { command: { id: "layout.margins", params: { right } }, data, guide: size.w - right };
      }
      case "marginTop": {
        const top = Math.max(0, Math.min(size.h - d.margins.bottom - MIN_INDENT_ROOM, snap(pt, free)));
        data.margins.top = top;
        return { command: { id: "layout.margins", params: { top } }, data, guide: top };
      }
      case "marginBottom": {
        const bottom = Math.max(0, Math.min(size.h - d.margins.top - MIN_INDENT_ROOM, snap(size.h - pt, free)));
        data.margins.bottom = bottom;
        return { command: { id: "layout.margins", params: { bottom } }, data, guide: size.h - bottom };
      }
      case "newTab":
        return null;
    }
  }
}

const snap = (pt: number, free: boolean) => (free ? Math.round(pt * 4) / 4 : Math.round(pt / INDENT_SNAP) * INDENT_SNAP);

function tri(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, down: boolean): void {
  ctx.beginPath();
  if (down) {
    ctx.moveTo(x - r, y);
    ctx.lineTo(x + r, y);
    ctx.lineTo(x, y + r);
  } else {
    ctx.moveTo(x - r, y + r);
    ctx.lineTo(x + r, y + r);
    ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
}
