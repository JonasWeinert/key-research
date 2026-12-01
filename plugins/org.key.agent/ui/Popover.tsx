// A popover anchored to a control: placed below it, or above when there is no room (the
// composer's pickers sit at the bottom of the window), kept inside the window and following
// its anchor (@key/design-system/anchored), closed by Esc or a click elsewhere, returning
// focus to its anchor.
import { useLayoutEffect, useRef, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useAnchoredOverlay } from "@key/design-system/anchored";

export function Popover({ anchor, onClose, children, width = 320, label, className }: {
  anchor: RefObject<HTMLElement | null>; onClose: () => void; children: ReactNode; width?: number; label: string; className?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  useAnchoredOverlay(true, box, anchor);
  useLayoutEffect(() => {
    const down = (e: PointerEvent) => {
      const target = e.target as Node;
      if (!box.current?.contains(target) && !anchor.current?.contains(target)) onClose();
    };
    document.addEventListener("pointerdown", down, true);
    return () => document.removeEventListener("pointerdown", down, true);
  }, [anchor, onClose]);
  return createPortal(
    <div
      ref={box}
      className={`kx-agent-popover key-ui-root${className ? ` ${className}` : ""}`}
      role="dialog"
      aria-label={label}
      style={{ width, maxHeight: 480 }}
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
