// One way for every menu, popover, picker and hover card to sit next to what it belongs to.
// Built on Floating UI's computePosition (MIT): it opens on the preferred side and flips at
// the window's edge, shifts to stay 8px inside the window, caps its size to the room there is,
// and follows its anchor as anything scrolls or resizes (scroll containers, split panes, the
// window). The overlay is lifted into the top layer (the Popover API), so no pane's overflow,
// transform or container query can clip or reframe it, and it keeps its place in the DOM, so
// events, focus and React work as before.
import {
  autoUpdate,
  computePosition,
  flip,
  hide,
  offset,
  shift,
  size,
  type Placement,
  type VirtualElement,
} from "@floating-ui/dom";
import { useLayoutEffect, useRef, type RefObject } from "react";

export type { Placement };
export type AnchorPoint = { x: number; y: number };
/** An element, a fixed rectangle, or a point (the pointer, for a context menu). */
export type Anchor = Element | VirtualElement | DOMRect | AnchorPoint;

export interface AnchorOptions {
  /** Preferred side and alignment; flipped when there is no room. Default "bottom-start". */
  placement?: Placement;
  /** Distance from the anchor. Default 4. */
  gap?: number;
  /** Distance kept from the window's edges. Default 8. */
  margin?: number;
  /** Lift into the top layer. Default true. */
  topLayer?: boolean;
  /** At least as wide as the anchor (a pop-up button's list). */
  matchWidth?: boolean;
  /** Told the side it ended up on (an arrow, a transform origin). */
  onPlace?: (placement: Placement, position: { x: number; y: number }) => void;
}

const isPoint = (a: Anchor): a is AnchorPoint =>
  !(typeof Element !== "undefined" && a instanceof Element) && !("getBoundingClientRect" in a) && !("width" in a);

/** A reference Floating UI can measure. Rects and points stay where they are. */
function reference(anchor: Anchor): Element | VirtualElement {
  if (typeof Element !== "undefined" && anchor instanceof Element) return anchor;
  if ("getBoundingClientRect" in anchor) return anchor as VirtualElement;
  const r = isPoint(anchor) ? { x: anchor.x, y: anchor.y, width: 0, height: 0 } : anchor;
  const rect = { x: r.x, y: r.y, left: r.x, top: r.y, width: r.width, height: r.height, right: r.x + r.width, bottom: r.y + r.height };
  return { getBoundingClientRect: () => rect };
}

const px = (value: string) => {
  const n = parseFloat(value);
  return Number.isFinite(n) && value.endsWith("px") ? n : Infinity;
};

/** Shows `floating` in the top layer while it is anchored; returns how to put it back. */
function lift(floating: HTMLElement): () => void {
  const el = floating as HTMLElement & { showPopover?: () => void; hidePopover?: () => void };
  if (typeof el.showPopover !== "function") return () => {};
  const had = el.getAttribute("popover");
  try {
    if (el.matches(":popover-open")) return () => {};
    if (had === null) el.setAttribute("popover", "manual");
    el.showPopover();
  } catch {
    if (had === null) el.removeAttribute("popover");
    return () => {};
  }
  return () => {
    try {
      if (el.matches(":popover-open")) el.hidePopover?.();
    } catch {
      // Already gone.
    }
    if (had === null) el.removeAttribute("popover");
  };
}

export type Anchoring = (() => void) & {
  /** Places it again now (a rect or point anchor that moved). */
  update(): void;
};

/** Anchors `floating` to `anchor` until the returned function is called. */
export function anchorTo(anchor: Anchor, floating: HTMLElement, options: AnchorOptions = {}): Anchoring {
  const { placement = "bottom-start", gap = 4, margin = 8, topLayer = true, matchWidth = false, onPlace } = options;
  const ref = reference(anchor);
  const style = floating.style;
  floating.setAttribute("data-floating", "");
  // The author's own caps (stylesheet or inline), read before ours replace them; put back on stop.
  const prior = { maxHeight: style.maxHeight, maxWidth: style.maxWidth };
  const authored = getComputedStyle(floating);
  const cap = { h: px(authored.maxHeight), w: px(authored.maxWidth), scrolls: /(auto|scroll)/.test(authored.overflowY) };
  const lower = topLayer ? lift(floating) : () => {};
  style.position = "fixed";
  style.right = "auto";
  style.bottom = "auto";
  style.margin = "0";
  if (!style.left) style.left = "0px";
  if (!style.top) style.top = "0px";
  let placed = false;
  // Unseen and unclickable until first placed, but not `visibility: hidden`: content that focuses
  // itself on mount (a picker's field, a menu's first item) runs before the placement lands, and
  // a hidden element drops that focus.
  const shown = { opacity: style.opacity, pointerEvents: style.pointerEvents };
  let veiled = !floating.getAttribute("data-placement");
  const unveil = () => {
    if (!veiled) return;
    veiled = false;
    style.opacity = shown.opacity;
    style.pointerEvents = shown.pointerEvents;
  };
  if (veiled) {
    style.opacity = "0";
    style.pointerEvents = "none";
  }
  let stopped = false;
  let stop: () => void = () => {};
  const update = () => {
    if (stopped) return;
    if (!floating.isConnected || (ref instanceof Element && !ref.isConnected)) return stop();
    // Measure at the natural size: a cap left from the last placement would let an overlay
    // that grew (results arriving) "fit" below and never flip.
    style.maxHeight = prior.maxHeight;
    style.maxWidth = prior.maxWidth;
    void computePosition(ref, floating, {
      strategy: "fixed",
      placement,
      middleware: [
        offset(gap),
        // Only to the opposite side: when neither fits, the side with more room, capped by
        // size() to scroll inside. Swinging to the anchor's left or right would park a tall
        // popover against the window's edge, where it can no longer follow its anchor and
        // jumps back below it once the page scrolls a little.
        flip({ padding: margin, fallbackStrategy: "bestFit", crossAxis: placement.includes("-") }),
        shift({ padding: margin }),
        size({
          padding: margin,
          apply({ availableWidth, availableHeight, rects }) {
            style.maxHeight = `${Math.max(96, Math.floor(Math.min(cap.h, availableHeight)))}px`;
            style.maxWidth = `${Math.max(160, Math.floor(Math.min(cap.w, availableWidth)))}px`;
            if (matchWidth) style.minWidth = `${Math.round(rects.reference.width)}px`;
            if (!cap.scrolls && floating.scrollHeight > availableHeight) style.overflowY = "auto";
          },
        }),
        ...(ref instanceof Element ? [hide({ padding: 0 })] : []),
      ],
    }).then(({ x, y, placement: side, middlewareData }) => {
      if (stopped) return;
      style.left = `${Math.round(x)}px`;
      style.top = `${Math.round(y)}px`;
      const [main, align] = side.split("-") as [string, string | undefined];
      const across = align === "start" ? "left" : align === "end" ? "right" : "center";
      style.transformOrigin =
        main === "bottom" ? `${across} top` : main === "top" ? `${across} bottom` : main === "left" ? "right center" : "left center";
      floating.setAttribute("data-placement", side);
      // Hidden when its anchor scrolls out of sight, but never on opening: an overlay asked
      // for from a clipped control still shows.
      style.visibility = placed && middlewareData.hide?.referenceHidden ? "hidden" : "";
      unveil();
      if (!placed || onPlace) onPlace?.(side, { x, y });
      placed = true;
    });
  };
  // Without the observers (a test DOM) it still follows scrolling and window resizes.
  const observers = typeof ResizeObserver !== "undefined";
  const follow = autoUpdate(ref, floating, update, {
    ancestorScroll: true,
    ancestorResize: true,
    elementResize: observers,
    layoutShift: observers && typeof IntersectionObserver !== "undefined",
  });
  stop = () => {
    if (stopped) return;
    stopped = true;
    follow();
    lower();
    unveil();
    style.maxHeight = prior.maxHeight;
    style.maxWidth = prior.maxWidth;
    floating.removeAttribute("data-floating");
  };
  return Object.assign(() => stop(), { update });
}

type AnchorSource = Anchor | RefObject<Element | null> | null | undefined | false;
const resolve = (a: AnchorSource): Anchor | null => {
  if (!a) return null;
  if ("current" in a && !("getBoundingClientRect" in a)) return (a as RefObject<Element | null>).current;
  return a as Anchor;
};

/** Keeps the element in `floating` anchored to `anchor` while `open`. `anchor` may be a ref,
 *  an element, a rect or a point. A rect or point that changes (a caret as you type) moves
 *  the overlay without lifting it again; a new element, placement or `open` re-anchors it. */
export function useAnchoredOverlay(open: boolean, floating: RefObject<HTMLElement | null>, anchor: AnchorSource, options: AnchorOptions = {}) {
  const latest = useRef(options);
  latest.current = options;
  const resolved = open ? resolve(anchor) : null;
  const fixed = !!resolved && !(typeof Element !== "undefined" && resolved instanceof Element) && !("getBoundingClientRect" in resolved);
  const where = useRef<Anchor | null>(null);
  where.current = resolved;
  const virtual = useRef<VirtualElement>({ getBoundingClientRect: () => reference(where.current ?? { x: 0, y: 0 }).getBoundingClientRect() });
  const handle = useRef<Anchoring | null>(null);
  const key = fixed ? "fixed" : resolved;
  useLayoutEffect(() => {
    const el = floating.current;
    const a = open ? resolve(anchor) : null;
    if (!el || !a) return;
    const h = anchorTo(fixed ? virtual.current : a, el, { ...latest.current, onPlace: (p, xy) => latest.current.onPlace?.(p, xy) });
    handle.current = h;
    return () => {
      handle.current = null;
      h();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, floating, key, options.placement, options.gap, options.matchWidth]);
  const at = fixed ? JSON.stringify(reference(resolved as Anchor).getBoundingClientRect()) : "";
  useLayoutEffect(() => handle.current?.update(), [at]);
}

/** The side the stylesheet put a panel on, read from where it landed against its container
 *  (computed insets are resolved to pixels, so `right: 0` cannot be read back as such). */
function authoredPlacement(panel: HTMLElement, container: Element): Placement {
  const p = panel.getBoundingClientRect();
  const c = container.getBoundingClientRect();
  const side = p.bottom <= c.top + 1 && p.height > 0 ? "top" : "bottom";
  const align = Math.abs(p.right - c.right) + 1 < Math.abs(p.left - c.left) ? "end" : "start";
  return `${side}-${align}`;
}

/** `<details>` menus whose panel is absolutely positioned under the summary hang from the
 *  summary instead: flipped, kept on screen and lifted out of clipping panes. Their side
 *  follows the stylesheet (`right: 0` aligns trailing edges). Call once per document. */
export function anchorDetailsMenus(root: Document = document) {
  const open = new Map<HTMLDetailsElement, () => void>();
  const release = (details: HTMLDetailsElement) => {
    open.get(details)?.();
    open.delete(details);
  };
  root.addEventListener(
    "toggle",
    (e) => {
      const details = e.target;
      if (!(details instanceof HTMLDetailsElement)) return;
      if (!details.open) return release(details);
      if (open.has(details)) return;
      const summary = [...details.children].find((c) => c.tagName === "SUMMARY");
      const panel = [...details.children].find((c): c is HTMLElement => c !== summary && c instanceof HTMLElement && getComputedStyle(c).position === "absolute");
      if (!summary || !panel) return;
      const stop = anchorTo(summary, panel, { placement: authoredPlacement(panel, details) });
      // Closing (by any means) or leaving the page lets it go at once, before the next paint.
      const watch = new MutationObserver(() => {
        if (!details.open || !details.isConnected) release(details);
      });
      watch.observe(details, { attributes: true, attributeFilter: ["open"] });
      open.set(details, () => {
        watch.disconnect();
        stop();
        for (const p of ["position", "left", "top", "right", "bottom", "margin", "max-height", "max-width", "visibility", "transform-origin", "overflow-y"]) panel.style.removeProperty(p);
        panel.removeAttribute("data-placement");
      });
    },
    true,
  );
}

/** The element a rectangle was measured from (the button whose `getBoundingClientRect()` a
 *  caller kept), so an overlay given only a rect can still follow it. Falls back to the rect. */
export function liveAnchor(rect: DOMRect): Element | DOMRect {
  if (typeof document === "undefined" || typeof document.elementsFromPoint !== "function") return rect;
  const near = (a: number, b: number) => Math.abs(a - b) < 1.5;
  const same = (el: Element) => {
    const r = el.getBoundingClientRect();
    return near(r.left, rect.left) && near(r.top, rect.top) && near(r.width, rect.width) && near(r.height, rect.height);
  };
  // The control that was just pressed has focus, even where it is partly off screen.
  if (document.activeElement && document.activeElement !== document.body && same(document.activeElement)) return document.activeElement;
  for (const el of document.elementsFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)) {
    const r = el.getBoundingClientRect();
    if (near(r.left, rect.left) && near(r.top, rect.top) && near(r.width, rect.width) && near(r.height, rect.height)) return el;
  }
  return rect;
}

/** The same for menus built as `<div class="kx-menu"><button/>{open && <panel/>}</div>`: a
 *  panel that appears absolutely positioned beside its trigger hangs from that trigger.
 *  Panels a component anchors itself (data-floating) are left alone. Call once per document. */
export function anchorMenuPanels(container = ".kx-menu", root: Document = document) {
  const live = new Map<HTMLElement, () => void>();
  const consider = (node: Node) => {
    if (!(node instanceof HTMLElement) || live.has(node) || node.hasAttribute("data-floating")) return;
    const menu = node.parentElement;
    if (!menu || menu instanceof HTMLDetailsElement || !menu.matches(container)) return;
    const css = getComputedStyle(node);
    if (css.position !== "absolute") return;
    const trigger = [...menu.children].find((c) => c !== node && c.matches("button, [role='button']"));
    if (!trigger) return;
    live.set(node, anchorTo(trigger, node, { placement: authoredPlacement(node, menu) }));
  };
  const watch = new MutationObserver((records) => {
    for (const r of records) {
      r.addedNodes.forEach(consider);
      r.removedNodes.forEach((n) => {
        if (!(n instanceof HTMLElement)) return;
        for (const [panel, stop] of live) if (panel === n || n.contains(panel)) (stop(), live.delete(panel));
      });
    }
  });
  const start = () => watch.observe(root.body, { childList: true, subtree: true });
  if (root.body) start();
  else root.addEventListener("DOMContentLoaded", start, { once: true });
}
