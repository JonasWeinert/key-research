// Small pieces any screen may use (the shell's): counts written for people, an anchored popover
// and saving text as a file. Database search (db-ui.tsx) and the systematic review share them.
import { useMemo, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useDismiss } from "@key-reader/ui/dismiss";
import { liveAnchor, useAnchoredOverlay, type Placement } from "@key/design-system/anchored";

const numberFormat = new Intl.NumberFormat("en-GB");
/** 12,400 · about 1.2 million · — */
export function countText(n: number | null | undefined, exact = true) {
  if (n === undefined || n === null) return "—";
  const prefix = exact ? "" : "≈ ";
  if (n >= 1_000_000) return `${prefix}${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)} million`;
  return prefix + numberFormat.format(n);
}
export const plural = (n: number, one: string, many = `${one}s`) => `${numberFormat.format(n)} ${n === 1 ? one : many}`;

/** A popover under (or above) an anchor that closes on an outside press, scrolling away or Escape. */
export function Popover({ anchor, onClose, children, className = "", label, width = 300, placement }: { anchor: DOMRect | Element; onClose: () => void; children: ReactNode; className?: string; label: string; width?: number; placement?: Placement }) {
  const box = useRef<HTMLDivElement>(null);
  // Callers keep the trigger's rect; hang from the trigger itself so the popover follows it.
  const live = useMemo(() => (anchor instanceof Element ? anchor : liveAnchor(anchor)), [anchor]);
  useDismiss(true, { refs: [box], onDismiss: onClose, anchor: () => (live instanceof Element ? live : null) });
  useAnchoredOverlay(true, box, live, { placement });
  return createPortal(
    <div ref={box} className={`kx-menu-popover kx-db-popover ${className}`} role="dialog" aria-label={label} style={{ width }}>
      {children}
    </div>,
    document.body,
  );
}

/** Saves text as a file through the browser's download (Electron asks where). */
export function downloadText(filename: string, content: string, mime: string) {
  const url = URL.createObjectURL(new Blob([content], { type: `${mime};charset=utf-8` }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
