// A floating menu at a point or hanging from its menu button: the shell's, used by the database
// views, the library, the sidebar and plugins (the reading list's status menu). Moved out of
// DatabaseView.tsx, which re-exports it for its existing callers.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useDismiss } from "@key-reader/ui/dismiss";
import { useAnchoredOverlay } from "@key/design-system/anchored";

/** The menu button whose bottom-left corner a menu was opened at, if any. */
export function buttonAbove(x: number, y: number): Element | null {
  if (typeof document.elementsFromPoint !== "function") return null;
  for (const el of document.elementsFromPoint(x + 2, y - 6)) {
    const control = el.closest("button, [role='button'], summary");
    if (!control) continue;
    const r = control.getBoundingClientRect();
    if (Math.abs(r.left - x) < 1.5 && y - r.bottom > -1.5 && y - r.bottom < 8) return control;
  }
  return null;
}

/** A floating menu at a point, closed by outside clicks, scrolling away, Escape or choosing an item. */
export function ContextMenu({
  x,
  y,
  anchor,
  label,
  onClose,
  children,
}: {
  /** The point it opens at (the pointer, for a context menu); not needed with `anchor`. */
  x?: number;
  y?: number;
  /** The control it drops from (a menu button): it hangs from it, flips and follows it.
   *  Without one it opens at the point. */
  anchor?: Element | null;
  label: string;
  onClose: () => void;
  children: (close: () => void) => ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  // Menu buttons open it at their bottom-left corner (x = left, y = bottom + 4): hang from that
  // button, so it lines up with it, flips and follows it.
  const [trigger] = useState(() => anchor ?? (x !== undefined && y !== undefined ? buttonAbove(x, y) : null));
  useAnchoredOverlay(true, ref, trigger ?? { x: x ?? 0, y: y ?? 0 }, { gap: trigger ? 4 : 2 });
  useDismiss(true, { refs: [ref], onDismiss: onClose, anchor: () => trigger ?? null });
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>("button:not(:disabled)")?.focus();
  }, []);
  // Drawn on the body: inside the sidebar (or any pane with a transform or filter) a fixed
  // menu would be framed and clipped by that pane.
  return createPortal(
    <div
      ref={ref}
      className="kx-menu-popover kx-context-menu"
      role="menu"
      aria-label={label}
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        const items = [...(ref.current?.querySelectorAll<HTMLElement>("button:not(:disabled)") ?? [])];
        const at = items.indexOf(document.activeElement as HTMLElement);
        // Type-ahead: a letter moves to the next item that starts with it.
        if (e.key.length === 1 && /\S/.test(e.key) && !e.metaKey && !e.ctrlKey) {
          const key = e.key.toLowerCase();
          const order = [...items.slice(at + 1), ...items.slice(0, at + 1)];
          order.find((el) => el.textContent?.trim().toLowerCase().startsWith(key))?.focus();
          return;
        }
        if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
        e.preventDefault();
        items[(at + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
      }}
    >
      {children(onClose)}
    </div>,
    document.body,
  );
}
