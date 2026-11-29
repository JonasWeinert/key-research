// The status bar's frame: two sides of items, a right-click menu choosing which items show (Word's
// Customize Status Bar, remembered per editor kind) and the zoom slider. Each editor fills it
// (docx-ui: page, words, proofing…; pptx-ui: slide x of y, notes, views).
import { useRef, useState, type ReactNode } from "react";
import { Icon, type IconName } from "../icons";
import { MenuPopover } from "./Menu";
import type { MenuItem } from "./model";
import { tipProps } from "./tooltip";
import { remember, remembered } from "./util";

/** Word's zoom slider: 10 %–100 % on the left half, 100 %–500 % on the right. */
export const sliderToZoom = (t: number) => Math.round(t <= 0.5 ? 10 + (t / 0.5) * 90 : 100 + ((t - 0.5) / 0.5) * 400);
export const zoomToSlider = (pct: number) => (pct <= 100 ? ((Math.max(10, pct) - 10) / 90) * 0.5 : 0.5 + ((Math.min(500, pct) - 100) / 400) * 0.5);

export function StatusItem({ label, icon, onClick, tip, pressed, children }: { label?: string; icon?: IconName; onClick?: () => void; tip?: string; pressed?: boolean; children?: ReactNode }) {
  return (
    <button type="button" className={`kr-status-item${pressed ? " is-on" : ""}`} onMouseDown={(e) => e.preventDefault()} onClick={onClick} aria-pressed={pressed} {...tipProps(tip ? { title: tip } : null)}>
      {icon ? <Icon name={icon} size={13} /> : null}
      {label ? <span>{label}</span> : null}
      {children}
    </button>
  );
}

/** The status bar: `items` are the choosable ones (key, label); `start` and `end` draw the sides
 *  given which are on. Choices are kept under `storage` (default "key-docx"). */
export function StatusBarFrame({ items, hidden = [], storage, start, end }: { items: [string, string][]; hidden?: string[]; storage?: string; start(on: (key: string) => boolean): ReactNode; end(on: (key: string) => boolean): ReactNode }) {
  const [shown, setShown] = useState<Record<string, boolean>>(() => remembered("statusItems", Object.fromEntries(items.map(([k]) => [k, !hidden.includes(k)])), storage));
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
  const on = (k: string) => shown[k] !== false;
  const menu: MenuItem[] = [
    { kind: "heading", label: "Customize Status Bar" },
    ...items.map(([k, label]): MenuItem => ({
      cmd: "ui.statusItem", label, checked: () => on(k),
      action: () => {
        const next = { ...shown, [k]: !on(k) };
        setShown(next);
        remember("statusItems", next, storage);
      },
    })),
  ];
  return (
    <div
      className="kr-status"
      role="status"
      onContextMenu={(e) => {
        e.preventDefault();
        setMenuAt({ x: e.clientX, y: e.clientY });
      }}
    >
      <div className="kr-status-side">{start(on)}</div>
      <div className="kr-status-side kr-status-end">{end(on)}</div>
      {menuAt && <MenuPopover anchor={menuAt} spec={menu} onClose={() => setMenuAt(null)} label="Status Bar" />}
    </div>
  );
}

/** − slider + for zoom in percent (snaps to 100 % near the middle; double-click: 100 %). */
export function ZoomSlider({ zoom, setZoom }: { zoom: number; setZoom(pct: number): void }) {
  const slider = useRef<HTMLDivElement>(null);
  const drag = (e: React.PointerEvent) => {
    const el = slider.current;
    if (!el) return;
    const at = (x: number) => {
      const r = el.getBoundingClientRect();
      const t = Math.max(0, Math.min(1, (x - r.left) / r.width));
      // Snap to 100 % near the middle.
      setZoom(Math.abs(t - 0.5) < 0.02 ? 100 : sliderToZoom(t));
    };
    el.setPointerCapture(e.pointerId);
    at(e.clientX);
    const move = (ev: PointerEvent) => at(ev.clientX);
    const up = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
  };
  return (
    <span className="kr-zoom">
      <button type="button" className="kr-zoom-step" aria-label="Zoom Out" onMouseDown={(e) => e.preventDefault()} onClick={() => setZoom(zoom - 10)}>
        <Icon name="minus" size={11} />
      </button>
      <div
        ref={slider}
        className="kr-zoom-track"
        role="slider"
        aria-label="Zoom"
        aria-valuemin={10}
        aria-valuemax={500}
        aria-valuenow={zoom}
        tabIndex={-1}
        onPointerDown={drag}
        onDoubleClick={() => setZoom(100)}
      >
        <span className="kr-zoom-mid" />
        <span className="kr-zoom-thumb" style={{ left: `${zoomToSlider(zoom) * 100}%` }} />
      </div>
      <button type="button" className="kr-zoom-step" aria-label="Zoom In" onMouseDown={(e) => e.preventDefault()} onClick={() => setZoom(zoom + 10)}>
        <Icon name="plus" size={11} />
      </button>
    </span>
  );
}
