// The floating card over a cited work in the shell's views (a saved web page's citations, a
// document's citations): placed by its anchor like the PDF reader's, kept while the pointer is
// over it, and — pinned — closed by a press outside, Escape or the window's dismiss-overlays.
// The card's content is the reader's (WorkCardView / CitationCardBody in @key-reader).
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { anchoredFloatingCardPosition, type FloatingCardAnchor } from "@key-reader/pdfjs/floating-card";
import { useDismiss } from "@key-reader/ui/dismiss";
import { bridge } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import "../../../apps/key-office/apps/key/src/renderer/web-reader-panel.css";

export function FloatingWorkCard({
  anchor,
  placement = "below",
  pinned,
  expanded,
  label,
  className,
  onClose,
  onPointerEnter,
  onPointerLeave,
  children,
}: {
  /** Where it hangs from, in the window's coordinates (read on every render). */
  anchor: () => FloatingCardAnchor | null;
  /** Below (or above) the anchor, as over a citation; or beside it, level with its top (a row
   *  in a side pane: the card goes before the pane, toward the document, or after it). */
  placement?: "below" | "before" | "after";
  pinned: boolean;
  expanded?: boolean;
  label: string;
  className?: string;
  onClose: () => void;
  onPointerEnter?: () => void;
  onPointerLeave?: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    const at = anchor();
    if (!el || !at) {
      if (position) setPosition(null);
      return;
    }
    const size = el.getBoundingClientRect();
    const view = { width: window.innerWidth, height: window.innerHeight };
    const next =
      placement === "below"
        ? anchoredFloatingCardPosition(at, view, { width: size.width, height: size.height }, 8)
        : {
            left: Math.max(12, Math.min(view.width - size.width - 12, placement === "before" ? at.left - size.width - 10 : at.right + 10)),
            top: Math.max(12, Math.min(view.height - size.height - 12, at.top)),
          };
    if (!position || next.left !== position.left || next.top !== position.top) setPosition(next);
  });
  useDismiss(pinned, { refs: [ref], kind: "passive", scroll: false, onDismiss: onClose });
  const latest = useRef({ pinned, onClose });
  latest.current = { pinned, onClose };
  useEffect(() => bridge().on("dismiss-overlays", () => latest.current.pinned && latest.current.onClose()), []);
  return createPortal(
    <div
      ref={ref}
      className={`pdfjs-cite-card kx-web-cite-card${className ? ` ${className}` : ""}`}
      data-expanded={expanded || undefined}
      role="dialog"
      aria-label={label}
      style={{ left: position?.left ?? -9999, top: position?.top ?? -9999 }}
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
    >
      {children}
    </div>,
    // Above the panes (a pane clips what it holds), placed in the window's coordinates.
    document.body,
  );
}
