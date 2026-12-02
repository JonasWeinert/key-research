// Popover placement and dismissal (as notes' SuggestionMenu/useDismiss do it).
import { useEffect, useMemo, useRef } from "react";
import { useAnchoredOverlay } from "@key/design-system/anchored";
import type { CSSProperties, RefObject } from "react";

/** Places a popover under (or above) an anchor rect, kept inside the viewport; `above` prefers
 *  the space over the anchor (the citation bubble), centred on it. The shared anchored
 *  overlay does the placing: it flips, shifts and caps its height to the room there is. */
export function usePopoverPosition(rect: DOMRect | null, _deps: unknown[], above = false) {
  const ref = useRef<HTMLDivElement>(null);
  const key = rect ? `${rect.left},${rect.top},${rect.width},${rect.height}` : "";
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const anchor = useMemo(() => rect, [key]);
  useAnchoredOverlay(!!anchor, ref, anchor, { gap: 6, placement: above ? "top" : "bottom-start" });
  const style: CSSProperties = {};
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
