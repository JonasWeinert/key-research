// The floating card over a cited work in the shell's views (a saved web page's citations, a
// document's citations): placed by its anchor like the PDF reader's, kept while the pointer is
// over it, and — pinned — closed by a press outside, Escape or the window's dismiss-overlays.
// The card's content is the reader's (WorkCardView / CitationCardBody in @key-reader).
import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { type FloatingCardAnchor } from "@key-reader/pdfjs/floating-card";
import { useAnchoredOverlay } from "@key/design-system/anchored";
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
  // On the anchored hook: below the anchor (above when there is no room), or beside it, kept
  // inside the window. The anchor is read on every render; a moved anchor moves the card.
  const at = anchor();
  const rect = at ? new DOMRect(at.left, at.top, at.right - at.left, at.bottom - at.top) : null;
  useAnchoredOverlay(!!rect, ref, rect, { placement: placement === "below" ? "bottom-start" : placement === "before" ? "left-start" : "right-start", gap: placement === "below" ? 8 : 10, margin: 12 });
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
      // Nothing to hang from (the anchor scrolled away): kept out of sight until there is.
      style={rect ? undefined : { visibility: "hidden" }}
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
    >
      {children}
    </div>,
    // Above the panes (a pane clips what it holds), in the window's coordinates.
    document.body,
  );
}
