// Small pieces any screen may use (the shell's): counts written for people, an anchored popover
// and saving text as a file. Database search (db-ui.tsx) and the systematic review share them.
import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useDismiss } from "@key-reader/ui/dismiss";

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
export function Popover({ anchor, onClose, children, className = "", label, width = 300 }: { anchor: DOMRect; onClose: () => void; children: ReactNode; className?: string; label: string; width?: number }) {
  const box = useRef<HTMLDivElement>(null);
  useDismiss(true, { refs: [box], onDismiss: onClose });
  const [style, setStyle] = useState<CSSProperties>({ left: anchor.left, top: anchor.bottom + 4, width, visibility: "hidden" });
  useLayoutEffect(() => {
    const height = box.current?.offsetHeight ?? 0;
    const below = anchor.bottom + 4 + height < innerHeight - 8;
    setStyle({ left: Math.max(8, Math.min(anchor.left, innerWidth - width - 8)), top: below ? anchor.bottom + 4 : Math.max(8, anchor.top - height - 4), width });
  }, [anchor, width]);
  return createPortal(
    <div ref={box} className={`kx-menu-popover kx-db-popover ${className}`} role="dialog" aria-label={label} style={style}>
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
