// A popover anchored to an element or a point: Key's raised menu panel, portalled to the body,
// placed by the shared anchored hook (flipped and kept in the window, following its anchor as
// anything scrolls), closed by Escape or a press outside. Focus returns to where it was (the
// document's input sink) when it closes.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useAnchoredOverlay, type Placement as Side } from "@key/design-system/anchored";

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

const SIDE: Record<Placement, Side> = { below: "bottom-start", above: "top-start", right: "right-start" };

/** All open popovers, innermost last: Escape and outside presses close the innermost only. */
const stack: HTMLElement[] = [];

export function Popover({ anchor, placement = "below", onClose, children, className, keepFocus, onKeyDown, inside, label }: PopoverProps) {
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  // Focus moves in once it is placed: a popover still hidden for placing takes no focus.
  const focused = useRef(false);
  useAnchoredOverlay(!!anchor, ref, anchor, {
    placement: SIDE[placement],
    gap: placement === "right" ? 2 : 4,
    onPlace: () => {
      if (focused.current) return;
      focused.current = true;
      if (!keepFocus) ref.current?.focus({ preventScroll: true });
    },
  });

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    stack.push(el);
    const before = document.activeElement as HTMLElement | null;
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
