// Ribbon tooltips (Word's "super tooltips" in Key's look): the command's name and shortcut, a
// line on what it does, and why it is unavailable when it is. One shared tooltip at a time;
// moving between controls swaps it without a second delay.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useAnchoredOverlay } from "@key/design-system/anchored";

export interface Tip {
  title: string;
  shortcut?: string;
  body?: string;
  disabled?: string;
}

let current: { tip: Tip; el: HTMLElement } | null = null;
let shownAt = 0;
let timer: number | undefined;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function showTip(el: HTMLElement, tip: Tip) {
  window.clearTimeout(timer);
  const warm = Date.now() - shownAt < 600;
  timer = window.setTimeout(() => {
    if (!el.isConnected) return;
    current = { tip, el };
    shownAt = Date.now();
    emit();
  }, warm ? 30 : 650);
}
export function hideTip() {
  window.clearTimeout(timer);
  if (current) {
    shownAt = Date.now();
    current = null;
    emit();
  }
}

/** Props that give an element the ribbon tooltip. */
export function tipProps(tip: Tip | null) {
  if (!tip) return {};
  return {
    onMouseEnter: (e: React.MouseEvent<HTMLElement>) => showTip(e.currentTarget, tip),
    onMouseLeave: hideTip,
    onMouseDownCapture: hideTip,
  };
}

/** The tooltip layer; mount once (the ribbon does). */
export function TooltipLayer(): ReactNode {
  const [, force] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  // Under its control (above when there is no room), kept inside the window.
  useAnchoredOverlay(!!current, ref, current?.el, { gap: 6 });
  useEffect(() => {
    const l = () => force((n) => n + 1);
    listeners.add(l);
    const hide = () => hideTip();
    window.addEventListener("scroll", hide, true);
    window.addEventListener("keydown", hide, true);
    return () => {
      listeners.delete(l);
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("keydown", hide, true);
    };
  }, []);
  if (!current) return null;
  const { tip } = current;
  return createPortal(
    <div ref={ref} className="kr-tooltip" role="tooltip">
      <div className="kr-tooltip-title">
        <span>{tip.title}</span>
        {tip.shortcut ? <kbd>{tip.shortcut}</kbd> : null}
      </div>
      {tip.body ? <div className="kr-tooltip-body">{tip.body}</div> : null}
      {tip.disabled ? <div className="kr-tooltip-disabled">{tip.disabled}</div> : null}
    </div>,
    document.body,
  );
}
