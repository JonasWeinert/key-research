// The saved web page reader's margin markers: a slim faded bar in each highlight's colour
// beside it, drawn into the page's own document so it scrolls with the text. A click, or Enter or
// Space on a focused bar, opens the highlight's info card; each bar is a button named for what it
// marks (X1, renderer/annotations/spoken.ts). Redrawn when the highlights change or the page
// reflows; a focused bar keeps focus.
const BAR = "key-hl-bar";
const STYLE = "key-hl-bar-style";

const style = (rgb: Record<string, string>, ring: string) =>
  `.${BAR}{position:absolute;z-index:2147483646;box-sizing:content-box;width:3px;padding:0 3px;margin:0;border-radius:3px;` +
  `background:rgb(var(--key-hl) / .5);background-clip:content-box;opacity:.75;cursor:pointer;transition:opacity .12s,background-color .12s}` +
  `.${BAR}:hover,.${BAR}:focus-visible{opacity:1;background-color:rgb(var(--key-hl) / .95)}` +
  `.${BAR}:focus-visible{outline:2px solid ${ring};outline-offset:2px}` +
  Object.entries(rgb).map(([c, v]) => `.${BAR}[data-color="${c}"]{--key-hl:${v}}`).join("");

/** How the bars are named and ringed: `describe` says a highlight in words (its button's name);
 *  `ring` is the focus ring's colour (the app's accent; the page's document has no Key tokens). */
export interface MarkerOptions {
  describe?: (id: string) => string;
  ring?: string;
}

/** Draws the bars for every `mark.<markClass>` in `doc`; answers a function that removes them. */
export function drawHighlightMarkers(doc: Document, markClass: string, rgb: Record<string, string>, onOpen: (id: string, rect: DOMRect) => void, options: MarkerOptions = {}) {
  if (!doc.getElementById(STYLE)) {
    const el = doc.createElement("style");
    el.id = STYLE;
    el.textContent = style(rgb, options.ring || "Highlight");
    doc.head.append(el);
  }
  const root = doc.documentElement;
  let frame = 0;
  const draw = () => {
    frame = 0;
    const active = doc.activeElement as HTMLElement | null;
    const focused = active?.classList.contains(BAR) ? active.dataset.annotation : undefined;
    root.querySelectorAll(`:scope > .${BAR}`).forEach((bar) => bar.remove());
    const view = doc.defaultView;
    const x = view?.scrollX ?? 0;
    const y = view?.scrollY ?? 0;
    const boxes = new Map<string, { left: number; top: number; bottom: number; color: string; rgb: string }>();
    for (const mark of doc.querySelectorAll<HTMLElement>(`mark.${markClass}[data-annotation]`)) {
      const id = mark.dataset.annotation!;
      for (const rect of mark.getClientRects()) {
        if (!rect.width && !rect.height) continue;
        const box = boxes.get(id);
        if (!box) boxes.set(id, { left: rect.left, top: rect.top, bottom: rect.bottom, color: mark.dataset.color ?? "orange", rgb: mark.style.getPropertyValue("--key-hl") });
        else Object.assign(box, { left: Math.min(box.left, rect.left), top: Math.min(box.top, rect.top), bottom: Math.max(box.bottom, rect.bottom) });
      }
    }
    for (const [id, box] of boxes) {
      const bar = doc.createElement("div");
      bar.className = BAR;
      bar.dataset.annotation = id;
      bar.dataset.color = box.color;
      // A palette colour of the person's own is on its mark; Key's five have rules.
      if (box.rgb) bar.style.setProperty("--key-hl", box.rgb);
      bar.title = "Highlight";
      bar.tabIndex = 0;
      bar.setAttribute("role", "button");
      bar.setAttribute("aria-label", options.describe?.(id) || "Highlight");
      bar.style.left = `${Math.max(2, box.left + x - 12)}px`;
      bar.style.top = `${box.top + y}px`;
      bar.style.height = `${Math.max(4, box.bottom - box.top)}px`;
      bar.addEventListener("mousedown", (e) => e.preventDefault());
      const open = (e: Event) => {
        e.preventDefault();
        e.stopPropagation();
        const first = doc.querySelector<HTMLElement>(`mark.${markClass}[data-annotation="${CSS.escape(id)}"]`);
        onOpen(id, (first ?? bar).getBoundingClientRect());
      };
      bar.addEventListener("click", open);
      bar.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") open(e);
      });
      root.append(bar);
      if (focused === id) bar.focus({ preventScroll: true });
    }
  };
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(draw);
  };
  draw();
  const observer = new ((doc.defaultView as (Window & typeof globalThis) | null)?.ResizeObserver ?? ResizeObserver)(schedule);
  observer.observe(doc.body);
  doc.defaultView?.addEventListener("resize", schedule);
  return () => {
    if (frame) cancelAnimationFrame(frame);
    observer.disconnect();
    doc.defaultView?.removeEventListener("resize", schedule);
    root.querySelectorAll(`:scope > .${BAR}`).forEach((bar) => bar.remove());
  };
}

/** Where a rectangle in the page's frame stands: in view, or scrolled out of it. */
export const inFrameView = (doc: Document, rect: DOMRect) => {
  const height = doc.defaultView?.innerHeight ?? doc.documentElement.clientHeight;
  const width = doc.defaultView?.innerWidth ?? doc.documentElement.clientWidth;
  return rect.bottom > 0 && rect.top < height && rect.right > 0 && rect.left < width && (rect.width > 0 || rect.height > 0);
};
