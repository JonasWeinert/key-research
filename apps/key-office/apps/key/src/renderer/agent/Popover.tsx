// A popover anchored to a control: placed below it, or above when there is no room (the
// composer's pickers sit at the bottom of the window), kept inside the window, closed by Esc
// or a click elsewhere, returning focus to its anchor.
import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";

export function Popover({ anchor, onClose, children, width = 320, label, className }: {
  anchor: RefObject<HTMLElement | null>; onClose: () => void; children: ReactNode; width?: number; label: string; className?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ left: number; top?: number; bottom?: number; maxHeight: number } | null>(null);
  useLayoutEffect(() => {
    const position = () => {
      const a = anchor.current?.getBoundingClientRect();
      if (!a) return;
      const w = Math.min(width, window.innerWidth - 16);
      const left = Math.max(8, Math.min(a.left, window.innerWidth - w - 8));
      const below = window.innerHeight - a.bottom - 12;
      const above = a.top - 12;
      setPlace(below >= 280 || below >= above
        ? { left, top: a.bottom + 4, maxHeight: Math.min(480, below) }
        : { left, bottom: window.innerHeight - a.top + 4, maxHeight: Math.min(480, above) });
    };
    position();
    window.addEventListener("resize", position);
    return () => window.removeEventListener("resize", position);
  }, [anchor, width]);
  useLayoutEffect(() => {
    const down = (e: PointerEvent) => {
      const target = e.target as Node;
      if (!box.current?.contains(target) && !anchor.current?.contains(target)) onClose();
    };
    document.addEventListener("pointerdown", down, true);
    return () => document.removeEventListener("pointerdown", down, true);
  }, [anchor, onClose]);
  if (!place) return null;
  return createPortal(
    <div
      ref={box}
      className={`kx-agent-popover key-ui-root${className ? ` ${className}` : ""}`}
      role="dialog"
      aria-label={label}
      style={{ left: place.left, top: place.top, bottom: place.bottom, width: Math.min(width, window.innerWidth - 16), maxHeight: place.maxHeight }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          onClose();
          anchor.current?.focus();
        }
      }}
    >
      {children}
    </div>,
    document.body,
  );
}
