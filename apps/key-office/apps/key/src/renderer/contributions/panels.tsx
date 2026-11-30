// The `panels` contribution point (key-plugin-api `Panel`): surfaces the shell docks at its
// edges. The shell owns the frame, the open state and the room native views make for it; a
// panel draws its content for the window's current view. Today the shell places panels at
// `agentSidebar` (beside the inspector); `sidebar`, `inspector` and `drawer` follow M4.
import { useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import type { Panel, PanelLocation } from "@key/plugin-api";
import { ContributionPoint, useContributionPoint, type PluginId } from "./registry";
import { accepts, type WhenContext } from "./when";

export type { Panel, PanelLocation };

/** What the shell tells a panel about its window. */
export interface PanelContext {
  workspaceId: string;
  /** The focused tab's content: its section (`sources`, `note`, `document`, …) and spec. */
  content: { section?: string; path?: string; [key: string]: unknown } | undefined;
  /** The focused Office document's view, when one is focused. */
  documentViewId?: string;
  /** Ids of the selected items. */
  selection: string[];
  close(): void;
}

export interface PanelBinding {
  /** Its default width in points; native views make room for it. */
  width: number;
  /** With both, the user can drag the panel's leading edge between them (double-click resets). */
  minWidth?: number;
  maxWidth?: number;
  /** Whether it can show at all (its process or bridge is present). */
  available?: () => boolean;
  render: (cx: PanelContext) => ReactNode;
}

export const panels = new ContributionPoint<Panel, PanelBinding>("panels", (d) => d.id);

/** Adds a panel owned by `owner`; returns the function that takes it away. */
export const contributePanel = (owner: PluginId, panel: Panel, binding: PanelBinding) => panels.contribute(owner, panel, binding);

const stored = (id: string) => { try { return localStorage.getItem(`key.panel.${id}.open`) === "true"; } catch { return false; } };
const storedWidth = (id: string) => { try { return Number(localStorage.getItem(`key.panel.${id}.width`)) || undefined; } catch { return undefined; } };
const resizable = (binding: PanelBinding) => binding.minWidth !== undefined && binding.maxWidth !== undefined;
/** A panel's width: the user's, kept between its bounds, else its default. */
export function panelWidth(binding: PanelBinding, chosen: number | undefined): number {
  if (!resizable(binding) || !chosen) return binding.width;
  return Math.round(Math.min(binding.maxWidth!, Math.max(binding.minWidth!, chosen)));
}

/** The shell's open panels at one location: their state, total width and a toggle. */
export function usePanels(location: PanelLocation, when: WhenContext) {
  useContributionPoint(panels);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [widths, setWidths] = useState<Record<string, number | undefined>>({});
  const here = panels.all().filter((p) => p.data.location === location && accepts(p.data.when, when) && (p.native.available?.() ?? true));
  const isOpen = (id: string) => open[id] ?? stored(id);
  const set = (id: string, value: boolean) => {
    setOpen((state) => ({ ...state, [id]: value }));
    try { localStorage.setItem(`key.panel.${id}.open`, String(value)); } catch { /* private mode */ }
  };
  const shown = here.filter((p) => isOpen(p.data.id));
  const widthOf = (panel: (typeof here)[number]) => panelWidth(panel.native, panel.data.id in widths ? widths[panel.data.id] : storedWidth(panel.data.id));
  return {
    shown,
    width: shown.reduce((sum, p) => sum + widthOf(p), 0),
    widthOf,
    /** Sets a panel's width (null: back to its default); `keep` stores it for next time. */
    setWidth: (id: string, width: number | null, keep = true) => {
      setWidths((state) => ({ ...state, [id]: width ?? undefined }));
      if (!keep) return;
      try {
        if (width === null) localStorage.removeItem(`key.panel.${id}.width`);
        else localStorage.setItem(`key.panel.${id}.width`, String(Math.round(width)));
      } catch { /* private mode */ }
    },
    isOpen,
    toggle: (id: string) => set(id, !isOpen(id)),
    close: (id: string) => set(id, false),
  };
}

/** The drag handle on a resizable panel's leading edge: drag, arrow keys, double-click to reset. */
function PanelSash({ panel, width, state }: { panel: ReturnType<typeof usePanels>["shown"][number]; width: number; state: ReturnType<typeof usePanels> }) {
  const drag = useRef<{ x: number; width: number; frame: number; last: number } | null>(null);
  const { minWidth = width, maxWidth = width } = panel.native;
  const id = panel.data.id;
  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, width, frame: 0, last: width };
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    // The panel sits at the right edge: dragging its leading edge left widens it.
    d.last = Math.min(maxWidth, Math.max(minWidth, d.width + d.x - e.clientX));
    if (!d.frame) d.frame = requestAnimationFrame(() => { if (drag.current) { drag.current.frame = 0; state.setWidth(id, drag.current.last, false); } });
  };
  const up = () => {
    const d = drag.current;
    if (!d) return;
    cancelAnimationFrame(d.frame);
    drag.current = null;
    state.setWidth(id, d.last);
  };
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 64 : 16;
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      state.setWidth(id, Math.min(maxWidth, Math.max(minWidth, width + (e.key === "ArrowLeft" ? step : -step))));
    } else if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      state.setWidth(id, e.key === "Home" ? maxWidth : minWidth);
    }
  };
  return (
    <div
      className="kx-edge-panel-sash"
      role="separator"
      aria-orientation="vertical"
      aria-label={`Resize ${panel.data.title}`}
      aria-valuemin={minWidth}
      aria-valuemax={maxWidth}
      aria-valuenow={width}
      tabIndex={0}
      title="Drag to resize · double-click to reset"
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onDoubleClick={() => state.setWidth(id, null)}
      onKeyDown={key}
    />
  );
}

/** Draws the open panels at the agent-sidebar edge, right to left from `right` points. */
export function EdgePanels({ state, right, cx }: { state: ReturnType<typeof usePanels>; right: number; cx: Omit<PanelContext, "close"> }) {
  let offset = right;
  return (
    <>
      {state.shown.map((panel) => {
        const width = state.widthOf(panel);
        const style = { right: offset, width };
        offset += width;
        return (
          <div key={panel.data.id} className="kx-edge-panel" aria-label={panel.data.title} style={style}>
            {panel.native.render({ ...cx, close: () => state.close(panel.data.id) })}
            {resizable(panel.native) && <PanelSash panel={panel} width={width} state={state} />}
          </div>
        );
      })}
    </>
  );
}
