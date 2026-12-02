// A popover anchored to an element or a point: Key's raised menu panel, portalled to the body,
// flipped to stay in the window, closed by Escape or a press outside. Focus returns to where it
// was (the document's input sink) when it closes.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

export type Placement = "below" | "right" | "above";

export interface PopoverProps {
  /** Element to anchor to, or a point in client coordinates. */
  anchor: HTMLElement | { x: number; y: number } | null;
  placement?: Placement;
  onClose: () => void;
  children: ReactNode;
  className?: string;
  /** Keep the document's focus (mini toolbar menus): the popover does not take it. */
  keepFocus?: boolean;
  /** Called when a key reaches the popover (menu keyboard handling). */
  onKeyDown?: (e: React.KeyboardEvent<HTMLDivElement>) => void;
  /** Elements whose presses don't close it (the opener, a parent menu). */
  inside?: () => (Element | null)[];
  label?: string;
}

const GAP = 4;

function rectOf(anchor: PopoverProps["anchor"]): DOMRect {
  if (!anchor) return new DOMRect(0, 0, 0, 0);
  if (anchor instanceof HTMLElement) return anchor.getBoundingClientRect();
  return new DOMRect(anchor.x, anchor.y, 0, 0);
}

/** All open popovers, innermost last: Escape and outside presses close the innermost only. */
const stack: HTMLElement[] = [];

export function Popover({ anchor, placement = "below", onClose, children, className, keepFocus, onKeyDown, inside, label }: PopoverProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; maxHeight: number } | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const place = () => {
      const a = rectOf(anchor);
      const w = el.offsetWidth;
      // The content's own height: the max-height set below mustn't feed back into the placement
      // (a tall menu would flip between below and above on every resize).
      const h = Math.max(el.offsetHeight, el.scrollHeight);
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      let left: number;
      let top: number;
      if (placement === "right") {
        left = a.right + 2;
        top = a.top - 5;
        if (left + w > vw - 8) left = Math.max(8, a.left - w - 2);
      } else {
        left = a.left;
        top = placement === "above" ? a.top - h - GAP : a.bottom + GAP;
        if (placement !== "above" && top + h > vh - 8 && a.top - h - GAP > 8) top = a.top - h - GAP;
      }
      left = Math.max(8, Math.min(left, vw - w - 8));
      const maxHeight = Math.max(120, vh - Math.max(8, top) - 8);
      top = Math.max(8, Math.min(top, vh - Math.min(h, maxHeight) - 8));
      setPos({ left, top, maxHeight });
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(el);
    window.addEventListener("resize", place);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", place);
    };
  }, [anchor, placement]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    stack.push(el);
    const before = document.activeElement as HTMLElement | null;
    if (!keepFocus) el.focus({ preventScroll: true });
    const onDown = (e: PointerEvent) => {
      if (stack[stack.length - 1] !== el) return;
      const t = e.target as Node;
      if (el.contains(t)) return;
      if (anchor instanceof HTMLElement && anchor.contains(t)) return;
      if (inside?.().some((x) => x?.contains(t))) return;
      // A press in a parent popover closes this one only.
      closeRef.current();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && stack[stack.length - 1] === el) {
        e.preventDefault();
        e.stopPropagation();
        closeRef.current();
      }
    };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("keydown", onKey, true);
      const i = stack.indexOf(el);
      if (i >= 0) stack.splice(i, 1);
      if (!keepFocus && before && document.contains(before) && el.contains(document.activeElement)) before.focus({ preventScroll: true });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return createPortal(
    <div
      ref={ref}
      className={`kr-popover${className ? ` ${className}` : ""}`}
      role="dialog"
      aria-label={label}
      tabIndex={-1}
      style={pos ? { left: pos.left, top: pos.top, maxHeight: pos.maxHeight } : { left: -9999, top: -9999 }}
      onKeyDown={onKeyDown}
      onMouseDown={(e) => {
        // Presses on rows keep the document's selection; fields inside still take focus.
        const t = e.target as HTMLElement;
        if (!t.closest("input, textarea, select")) e.preventDefault();
      }}
    >
      {children}
    </div>,
    document.body,
  );
}

/** Open state plus the opener element, for buttons that open a popover. */
export function usePopover<T extends HTMLElement = HTMLButtonElement>() {
  const ref = useRef<T>(null);
  const [open, setOpen] = useState(false);
  return { ref, open, setOpen, toggle: () => setOpen((o) => !o), close: () => setOpen(false) };
}
