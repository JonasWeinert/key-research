// Popover placement and dismissal (as notes' SuggestionMenu/useDismiss do it).
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties, RefObject } from "react";

/** Places a popover under (or above) an anchor rect, kept inside the viewport; `above` prefers
 *  the space over the anchor (the citation bubble), centred on it. */
export function usePopoverPosition(rect: DOMRect | null, deps: unknown[], above = false) {
  const ref = useRef<HTMLDivElement>(null);
  const [style, setStyle] = useState<CSSProperties>({ visibility: "hidden" });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !rect) return;
    const gap = 6;
    const { offsetWidth: w, offsetHeight: h } = el;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let top: number;
    if (above) {
      top = rect.top - gap - h;
      if (top < 8) top = rect.bottom + gap;
    } else {
      top = rect.bottom + gap;
      if (top + h > vh - 8 && rect.top - gap - h > 8) top = rect.top - gap - h;
    }
    const want = above ? rect.left + rect.width / 2 - w / 2 : rect.left;
    const left = Math.max(8, Math.min(want, vw - w - 8));
    setStyle({ top, left });
  }, [rect?.top, rect?.left, rect?.bottom, rect?.width, ...deps]);
  return { ref, style };
}

/** Closes on a press outside `refs` and on Escape (a form: scrolling leaves it open). */
export function useDismiss(open: boolean, refs: RefObject<HTMLElement | null>[], onDismiss: () => void) {
  const latest = useRef(onDismiss);
  latest.current = onDismiss;
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => {
      const t = e.target as Node | null;
      if (t && refs.some((r) => r.current?.contains(t))) return;
      latest.current();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      latest.current();
    };
    // After the press that opened it.
    const t = setTimeout(() => {
      document.addEventListener("pointerdown", down, true);
      document.addEventListener("keydown", key, true);
    }, 0);
    return () => {
      clearTimeout(t);
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("keydown", key, true);
    };
  }, [open]);
}
