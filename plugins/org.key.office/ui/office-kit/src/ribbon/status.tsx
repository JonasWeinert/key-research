// The status bar's frame: two sides of items, a right-click menu choosing which items show (Word's
// Customize Status Bar, remembered per editor kind) and the zoom slider. Each editor fills it
// (docx-ui: page, words, proofing…; pptx-ui: slide x of y, notes, views).
//
// A host with a status bar of its own (Key's window bar) gives it two places through
// `HostIntegration.statusBar`: the frame then draws no bar and puts the two sides there (React
// portals, so the items stay the editor's: live, with its context, its tooltips and its menu).
// Each item is a cell, `[data-status-item="office:<key>"][data-priority]`; the host hides the
// cells that don't fit (their `hidden` attribute), so the frame never sets it.
import { useContext, useRef, useState, useSyncExternalStore, type ComponentType, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Icon, type IconName } from "../icons";
import { EditorContext } from "../state/editor";
import { MenuPopover } from "./Menu";
import type { MenuItem } from "./model";
import { tipProps } from "./tooltip";
import { remember, remembered } from "./util";

/** Word's zoom slider: 10 %–100 % on the left half, 100 %–500 % on the right. */
export const sliderToZoom = (t: number) => Math.round(t <= 0.5 ? 10 + (t / 0.5) * 90 : 100 + ((t - 0.5) / 0.5) * 400);
export const zoomToSlider = (pct: number) => (pct <= 100 ? ((Math.max(10, pct) - 10) / 90) * 0.5 : 0.5 + ((Math.min(500, pct) - 100) / 400) * 0.5);

export function StatusItem({ label, icon, onClick, tip, pressed, children }: { label?: string; icon?: IconName; onClick?: () => void; tip?: string; pressed?: boolean; children?: ReactNode }) {
  return (
    <button
      type="button"
      className={`kr-status-item${pressed ? " is-on" : ""}`}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      aria-pressed={pressed}
      aria-label={label ? undefined : tip}
      {...tipProps(tip ? { title: tip } : null)}
    >
      {icon ? <Icon name={icon} size={13} /> : null}
      {label ? <span>{label}</span> : null}
      {children}
    </button>
  );
}

/** A choosable item: its key, its name in the Customize menu, and how much it matters when the
 *  bar is short of room (0–100, default 50; the host hides the lowest first). */
export type StatusChoice = [key: string, label: string, priority?: number];
/** Puts an item in the bar as its cell, or nothing when the user turned it off. */
export type StatusCell = (key: string, node: ReactNode) => ReactNode;

/** An item every editor's bar shows besides its own (a feature both editors share, such as the
 *  citations): rendered inside the editor (`useEditor`, `useEditorState` work), on `side`, after
 *  the editor's own items there; choosable like them. `kinds` limits it to some editors (their
 *  `storage`: "key-docx", "key-pptx"). */
export interface StatusBarItemSpec {
  key: string;
  label: string;
  side: "start" | "end";
  priority?: number;
  kinds?: string[];
  /** Hidden until the user turns it on in Customize Status Bar. */
  off?: boolean;
  render: ComponentType;
}
let extraItems: StatusBarItemSpec[] = [];
const extraListeners = new Set<() => void>();
/** Adds an item to every editor's status bar (see `StatusBarItemSpec`); returns its removal. */
export function registerStatusItem(spec: StatusBarItemSpec): () => void {
  extraItems = [...extraItems.filter((s) => s.key !== spec.key), spec];
  extraListeners.forEach((l) => l());
  return () => {
    extraItems = extraItems.filter((s) => s !== spec);
    extraListeners.forEach((l) => l());
  };
}
const subscribeExtra = (l: () => void) => (extraListeners.add(l), () => void extraListeners.delete(l));

/** The status bar: `items` are the choosable ones (key, label, priority); `start` and `end` draw
 *  the sides, each item through `cell` (which leaves out what the user turned off). Choices are
 *  kept under `storage` (default "key-docx"). With the host's `statusBar` the sides go there. */
export function StatusBarFrame({ items, hidden = [], storage = "key-docx", start, end }: { items: StatusChoice[]; hidden?: string[]; storage?: string; start(cell: StatusCell): ReactNode; end(cell: StatusCell): ReactNode }) {
  const host = useContext(EditorContext)?.host.statusBar;
  const extras = useSyncExternalStore(subscribeExtra, () => extraItems).filter((s) => !s.kinds || s.kinds.includes(storage));
  const choices: StatusChoice[] = [...items, ...extras.map((s): StatusChoice => [s.key, s.label, s.priority])];
  const [shown, setShown] = useState<Record<string, boolean>>(() => remembered("statusItems", Object.fromEntries(items.map(([k]) => [k, !hidden.includes(k)])), storage));
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
  const on = (k: string) => shown[k] ?? !(hidden.includes(k) || extras.some((s) => s.key === k && s.off));
  const priority = new Map(choices.map(([k, , p]) => [k, p]));
  const cell: StatusCell = (key, node) =>
    on(key) && node != null && node !== false ? (
      <span key={key} className="kr-status-cell" data-status-item={`office:${key}`} data-priority={priority.get(key) ?? 50}>
        {node}
      </span>
    ) : null;
  const extra = (side: "start" | "end") => extras.filter((s) => s.side === side).map((s) => cell(s.key, <s.render />));
  const menu: MenuItem[] = [
    { kind: "heading", label: "Customize Status Bar" },
    ...choices.map(([k, label]): MenuItem => ({
      cmd: "ui.statusItem", label, checked: () => on(k),
      action: () => {
        const next = { ...shown, [k]: !on(k) };
        setShown(next);
        remember("statusItems", next, storage);
      },
    })),
  ];
  const contextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    setMenuAt({ x: e.clientX, y: e.clientY });
  };
  const popover = menuAt && <MenuPopover anchor={menuAt} spec={menu} onClose={() => setMenuAt(null)} label="Status Bar" />;
  const startItems = (
    <>
      {start(cell)}
      {extra("start")}
    </>
  );
  const endItems = (
    <>
      {extra("end")}
      {end(cell)}
    </>
  );
  // In the host's bar: one side in each of its places, each a group of the window's status.
  if (host)
    return (
      <>
        {createPortal(
          <div className="kr-status-hosted kr-status-side" role="group" aria-label="Document status" onContextMenu={contextMenu}>
            {startItems}
          </div>,
          host.start,
        )}
        {createPortal(
          <div className="kr-status-hosted kr-status-side kr-status-end" role="group" aria-label="Document view" onContextMenu={contextMenu}>
            {endItems}
          </div>,
          host.end,
        )}
        {popover}
      </>
    );
  return (
    <div className="kr-status" role="status" onContextMenu={contextMenu}>
      <div className="kr-status-side">{startItems}</div>
      <div className="kr-status-side kr-status-end">{endItems}</div>
      {popover}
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
