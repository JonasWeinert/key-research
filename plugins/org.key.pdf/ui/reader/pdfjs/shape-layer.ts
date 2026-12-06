// Drawings on PDF pages (R14): areas and pen strokes, each page's in one SVG above its text.
// The layer takes the pointer only while a drawing tool is on (to draw) or over a drawing (to
// open it); otherwise text selection and links work underneath as before. Coordinates are
// fractions of the page; the SVG's view box is the page in its own units, so strokes scale with
// the zoom.
import { colorRgb } from '../../../../../apps/key-office/apps/key/src/renderer/annotations/palette';
import type { PageHost, ReaderShape } from './reader-model';

export type DrawTool = 'ink' | 'region';

/** What the person just drew, before it is made into an annotation. */
export type DrawnShape =
  | { kind: 'region'; page: number; from: [number, number]; to: [number, number] }
  | { kind: 'ink'; page: number; strokes: Array<Array<[number, number]>> };

const SVG = 'http://www.w3.org/2000/svg';
/** A pen drawing stays open for more strokes on its page this long after the pen lifts. */
const INK_PAUSE_MS = 900;

export class PdfShapeLayer {
  private shapes: ReaderShape[] = [];
  private activeId: string | null = null;
  private tool: DrawTool | null = null;
  private color = 'orange';
  private drag: { pointerId: number; page: number; from: [number, number]; to: [number, number]; points: Array<[number, number]> } | null = null;
  /** Pen strokes on one page waiting for the next stroke or the pause. */
  private pending: { page: number; strokes: Array<Array<[number, number]>>; timer: ReturnType<typeof setTimeout> } | null = null;
  private createListener?: (drawn: DrawnShape) => void;
  private activateListener?: (shape: ReaderShape, rect: DOMRect) => void;

  constructor(private readonly hosts: PageHost[]) {}

  onCreate(listener: (drawn: DrawnShape) => void) {
    this.createListener = listener;
  }

  onActivate(listener: (shape: ReaderShape, rect: DOMRect) => void) {
    this.activateListener = listener;
  }

  setShapes(shapes: ReaderShape[]) {
    const pages = new Set([...this.shapes, ...shapes].map(s => s.anchor.page));
    this.shapes = shapes;
    for (const page of pages) this.renderPage(page);
  }

  /** The open drawing, drawn with an outline. */
  setActive(id: string | null) {
    if (id === this.activeId) return;
    const pages = new Set(this.shapes.filter(s => s.id === id || s.id === this.activeId).map(s => s.anchor.page));
    this.activeId = id;
    for (const page of pages) this.renderPage(page);
  }

  /** A drawing tool on (the pointer draws on every page) or off. */
  setTool(tool: DrawTool | null, color: string) {
    this.finishInk();
    this.tool = tool;
    this.color = color;
    for (const host of this.hosts) {
      if (tool) this.layer(host.element, true);
      const layer = host.element.querySelector<SVGSVGElement>(':scope > .pdfjs-shape-layer');
      layer?.classList.toggle('drawing', !!tool);
      layer?.setAttribute('data-tool', tool ?? '');
    }
  }

  /** Repaints with the palette's current colours. */
  repaintColors() {
    for (const page of new Set(this.shapes.map(s => s.anchor.page))) this.renderPage(page);
  }

  /** Where a drawing is on screen. */
  shapeRect(id: string): DOMRect | null {
    const host = this.hosts[this.shapes.find(s => s.id === id)?.anchor.page ?? -1];
    return host?.element.querySelector<SVGGElement>(`[data-shape-id="${CSS.escape(id)}"]`)?.getBoundingClientRect() ?? null;
  }

  destroy() {
    this.finishInk();
    for (const host of this.hosts) host.element.querySelector(':scope > .pdfjs-shape-layer')?.remove();
  }

  private layer(element: HTMLDivElement, create: boolean) {
    let layer = element.querySelector<SVGSVGElement>(':scope > .pdfjs-shape-layer');
    if (!layer && create) {
      layer = document.createElementNS(SVG, 'svg');
      layer.classList.add('pdfjs-shape-layer');
      layer.setAttribute('preserveAspectRatio', 'none');
      layer.addEventListener('pointerdown', this.onPointerDown);
      layer.addEventListener('pointermove', this.onPointerMove);
      layer.addEventListener('pointerup', this.onPointerUp);
      layer.addEventListener('pointercancel', this.onPointerUp);
      if (this.tool) layer.classList.add('drawing');
      element.append(layer);
    }
    return layer;
  }

  private renderPage(page: number) {
    const host = this.hosts[page];
    if (!host) return;
    const shapes = this.shapes.filter(s => s.anchor.page === page);
    const layer = this.layer(host.element, shapes.length > 0 || !!this.tool);
    if (!layer) return;
    const width = host.baseWidth;
    const height = host.baseHeight;
    layer.setAttribute('viewBox', `0 0 ${width} ${height}`);
    layer.querySelectorAll(':scope > [data-shape-id]').forEach(node => node.remove());
    for (const shape of shapes) {
      const group = document.createElementNS(SVG, 'g');
      group.classList.add('pdfjs-shape', `kind-${shape.kind}`);
      if (shape.id === this.activeId) group.classList.add('active');
      group.dataset.shapeId = shape.id;
      group.style.setProperty('--annotation-color', colorRgb(shape.color));
      const anchor = shape.anchor;
      if (anchor.kind === 'region') {
        const rect = document.createElementNS(SVG, 'rect');
        rect.setAttribute('x', String(anchor.x * width));
        rect.setAttribute('y', String(anchor.y * height));
        rect.setAttribute('width', String(anchor.width * width));
        rect.setAttribute('height', String(anchor.height * height));
        group.append(rect);
      } else {
        for (const stroke of anchor.strokes) {
          const path = document.createElementNS(SVG, 'path');
          path.setAttribute('d', strokePath(stroke.points, width, height));
          path.setAttribute('stroke-width', String((stroke.width ?? 0.004) * width));
          group.append(path);
          // A wider, invisible copy so a thin line is easy to click.
          const hit = path.cloneNode() as SVGPathElement;
          hit.classList.add('hit');
          hit.setAttribute('stroke-width', String(Math.max(8, (stroke.width ?? 0.004) * width * 4)));
          group.append(hit);
        }
      }
      layer.append(group);
    }
  }

  private pointAt(layer: SVGSVGElement, event: PointerEvent): [number, number] {
    const box = layer.getBoundingClientRect();
    return [
      Math.max(0, Math.min(1, (event.clientX - box.left) / Math.max(1, box.width))),
      Math.max(0, Math.min(1, (event.clientY - box.top) / Math.max(1, box.height))),
    ];
  }

  private pageOf(layer: SVGSVGElement) {
    return this.hosts.findIndex(host => host.element === layer.parentElement);
  }

  private onPointerDown = (event: PointerEvent) => {
    const layer = event.currentTarget as SVGSVGElement;
    const page = this.pageOf(layer);
    if (page < 0 || event.button !== 0) return;
    if (!this.tool) {
      const id = (event.target as Element).closest<SVGGElement>('[data-shape-id]')?.dataset.shapeId;
      const shape = id ? this.shapes.find(s => s.id === id) : undefined;
      if (!shape) return;
      event.preventDefault();
      event.stopPropagation();
      this.activateListener?.(shape, (event.target as Element).closest('[data-shape-id]')!.getBoundingClientRect());
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (this.pending && this.pending.page !== page) this.finishInk();
    if (this.pending) clearTimeout(this.pending.timer);
    const at = this.pointAt(layer, event);
    layer.setPointerCapture?.(event.pointerId);
    this.drag = { pointerId: event.pointerId, page, from: at, to: at, points: [at] };
    this.drawPreview(layer);
  };

  private onPointerMove = (event: PointerEvent) => {
    const drag = this.drag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const layer = event.currentTarget as SVGSVGElement;
    const events = typeof event.getCoalescedEvents === 'function' ? event.getCoalescedEvents() : [];
    for (const e of events.length ? events : [event]) drag.points.push(this.pointAt(layer, e));
    drag.to = this.pointAt(layer, event);
    this.drawPreview(layer);
  };

  private onPointerUp = (event: PointerEvent) => {
    // The text layer under it must not take this as a click on the page (or on a highlight).
    if (this.tool || (event.target as Element).closest?.('[data-shape-id]')) event.stopPropagation();
    const drag = this.drag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const layer = event.currentTarget as SVGSVGElement;
    this.drag = null;
    if (this.tool === 'region') {
      layer.querySelector(':scope > .pdfjs-shape-preview')?.remove();
      this.createListener?.({ kind: 'region', page: drag.page, from: drag.from, to: drag.to });
      return;
    }
    layer.querySelector(':scope > .pdfjs-shape-preview')?.lastElementChild?.setAttribute('data-done', '1');
    const strokes = [...(this.pending?.strokes ?? []), drag.points];
    this.pending = { page: drag.page, strokes, timer: setTimeout(() => this.finishInk(), INK_PAUSE_MS) };
  };

  /** Hands the pending pen strokes over as one drawing. */
  private finishInk() {
    const pending = this.pending;
    if (!pending) return;
    clearTimeout(pending.timer);
    this.pending = null;
    this.hosts[pending.page]?.element.querySelector(':scope > .pdfjs-shape-layer > .pdfjs-shape-preview')?.remove();
    this.createListener?.({ kind: 'ink', page: pending.page, strokes: pending.strokes });
  }

  private drawPreview(layer: SVGSVGElement) {
    const drag = this.drag;
    if (!drag) return;
    const page = this.hosts[drag.page];
    const width = page.baseWidth;
    const height = page.baseHeight;
    let preview = layer.querySelector<SVGGElement>(':scope > .pdfjs-shape-preview');
    if (!preview) {
      preview = document.createElementNS(SVG, 'g');
      preview.classList.add('pdfjs-shape', 'pdfjs-shape-preview', `kind-${this.tool}`);
      layer.append(preview);
    }
    preview.style.setProperty('--annotation-color', colorRgb(this.color));
    if (this.tool === 'region') {
      preview.replaceChildren();
      const rect = document.createElementNS(SVG, 'rect');
      rect.setAttribute('x', String(Math.min(drag.from[0], drag.to[0]) * width));
      rect.setAttribute('y', String(Math.min(drag.from[1], drag.to[1]) * height));
      rect.setAttribute('width', String(Math.abs(drag.to[0] - drag.from[0]) * width));
      rect.setAttribute('height', String(Math.abs(drag.to[1] - drag.from[1]) * height));
      preview.append(rect);
      return;
    }
    // Earlier strokes of the pending drawing stay drawn; the one under the pen is the last path.
    let path = preview.lastElementChild as SVGPathElement | null;
    if (!path || path.dataset.done) {
      path = document.createElementNS(SVG, 'path');
      path.setAttribute('stroke-width', String(0.004 * width));
      preview.append(path);
    }
    path.setAttribute('d', strokePath(drag.points, width, height));
  }
}

/** An SVG path through `points` (fractions of the page), in page units; a dot when it is one point. */
export function strokePath(points: ReadonlyArray<readonly [number, number]>, width: number, height: number): string {
  if (!points.length) return '';
  const [x0, y0] = points[0];
  const parts = [`M${(x0 * width).toFixed(2)} ${(y0 * height).toFixed(2)}`];
  if (points.length === 1) parts.push('l0.01 0');
  for (const [x, y] of points.slice(1)) parts.push(`L${(x * width).toFixed(2)} ${(y * height).toFixed(2)}`);
  return parts.join('');
}
